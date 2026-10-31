// 自分のリスト（NIP-51）：ピン留め（kind 10001）、ブックマーク（kind 10003）、絵文字（kind 10030 と、そこから参照する絵文字セット kind 30030）、
// 参加しているコミュニティ（kind 10004、NIP-72）、フォローしているハッシュタグ（kind 10015）。
// ログイン中は購読し続け、書き換えるときは最新のものを土台にタグを足し引きする（ほかのクライアントが書いた項目や、
// content に入っている非公開の項目は消さない）
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { create } from "zustand";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable } from "./signers";

const LIST_KINDS = [NDKKind.PinList, NDKKind.BookmarkList, NDKKind.EmojiList, NDKKind.CommunityList, NDKKind.InterestList] as const;
type ListKind = (typeof LIST_KINDS)[number];

/** set：どの絵文字パック（kind 30030 の座標）から来たか。リアクションの emoji タグの 4 つ目に入れる（NIP-30） */
export type CustomEmoji = { shortcode: string; url: string; set?: string };

type ListsState = {
  owner: string | null;
  /** リレーから最初のひと通りが届いたか（届くまでは書き換えない） */
  ready: boolean;
  lists: Partial<Record<ListKind, NDKEvent>>;
  /** 使える絵文字（自分の絵文字リストと、そこから参照している絵文字セット） */
  emojis: CustomEmoji[];
};

export const useMyLists = create<ListsState>()(() => ({ owner: null, ready: false, lists: {}, emojis: [] }));

let subs: NDKSubscription[] = [];
const emojiSets = new Map<string, NDKEvent>();

function rebuildEmojis() {
  const list = useMyLists.getState().lists[NDKKind.EmojiList];
  const out = new Map<string, string>();
  const take = (e: NDKEvent | undefined) =>
    e?.tags.forEach((t) => {
      if (t[0] === "emoji" && t[1] && /^https?:\/\//.test(t[2] ?? "") && !out.has(t[1])) out.set(t[1], t[2]);
    });
  take(list);
  list?.tags.filter((t) => t[0] === "a" && t[1]?.startsWith(`${NDKKind.EmojiSet}:`)).forEach((t) => take(emojiSets.get(t[1])));
  useMyLists.setState({ emojis: [...out].map(([shortcode, url]) => ({ shortcode, url })) });
}

/** 絵文字リストが参照している絵文字セット（kind 30030）を取りに行く */
function loadEmojiSets(list: NDKEvent) {
  const refs = list.tags.filter((t) => t[0] === "a" && t[1]?.startsWith(`${NDKKind.EmojiSet}:`)).map((t) => t[1]);
  const fresh = refs.filter((r) => !emojiSets.has(r));
  if (fresh.length === 0) return;
  const filters = fresh.map((r) => {
    const [, author, ...d] = r.split(":");
    return { kinds: [NDKKind.EmojiSet], authors: [author], "#d": [d.join(":")] };
  });
  const sub = ndk.subscribe(filters, {
    closeOnEose: true,
    cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
    onEvent: (e) => {
      // 絵文字パックは他人が書いたもの。署名を確かめてから使う（偽物の新しい版で、絵を差し替えられないように）
      void verified(e).then((ok) => {
        if (!ok) return;
        const key = `${NDKKind.EmojiSet}:${e.pubkey}:${e.tagValue("d") ?? ""}`;
        const prev = emojiSets.get(key);
        if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
        emojiSets.set(key, e);
        rebuildEmojis();
      });
    },
  });
  subs.push(sub);
}

export function startLists(owner: string) {
  if (useMyLists.getState().owner === owner && subs.length > 0) return;
  stopLists();
  useMyLists.setState({ owner, ready: false, lists: {}, emojis: [] });
  subs = [
    ndk.subscribe(
      { kinds: [...LIST_KINDS], authors: [owner] },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => {
          if (e.pubkey !== owner || useMyLists.getState().owner !== owner) return;
          // 一覧はほかの書き換えの土台になるので、署名を確かめてから使う（偽物を土台に署名して広めないように）
          void verified(e).then((ok) => {
            if (!ok || useMyLists.getState().owner !== owner) return;
            const kind = e.kind as ListKind;
            const prev = useMyLists.getState().lists[kind];
            if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
            useMyLists.setState((s) => ({ lists: { ...s.lists, [kind]: e } }));
            if (kind === NDKKind.EmojiList) {
              rebuildEmojis();
              loadEmojiSets(e);
            }
          });
        },
        onEose: () => useMyLists.setState({ ready: true }),
      },
    ),
  ];
}

export function stopLists() {
  subs.forEach((s) => s.stop());
  subs = [];
  useMyLists.setState({ owner: null, ready: false, lists: {}, emojis: [] });
}

const editQueues = new Map<ListKind, Promise<void>>();

/**
 * リストを書き換えて公開する。同じリストへの書き換えは 1 つずつ順に行う（署名を待つ間に次の操作が古い一覧から
 * 始まって、先の変更を消さないように）。リレーから最新が届くまでは、古い一覧で上書きしないよう断る
 */
export function editList(kind: ListKind, mutate: (tags: string[][]) => string[][]): Promise<void> {
  const run = (editQueues.get(kind) ?? Promise.resolve()).catch(() => {}).then(() => applyEdit(kind, mutate));
  editQueues.set(kind, run);
  return run;
}

async function applyEdit(kind: ListKind, mutate: (tags: string[][]) => string[][]) {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const { ready, lists, owner } = useMyLists.getState();
  if (!ready) throw new Error("リストを読み込み中です。少し待ってからもう一度お試しください");
  const current = lists[kind];
  const tags = mutate((current?.tags ?? []).map((t) => [...t]));
  // content には非公開の項目（自分あての暗号文）が入っていることがあるので、そのまま残す。
  // 同じ秒に 2 回書いてもリレーが新しいほうを残すよう、前のものより必ず後の時刻にする
  // 書き手を決めておく（署名を待つあいだにアカウントを切り替えたら、署名しない）
  const next = new NDKEvent(ndk, { kind, content: current?.content ?? "", tags, ...(owner ? { pubkey: owner } : {}) });
  await signAndPublishReplaceable(next, (current?.created_at ?? 0) + 1);
  // 公開を待つ間にアカウントが切り替わったら、新しいアカウントの一覧には入れない
  if (useMyLists.getState().owner !== owner) return;
  useMyLists.setState((s) => ({ lists: { ...s.lists, [kind]: next } }));
}

const hasE = (list: NDKEvent | undefined, id: string) => !!list?.tags.some((t) => t[0] === "e" && t[1] === id);

export function isBookmarked(id: string) {
  return hasE(useMyLists.getState().lists[NDKKind.BookmarkList], id);
}
export function isPinned(id: string) {
  return hasE(useMyLists.getState().lists[NDKKind.PinList], id);
}

export function useBookmarkIds(): string[] {
  const list = useMyLists((s) => s.lists[NDKKind.BookmarkList]);
  return list?.tags.filter((t) => t[0] === "e" && t[1]).map((t) => t[1]) ?? [];
}

/** ブックマークに入れる・外す（新しいものは末尾に足す） */
export async function setBookmark(event: NDKEvent, on: boolean) {
  await editList(NDKKind.BookmarkList, (tags) => {
    const rest = tags.filter((t) => !(t[0] === "e" && t[1] === event.id));
    return on ? [...rest, ["e", event.id]] : rest;
  });
}

/** プロフィールにピン留めする・外す（自分の投稿だけ） */
export async function setPin(event: NDKEvent, on: boolean) {
  await editList(NDKKind.PinList, (tags) => {
    const rest = tags.filter((t) => !(t[0] === "e" && t[1] === event.id));
    return on ? [...rest, ["e", event.id]] : rest;
  });
}

/** 参加しているコミュニティ（kind 34550 の座標 "34550:<作った人>:<d>"） */
export function useJoinedCommunities(): string[] {
  const list = useMyLists((s) => s.lists[NDKKind.CommunityList]);
  return useMemo(() => list?.tags.filter((t) => t[0] === "a" && t[1]?.startsWith("34550:")).map((t) => t[1]) ?? [], [list]);
}

export async function setCommunityJoined(coord: string, on: boolean) {
  await editList(NDKKind.CommunityList, (tags) => {
    const rest = tags.filter((t) => !(t[0] === "a" && t[1] === coord));
    return on ? [...rest, ["a", coord]] : rest;
  });
}

/** フォローしているハッシュタグ（小文字） */
export function useFollowedTags(): string[] {
  const list = useMyLists((s) => s.lists[NDKKind.InterestList]);
  return useMemo(() => [...new Set(list?.tags.filter((t) => t[0] === "t" && t[1]).map((t) => t[1].toLowerCase()) ?? [])], [list]);
}

export async function setTagFollowed(tag: string, on: boolean) {
  const t = tag.replace(/^#/, "").toLowerCase();
  if (!t) return;
  await editList(NDKKind.InterestList, (tags) => {
    const rest = tags.filter((x) => !(x[0] === "t" && x[1]?.toLowerCase() === t));
    return on ? [...rest, ["t", t]] : rest;
  });
}

/** 自分のスタンプ（NIP-30）。絵文字リスト（kind 10030）に emoji タグで足す */
export async function addCustomEmoji(shortcode: string, url: string) {
  if (!/^[a-zA-Z0-9_]+$/.test(shortcode)) throw new Error("名前は英数字と _ だけにしてください");
  await editList(NDKKind.EmojiList, (tags) => [...tags.filter((t) => !(t[0] === "emoji" && t[1] === shortcode)), ["emoji", shortcode, url]]);
  rebuildEmojis();
}

export async function removeCustomEmoji(shortcode: string) {
  await editList(NDKKind.EmojiList, (tags) => tags.filter((t) => !(t[0] === "emoji" && t[1] === shortcode)));
  rebuildEmojis();
}

/** 絵文字リストに直接入っているもの（絵文字セットから来たものは、ここからは外せない） */
export function useOwnEmojiCodes(): Set<string> {
  const list = useMyLists((s) => s.lists[NDKKind.EmojiList]);
  return useMemo(() => new Set((list?.tags ?? []).filter((t) => t[0] === "emoji" && t[1]).map((t) => t[1])), [list]);
}
