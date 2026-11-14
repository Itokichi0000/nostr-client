// 自分のリスト（NIP-51）：ピン留め（kind 10001）、ブックマーク（kind 10003）、絵文字（kind 10030 と、そこから参照する絵文字セット kind 30030）、
// 参加しているコミュニティ（kind 10004、NIP-72）、フォローしているハッシュタグ（kind 10015）、検索のリレー（kind 10007、searchRelays.ts）、
// 画像を置く Blossom サーバー（kind 10063、BUD-03。blossomList.ts）。
// ログイン中は購読し続け、書き換えるときは最新のものを土台にタグを足し引きする（ほかのクライアントが書いた項目や、
// content に入っている非公開の項目は消さない）。ブックマークは、非公開の項目（自分あてに暗号化した content。privateTags.ts）も読み書きする
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { kv } from "@/lib/kv";

import { ndk } from "./ndk";
import { knownPrivateTags, onPrivateTagsSigner, openPrivateTags, PrivateTagsLockedError, rememberPrivateTags, sealPrivateTags, signerPubkey, type Tags } from "./privateTags";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable } from "./signers";
import { t } from "@/i18n";

const LIST_KINDS = [
  NDKKind.PinList,
  NDKKind.BookmarkList,
  NDKKind.EmojiList,
  NDKKind.CommunityList,
  NDKKind.InterestList,
  NDKKind.SearchRelayList,
  NDKKind.BlossomList,
] as const;
export type ListKind = (typeof LIST_KINDS)[number];
/** 非公開の項目も読むリスト */
const PRIVATE_KINDS: ListKind[] = [NDKKind.BookmarkList];

/** set：どの絵文字パック（kind 30030 の座標）から来たか。リアクションの emoji タグの 4 つ目に入れる（NIP-30） */
export type CustomEmoji = { shortcode: string; url: string; set?: string };

type ListsState = {
  owner: string | null;
  /** リレーから最初のひと通りが届いたか（届くまでは書き換えない） */
  ready: boolean;
  lists: Partial<Record<ListKind, NDKEvent>>;
  /** 非公開の項目（開けたもの）。まだ開けていないリストは入っていない */
  privateTags: Partial<Record<ListKind, Tags>>;
  /** 非公開の項目をまだ開けていないリスト（署名者がない・断られた） */
  privateLocked: Partial<Record<ListKind, boolean>>;
  /** 使える絵文字（自分の絵文字リストと、そこから参照している絵文字セット） */
  emojis: CustomEmoji[];
};

export const useMyLists = create<ListsState>()(() => ({ owner: null, ready: false, lists: {}, privateTags: {}, privateLocked: {}, emojis: [] }));

/** リストの設定（この端末の中だけ）：ブックマークを、はじめから非公開にする */
export const useListPrefs = create<{ bookmarkPrivate: boolean; setBookmarkPrivate: (on: boolean) => void }>()(
  persist((set) => ({ bookmarkPrivate: false, setBookmarkPrivate: (bookmarkPrivate) => set({ bookmarkPrivate }) }), {
    name: "noroshi.listPrefs",
    storage: createJSONStorage(() => kv),
    merge: (persisted, current) => ({ ...current, bookmarkPrivate: (persisted as { bookmarkPrivate?: unknown } | null)?.bookmarkPrivate === true }),
  }),
);

/**
 * 署名者ごとの、開くのを断られた・時間切れになった版（イベントの id）。同じ署名者には、同じ版を自動では頼み直さない。
 * 前は断っても privateLocked のまま、署名者の知らせ（Services の signers が変わるたび）のたびに、署名アプリ・Face ID に
 * また頼んでいた。書き換えるとき（editListPrivate）は、押した人の操作なので今までどおり頼む。
 * 署名者を作り直した（ログインし直した）ときは、新しい署名者なので頼み直す
 */
const declined = new WeakMap<object, Set<string>>();
const MAX_DECLINED = 50;

function wasDeclined(e: NDKEvent): boolean {
  const signer = ndk.signer;
  return !!signer && !!declined.get(signer)?.has(e.id);
}

function markDeclined(signer: object | undefined, e: NDKEvent) {
  if (!signer || !e.id) return;
  const set = declined.get(signer) ?? new Set<string>();
  set.add(e.id);
  while (set.size > MAX_DECLINED) set.delete(set.values().next().value as string);
  declined.set(signer, set);
}

/** リストの非公開の項目を開く（版ごとに 1 回。開けなければ、署名者ができたときにもう一度。断られた版は頼み直さない） */
async function openListPrivate(owner: string, kind: ListKind, e: NDKEvent) {
  const signer = ndk.signer;
  try {
    const tags = await openPrivateTags(owner, e);
    if (useMyLists.getState().owner !== owner || useMyLists.getState().lists[kind]?.id !== e.id) return;
    useMyLists.setState((s) => ({ privateTags: { ...s.privateTags, [kind]: tags }, privateLocked: { ...s.privateLocked, [kind]: false } }));
  } catch (err) {
    // 署名者がない・別の人のとき（PrivateTagsLockedError）は、署名者ができたら開く。それ以外（断られた・時間切れ・形が違う）は覚えておく
    if (!(err instanceof PrivateTagsLockedError)) markDeclined(signer, e);
    if (useMyLists.getState().lists[kind]?.id !== e.id) return;
    useMyLists.setState((s) => ({ privateLocked: { ...s.privateLocked, [kind]: true } }));
    if (!(err instanceof PrivateTagsLockedError)) console.warn("リストの非公開の項目を開けませんでした", err instanceof Error ? err.message : err);
  }
}

/** 届いたリストの非公開の項目を読む（content が空なら、非公開の項目はない） */
function takePrivate(owner: string, kind: ListKind, e: NDKEvent) {
  if (!PRIVATE_KINDS.includes(kind)) return;
  // 開いたことのある版（content が空なら []）は、すぐに使う（いったん消してから出し直さない）
  const known = knownPrivateTags(owner, e);
  if (known) {
    useMyLists.setState((s) => ({ privateTags: { ...s.privateTags, [kind]: known }, privateLocked: { ...s.privateLocked, [kind]: false } }));
    return;
  }
  useMyLists.setState((s) => {
    const privateTags = { ...s.privateTags };
    delete privateTags[kind];
    return { privateTags, privateLocked: { ...s.privateLocked, [kind]: true } };
  });
  if (!wasDeclined(e)) void openListPrivate(owner, kind, e);
}

// 署名者ができたら、開けていなかった非公開の項目を開く（同じ署名者に断られた版は、もう頼まない）
onPrivateTagsSigner(() => {
  const { owner, lists, privateLocked } = useMyLists.getState();
  if (!owner || signerPubkey() !== owner) return;
  for (const kind of PRIVATE_KINDS) {
    const e = lists[kind];
    if (e && privateLocked[kind] && !wasDeclined(e)) void openListPrivate(owner, kind, e);
  }
});

let subs: NDKSubscription[] = [];
const emojiSets = new Map<string, NDKEvent>();
/**
 * 取りに行っている（届いた）絵文字パックの座標。絵文字パック（emojiPacks.ts）は、ここで取りに行くパックを取りに行き直さず、
 * 届いたものを onEmojiSet で受け取る（前は同じパックを、ここと絵文字のピッカーの 2 か所で取りに行き、それぞれ署名を確かめていた）
 */
const emojiSetsAsked = new Set<string>();
const emojiSetListeners = new Set<(e: NDKEvent) => void>();

/** 署名を確かめた絵文字パック（kind 30030）を受け取る。登録したときに、もう届いているものも渡す */
export function onEmojiSet(fn: (e: NDKEvent) => void): () => void {
  emojiSetListeners.add(fn);
  for (const e of emojiSets.values()) fn(e);
  return () => {
    emojiSetListeners.delete(fn);
  };
}

/** この座標の絵文字パックを、ここ（自分の絵文字の一覧の読み込み）で取りに行っている・届いたか */
export const emojiSetAsked = (coord: string) => emojiSetsAsked.has(coord) || emojiSets.has(coord);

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
  fresh.forEach((r) => emojiSetsAsked.add(r));
  const filters = fresh.map((r) => {
    const [, author, ...d] = r.split(":");
    return { kinds: [NDKKind.EmojiSet], authors: [author], "#d": [d.join(":")] };
  });
  const checks: Promise<unknown>[] = [];
  const sub = ndk.subscribe(filters, {
    closeOnEose: true,
    cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
    onEvent: (e) => {
      // 絵文字パックは他人が書いたもの。署名を確かめてから使う（偽物の新しい版で、絵を差し替えられないように）
      checks.push(verified(e).then((ok) => {
        if (!ok) return;
        const key = `${NDKKind.EmojiSet}:${e.pubkey}:${e.tagValue("d") ?? ""}`;
        const prev = emojiSets.get(key);
        if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
        emojiSets.set(key, e);
        rebuildEmojis();
        for (const fn of [...emojiSetListeners]) fn(e);
      }));
    },
    // 届かなかったパックは（確かめ終わってから数える）、絵文字のピッカーが開いたときに取りに行けるようにする
    onEose: () => void Promise.allSettled(checks).then(() => fresh.forEach((r) => !emojiSets.has(r) && emojiSetsAsked.delete(r))),
  });
  subs.push(sub);
}

export function startLists(owner: string) {
  if (useMyLists.getState().owner === owner && subs.length > 0) return;
  stopLists();
  useMyLists.setState({ owner, ready: false, lists: {}, privateTags: {}, privateLocked: {}, emojis: [] });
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
            takePrivate(owner, kind, e);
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
  // 終わりを待たずに止めた問い合わせのパックも、ピッカーが取りに行けるように（届いたものは emojiSets に残る）
  emojiSetsAsked.clear();
  useMyLists.setState({ owner: null, ready: false, lists: {}, privateTags: {}, privateLocked: {}, emojis: [] });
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

/**
 * 公開の項目（タグ）と非公開の項目（自分あてに暗号化した content）の両方を書き換える。
 * 非公開の項目を開けないときは書かない（開けないまま書くと、非公開の項目を消してしまう）
 */
export function editListPrivate(kind: ListKind, mutatePublic: (tags: string[][]) => string[][], mutatePrivate: (tags: string[][]) => string[][]): Promise<void> {
  const run = (editQueues.get(kind) ?? Promise.resolve()).catch(() => {}).then(() => applyPrivateEdit(kind, mutatePublic, mutatePrivate));
  editQueues.set(kind, run);
  return run;
}

const sameTags = (a: string[][], b: string[][]) => a.length === b.length && a.every((t, i) => t.length === b[i].length && t.every((x, j) => x === b[i][j]));

async function applyPrivateEdit(kind: ListKind, mutatePublic: (tags: string[][]) => string[][], mutatePrivate: (tags: string[][]) => string[][]) {
  if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const { ready, lists, owner } = useMyLists.getState();
  if (!ready || !owner) throw new Error(t("リストを読み込み中です。少し待ってからもう一度お試しください"));
  const current = lists[kind];
  const before = current ? (await openPrivateTags(owner, current)).map((t) => [...t]) : [];
  const tags = mutatePublic((current?.tags ?? []).map((t) => [...t]));
  const priv = mutatePrivate(before.map((t) => [...t]));
  // 非公開の項目が変わらないなら、暗号化し直さない（署名アプリの確認を 1 つ減らす）
  const content = sameTags(before, priv) ? (current?.content ?? "") : await sealPrivateTags(owner, priv);
  // 書き手を決めておく（暗号化・署名を待つあいだにアカウントを切り替えたら、署名しない）
  const next = new NDKEvent(ndk, { kind, content, tags, pubkey: owner });
  await signAndPublishReplaceable(next, (current?.created_at ?? 0) + 1);
  rememberPrivateTags(owner, next.id, priv);
  if (useMyLists.getState().owner !== owner) return;
  useMyLists.setState((s) => ({
    lists: { ...s.lists, [kind]: next },
    privateTags: { ...s.privateTags, [kind]: priv },
    privateLocked: { ...s.privateLocked, [kind]: false },
  }));
}

async function applyEdit(kind: ListKind, mutate: (tags: string[][]) => string[][]) {
  if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const { ready, lists, owner } = useMyLists.getState();
  if (!ready) throw new Error(t("リストを読み込み中です。少し待ってからもう一度お試しください"));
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
const hasPrivateE = (tags: Tags | undefined, id: string) => !!tags?.some((t) => t[0] === "e" && t[1] === id);

export function isBookmarked(id: string) {
  const s = useMyLists.getState();
  return hasE(s.lists[NDKKind.BookmarkList], id) || hasPrivateE(s.privateTags[NDKKind.BookmarkList], id);
}
/** 非公開でブックマークしているか */
export function isPrivateBookmark(id: string) {
  return hasPrivateE(useMyLists.getState().privateTags[NDKKind.BookmarkList], id);
}
export function isPinned(id: string) {
  return hasE(useMyLists.getState().lists[NDKKind.PinList], id);
}

const eIds = (tags: Tags | undefined) => tags?.filter((t) => t[0] === "e" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]) ?? [];

/** ブックマークした投稿の id（公開のものと、非公開のもの） */
export function useBookmarkIds(): string[] {
  const list = useMyLists((s) => s.lists[NDKKind.BookmarkList]);
  const priv = useMyLists((s) => s.privateTags[NDKKind.BookmarkList]);
  return useMemo(() => [...new Set([...eIds(list?.tags), ...eIds(priv)])], [list, priv]);
}

/** 非公開のブックマーク（id）と、まだ開けていないか */
export function usePrivateBookmarks(): { ids: string[]; locked: boolean } {
  const priv = useMyLists((s) => s.privateTags[NDKKind.BookmarkList]);
  const locked = useMyLists((s) => !!s.privateLocked[NDKKind.BookmarkList]);
  return useMemo(() => ({ ids: eIds(priv), locked }), [priv, locked]);
}

/**
 * ブックマークに入れる・外す（新しいものは末尾に足す）。privately：非公開で入れる（自分あてに暗号化して、ほかの人には見えない）。
 * 省略すると、設定の「はじめから非公開」に従う。外すときは、公開・非公開の両方から外す
 */
export async function setBookmark(event: NDKEvent, on: boolean, privately?: boolean) {
  const isPrivate = privately ?? useListPrefs.getState().bookmarkPrivate;
  const without = (tags: string[][]) => tags.filter((t) => !(t[0] === "e" && t[1] === event.id));
  // 公開の項目だけを変えるときは、非公開の項目を開かない（署名アプリの確認を出さない）
  if (!isPrivateBookmark(event.id) && !(on && isPrivate)) {
    await editList(NDKKind.BookmarkList, (tags) => (on ? [...without(tags), ["e", event.id]] : without(tags)));
    return;
  }
  await editListPrivate(
    NDKKind.BookmarkList,
    (tags) => (on && !isPrivate ? [...without(tags), ["e", event.id]] : without(tags)),
    (tags) => (on && isPrivate ? [...without(tags), ["e", event.id]] : without(tags)),
  );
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
  if (!/^[a-zA-Z0-9_]+$/.test(shortcode)) throw new Error(t("名前は英数字と _ だけにしてください"));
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
