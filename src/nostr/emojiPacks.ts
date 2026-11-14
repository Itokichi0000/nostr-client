// 絵文字のパック（NIP-30 の kind 30030）と、自分の絵文字の一覧（kind 10030）。
//   - パック：d タグ（名前の id）・title（古い形は name）・description・image と、emoji タグ（["emoji", 短い名前, 画像の URL]）
//   - 自分の一覧：使うパックを ["a", "30030:<作った人>:<d>"]、1 つずつ足した絵文字を ["emoji", 短い名前, 画像の URL]
// Misskey・nostter の人たちのように、ほかの人のパックをさがして「使う」・見かけた絵文字を 1 つだけもらう・自分のパックを作る。
// 他人が書いたパックは、署名を確かめてから置き場に入れる（偽物の新しい版で、本物の絵を差し替えられないように）
import { NDKEvent, NDKKind, NDKRelaySet, NDKSubscriptionCacheUsage, nip19, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import { DEV_RELAY_URL } from "@/config/relays";
import { searchRelayUrls } from "./searchRelays";
import { cleanName } from "@/lib/format";
import { isMediaUrl } from "@/lib/mediaUrl";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "./account";
import { editList, emojiSetAsked, onEmojiSet, useMyLists, type CustomEmoji } from "./lists";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent } from "./signers";
import { t } from "@/i18n";

export const EMOJI_SET = NDKKind.EmojiSet as number; // 30030
export const EMOJI_LIST = NDKKind.EmojiList as number; // 10030

/** NIP-30 の短い名前：英数字と _ と -（長すぎるものは受けない） */
export const SHORTCODE = /^[A-Za-z0-9_-]{1,64}$/;
/** 1 つのパックで読む絵文字の数（大きすぎるパックで画面が重くならないように） */
const MAX_EMOJIS = 600;

export type PackEmoji = CustomEmoji & { set?: string };

export type EmojiPack = {
  /** "30030:<作った人>:<d>" */
  coord: string;
  pubkey: string;
  d: string;
  title: string;
  about: string;
  image?: string;
  emojis: PackEmoji[];
  at: number;
};

export const packCoord = (pubkey: string, d: string) => `${EMOJI_SET}:${pubkey}:${d}`;

export function parseCoord(coord: string): { pubkey: string; d: string } | null {
  const m = coord.match(/^30030:([0-9a-f]{64}):([\s\S]{0,200})$/);
  return m ? { pubkey: m[1], d: m[2] } : null;
}

export const packNaddr = (p: { pubkey: string; d: string }) => nip19.naddrEncode({ kind: EMOJI_SET, pubkey: p.pubkey, identifier: p.d });

/** naddr（または座標）から、パックの座標を取り出す */
export function coordFromParam(param: string): string | null {
  const raw = param.replace(/^nostr:/, "");
  if (raw.startsWith("30030:")) return parseCoord(raw) ? raw : null;
  try {
    const dec = nip19.decode(raw);
    if (dec.type !== "naddr" || dec.data.kind !== EMOJI_SET || !/^[0-9a-f]{64}$/.test(dec.data.pubkey)) return null;
    return packCoord(dec.data.pubkey, dec.data.identifier);
  } catch {
    return null;
  }
}

/** emoji タグから、使ってよい絵文字だけを取り出す（形の正しい名前・https の画像。同じ名前は先のもの） */
export function emojisFromTags(tags: string[][], set?: string, max = MAX_EMOJIS): PackEmoji[] {
  const out: PackEmoji[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    if (out.length >= max) break;
    if (t[0] !== "emoji" || !SHORTCODE.test(t[1] ?? "") || !isMediaUrl(t[2]) || seen.has(t[1])) continue;
    seen.add(t[1]);
    // 4 つ目（どのパックの絵文字か）が正しい形なら残す（リアクションで見かけた絵文字から、元のパックを開けるように）
    const from = set ?? (t[3] && parseCoord(t[3]) ? t[3] : undefined);
    out.push(from ? { shortcode: t[1], url: t[2], set: from } : { shortcode: t[1], url: t[2] });
  }
  return out;
}

export function parsePack(e: NDKEvent): EmojiPack | null {
  if (e.kind !== EMOJI_SET) return null;
  const d = e.tagValue("d");
  if (d === undefined || d.length > 200) return null;
  const coord = packCoord(e.pubkey, d);
  const title = cleanName(e.tagValue("title") || e.tagValue("name") || d || "").slice(0, 60);
  const about = (e.tagValue("description") || e.tagValue("summary") || "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, 300);
  const image = e.tagValue("image");
  return {
    coord,
    pubkey: e.pubkey,
    d,
    title: title || t("（名前のないパック）"),
    about,
    image: isMediaUrl(image) ? image : undefined,
    emojis: emojisFromTags(e.tags, coord),
    at: e.created_at ?? 0,
  };
}

// ─── パックの置き場（確かめたものだけ） ─────────────────────

export const usePackStore = create<{ packs: Record<string, EmojiPack>; events: Record<string, NDKEvent> }>()(() => ({ packs: {}, events: {} }));

/** 届いたパックを、署名を確かめてから置き場に入れる（新しいほうを残す） */
export async function rememberPack(e: NDKEvent): Promise<EmojiPack | null> {
  if (e.kind !== EMOJI_SET || !(await verified(e))) return null;
  const pack = parsePack(e);
  if (!pack) return null;
  const prev = usePackStore.getState().packs[pack.coord];
  if (prev && prev.at > pack.at) return prev;
  if (prev && prev.at === pack.at && usePackStore.getState().events[pack.coord]?.id === e.id) return prev;
  usePackStore.setState((s) => ({ packs: { ...s.packs, [pack.coord]: pack }, events: { ...s.events, [pack.coord]: e } }));
  return pack;
}

const requested = new Set<string>();

// 自分の絵文字の一覧（kind 10030）が使っているパックは lists.ts が取りに行って確かめる。届いたものをここの置き場にも入れる
// （同じパックを 2 か所で取りに行かない）
onEmojiSet((e) => void rememberPack(e));

/** パックを取りに行く（まだ取りに行っていないものだけ）。作った人ごとにまとめて 1 つの REQ にする */
export function loadPacks(coords: string[], force = false) {
  const byAuthor = new Map<string, string[]>();
  for (const c of coords) {
    // lists.ts が取りに行っている（届いた）パックも、取りに行き直さない
    if (!force && (requested.has(c) || emojiSetAsked(c))) continue;
    const p = parseCoord(c);
    if (!p) continue;
    requested.add(c);
    byAuthor.set(p.pubkey, [...(byAuthor.get(p.pubkey) ?? []), p.d]);
  }
  if (byAuthor.size === 0) return;
  const filters: NDKFilter[] = [...byAuthor].map(([author, ds]) => ({ kinds: [EMOJI_SET], authors: [author], "#d": ds }));
  ndk.subscribe(filters, {
    closeOnEose: true,
    cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
    onEvent: (e) => void rememberPack(e),
  });
}

export function usePack(coord: string | null): EmojiPack | null | undefined {
  const pack = usePackStore((s) => (coord ? s.packs[coord] : undefined));
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  useEffect(() => {
    if (!coord) return;
    loadPacks([coord], true);
    const t = setTimeout(() => setGaveUp(coord), 8000);
    return () => clearTimeout(t);
  }, [coord]);
  if (!coord) return null;
  return pack ?? (gaveUp === coord ? null : undefined);
}

// ─── 自分の一覧（kind 10030） ─────────────────────────────

/** 自分の一覧で使っているパック（a タグの順） */
export function useMyPackRefs(): string[] {
  const list = useMyLists((s) => s.lists[NDKKind.EmojiList]);
  return useMemo(() => {
    const out: string[] = [];
    for (const t of list?.tags ?? []) if (t[0] === "a" && t[1] && parseCoord(t[1]) && !out.includes(t[1])) out.push(t[1]);
    return out;
  }, [list]);
}

/** 自分の一覧に 1 つずつ足した絵文字（パックから来たものではないもの） */
export function useMyOwnEmojis(): PackEmoji[] {
  const list = useMyLists((s) => s.lists[NDKKind.EmojiList]);
  return useMemo(() => emojisFromTags(list?.tags ?? []), [list]);
}

/** 自分の一覧で使っているパック（読み込めたもの）。ピッカーの並びに使う */
export function useMyPacks(): EmojiPack[] {
  const refs = useMyPackRefs();
  const packs = usePackStore((s) => s.packs);
  useEffect(() => loadPacks(refs), [refs]);
  return useMemo(() => refs.map((c) => packs[c]).filter((p): p is EmojiPack => !!p && p.emojis.length > 0), [refs, packs]);
}

export function isPackInUse(coord: string): boolean {
  return !!useMyLists.getState().lists[NDKKind.EmojiList]?.tags.some((t) => t[0] === "a" && t[1] === coord);
}

/** パックを使う・使うのをやめる（自分の一覧の a タグ） */
export async function setPackInUse(coord: string, on: boolean) {
  if (!parseCoord(coord)) throw new Error(t("パックの形が正しくありません"));
  await editList(NDKKind.EmojiList, (tags) => {
    const rest = tags.filter((t) => !(t[0] === "a" && t[1] === coord));
    return on ? [...rest, ["a", coord]] : rest;
  });
}

/** 見かけた絵文字を、自分の一覧に 1 つ足す。同じ名前で別の絵のものがあれば、名前のうしろに _2 などを付ける。返すのは足した名前 */
export async function addEmojiToMyList(emoji: { shortcode: string; url: string }): Promise<{ shortcode: string; already: boolean }> {
  if (!SHORTCODE.test(emoji.shortcode)) throw new Error(t("この絵文字の名前は使えない形です（英数字と _ と - だけ）"));
  if (!isMediaUrl(emoji.url)) throw new Error(t("この絵文字の画像は https ではないので、足せません"));
  let result = { shortcode: emoji.shortcode, already: false };
  await editList(NDKKind.EmojiList, (tags) => {
    const own = tags.filter((t) => t[0] === "emoji" && t[1]);
    if (own.some((t) => t[1] === emoji.shortcode && t[2] === emoji.url)) {
      result = { shortcode: emoji.shortcode, already: true };
      return tags;
    }
    let code = emoji.shortcode;
    for (let i = 2; own.some((t) => t[1] === code); i++) code = `${emoji.shortcode.slice(0, 58)}_${i}`;
    result = { shortcode: code, already: false };
    return [...tags, ["emoji", code, emoji.url]];
  });
  return result;
}

// ─── パックをさがす ────────────────────────────────────

export type BrowseMode = "new" | "follows" | "mine" | "search";
export type BrowseItem = { pack: EmojiPack; users: number };

/** 使っている人の数を数える（フォローの人の一覧から。数えるだけなので、確かめず端末にも残さない） */
function countUsers(lists: Map<string, NDKEvent>): Map<string, number> {
  const n = new Map<string, number>();
  for (const e of lists.values())
    for (const c of new Set(e.tags.filter((t) => t[0] === "a" && t[1]?.startsWith("30030:")).map((t) => t[1]))) n.set(c, (n.get(c) ?? 0) + 1);
  return n;
}

const norm = (s: string) => s.normalize("NFKC").toLowerCase();

/** 名前・説明・絵文字の名前で探す */
export function packMatches(p: EmojiPack, q: string): boolean {
  const w = norm(q.trim());
  if (!w) return true;
  return norm(p.title).includes(w) || norm(p.about).includes(w) || p.emojis.some((e) => norm(e.shortcode).includes(w));
}

/**
 * パックの一覧：新しいもの・フォローの人が使っているもの（使っている人の多い順）・自分で作ったもの・さがす（NIP-50 と、読み込んだものの中から）
 */
export function useBrowsePacks(mode: BrowseMode, query: string, follows: string[]): { items: BrowseItem[]; loading: boolean } {
  const me = useAccount((s) => s.pubkey);
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const packs = usePackStore((s) => s.packs);
  const [state, setState] = useState<{ key: string; coords: string[]; users: Record<string, number>; loading: boolean }>({ key: "", coords: [], users: {}, loading: true });
  const q = query.trim();
  const followKey = follows.length > 0 ? `${follows.length}:${follows[0]}` : "0";
  const key = `${mode}:${mode === "search" ? q : ""}:${mode === "follows" ? followKey : ""}:${me ?? ""}`;

  useEffect(() => {
    let stopped = false;
    const found = new Set<string>();
    let users: Record<string, number> = {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = (done = false) => {
      timer = null;
      if (!stopped) setState((s) => ({ key, coords: [...found], users, loading: done ? false : s.key === key ? s.loading : true }));
    };
    const take = (e: NDKEvent) =>
      void rememberPack(e).then((p) => {
        if (!p || stopped) return;
        found.add(p.coord);
        timer ??= setTimeout(flush, 150);
      });
    const subs: { stop: () => void }[] = [];
    const finish = () => setTimeout(() => flush(true), 300);
    const delay = mode === "search" ? 450 : 0;
    const start = setTimeout(() => {
      if (mode === "new") {
        subs.push(ndk.subscribe({ kinds: [EMOJI_SET], limit: 80 }, { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: take, onEose: finish }));
      } else if (mode === "mine") {
        if (!me) return flush(true);
        subs.push(ndk.subscribe({ kinds: [EMOJI_SET], authors: [me] }, { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: take, onEose: finish }));
      } else if (mode === "follows") {
        const authors = follows.slice(0, 400);
        if (authors.length === 0) return flush(true);
        // フォローの人が作ったパック
        subs.push(ndk.subscribe({ kinds: [EMOJI_SET], authors, limit: 120 }, { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: take }));
        // フォローの人が使っているパック（一覧の a タグ）。数えるだけなので確かめない
        const lists = new Map<string, NDKEvent>();
        subs.push(
          ndk.subscribe(
            { kinds: [EMOJI_LIST], authors },
            {
              closeOnEose: true,
              skipVerification: true,
              dontSaveToCache: true,
              cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
              onEvent: (e) => {
                const prev = lists.get(e.pubkey);
                if (!prev || (prev.created_at ?? 0) < (e.created_at ?? 0)) lists.set(e.pubkey, e);
              },
              onEose: () => {
                const n = countUsers(lists);
                users = Object.fromEntries(n);
                const top = [...n].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([c]) => c);
                for (const c of top) found.add(c);
                loadPacks(top);
                flush();
                finish();
              },
            },
          ),
        );
      } else if (mode === "search") {
        if (!q) return flush(true);
        // 読み込んだパックの中からも探す
        for (const p of Object.values(usePackStore.getState().packs)) if (packMatches(p, q)) found.add(p.coord);
        flush();
        subs.push(
          ndk.subscribe(
            { kinds: [EMOJI_SET], search: q, limit: 50 },
            {
              closeOnEose: true,
              cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
              relaySet: NDKRelaySet.fromRelayUrls(devMode ? [DEV_RELAY_URL] : searchRelayUrls(), ndk),
              onEvent: take,
              onEose: finish,
            },
          ),
        );
      }
    }, delay);
    const stop = setTimeout(() => flush(true), 9000);
    return () => {
      stopped = true;
      clearTimeout(start);
      clearTimeout(stop);
      if (timer) clearTimeout(timer);
      subs.forEach((s) => s.stop());
    };
    // key に mode・q・follows・me が入っている
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, devMode]);

  const cur = state.key === key ? state : { coords: [], users: {} as Record<string, number>, loading: true };
  const items = useMemo(() => {
    const out: BrowseItem[] = [];
    for (const c of cur.coords) {
      const pack = packs[c];
      if (!pack || (pack.emojis.length === 0 && pack.pubkey !== me)) continue;
      // さがす：検索リレーは本文で探すので、名前・絵文字の名前に当たるものだけを残す（開発のテスト用リレーは search を見ない）
      if (mode === "search" && !packMatches(pack, q)) continue;
      out.push({ pack, users: cur.users[c] ?? 0 });
    }
    return out.sort((a, b) => (mode === "follows" ? b.users - a.users || b.pack.at - a.pack.at : b.pack.at - a.pack.at));
  }, [cur.coords, cur.users, packs, mode, q, me]);
  return { items, loading: cur.loading };
}

// ─── 自分のパックを作る・直す ─────────────────────────────

/** いちばん新しい、自分のパックの本物（偽物の新しい版を土台にしない） */
async function latestOwnPack(me: string, d: string, ms = 6000): Promise<NDKEvent | undefined> {
  const got = await new Promise<NDKEvent[]>((resolve) => {
    const list = new Map<string, NDKEvent>();
    const t = setTimeout(() => resolve([...list.values()]), ms);
    ndk.subscribe(
      { kinds: [EMOJI_SET], authors: [me], "#d": [d], limit: 5 },
      {
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        groupable: false,
        closeOnEose: true,
        onEvent: (e) => list.set(e.id, e),
        onEose: () => {
          clearTimeout(t);
          resolve([...list.values()]);
        },
      },
    );
  });
  const cached = usePackStore.getState().events[packCoord(me, d)];
  let best: NDKEvent | undefined;
  for (const e of [...got, ...(cached ? [cached] : [])]) {
    if (e.pubkey !== me || e.tagValue("d") !== d || !(await verified(e))) continue;
    if (!best || (best.created_at ?? 0) < (e.created_at ?? 0)) best = e;
  }
  return best;
}

const packQueues = new Map<string, Promise<unknown>>();

/** 自分のパックを書き換える（同じパックへの書き換えは 1 つずつ順に） */
function editPack(d: string, mutate: (tags: string[][]) => string[][]): Promise<EmojiPack> {
  const run = (packQueues.get(d) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const me = useAccount.getState().pubkey;
      if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
      const prev = await latestOwnPack(me, d);
      if (!prev) throw new Error(t("パックを読み込めませんでした。少し待ってからもう一度お試しください"));
      const tags = mutate(prev.tags.map((t) => [...t]));
      const next = new NDKEvent(ndk, { kind: EMOJI_SET, content: prev.content ?? "", tags, pubkey: me });
      await signAndPublishReplaceable(next, (prev.created_at ?? 0) + 1);
      const pack = await rememberPack(next);
      if (!pack) throw new Error(t("パックを作り直せませんでした"));
      return pack;
    });
  packQueues.set(d, run);
  return run;
}

const randomId = () => Array.from({ length: 12 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");

/** 新しいパックを作り、自分の一覧でも使う */
export async function createPack(title: string, about: string): Promise<EmojiPack> {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const name = title.trim().slice(0, 60);
  if (!name) throw new Error(t("パックの名前を入れてください"));
  const d = randomId();
  const tags: string[][] = [["d", d], ["title", name]];
  if (about.trim()) tags.push(["description", about.trim().slice(0, 300)]);
  const ev = new NDKEvent(ndk, { kind: EMOJI_SET, content: "", tags, pubkey: me });
  await signAndPublishReplaceable(ev);
  const pack = await rememberPack(ev);
  if (!pack) throw new Error(t("パックを作れませんでした"));
  await setPackInUse(pack.coord, true).catch(() => undefined);
  return pack;
}

export function renamePack(d: string, title: string, about: string) {
  const name = title.trim().slice(0, 60);
  if (!name) return Promise.reject(new Error(t("パックの名前を入れてください")));
  return editPack(d, (tags) => {
    const rest = tags.filter((t) => !["title", "name", "description"].includes(t[0]));
    const at = Math.max(0, rest.findIndex((t) => t[0] === "d") + 1);
    const meta: string[][] = [["title", name], ...(about.trim() ? [["description", about.trim().slice(0, 300)]] : [])];
    return [...rest.slice(0, at), ...meta, ...rest.slice(at)];
  });
}

/** パックに絵文字を足す（同じ名前があれば絵を差し替える） */
export function addEmojiToPack(d: string, shortcode: string, url: string) {
  if (!SHORTCODE.test(shortcode)) return Promise.reject(new Error(t("名前は英数字と _ と - だけにしてください")));
  if (!isMediaUrl(url)) return Promise.reject(new Error(t("画像の URL が https ではありません")));
  return editPack(d, (tags) => {
    const i = tags.findIndex((t) => t[0] === "emoji" && t[1] === shortcode);
    if (i >= 0) {
      const next = [...tags];
      next[i] = ["emoji", shortcode, url];
      return next;
    }
    return [...tags, ["emoji", shortcode, url]];
  });
}

export function removeEmojiFromPack(d: string, shortcode: string) {
  return editPack(d, (tags) => tags.filter((t) => !(t[0] === "emoji" && t[1] === shortcode)));
}

/** パックの表紙（image タグ）を変える */
export function setPackImage(d: string, url: string | null) {
  if (url && !isMediaUrl(url)) return Promise.reject(new Error(t("画像の URL が https ではありません")));
  return editPack(d, (tags) => [...tags.filter((t) => t[0] !== "image"), ...(url ? [["image", url]] : [])]);
}

/** パックを消す（NIP-09 の削除の依頼。自分の一覧からも外す） */
export async function deletePack(pack: EmojiPack) {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer || pack.pubkey !== me) throw new Error(t("自分のパックだけ消せます"));
  const del = new NDKEvent(ndk, { kind: NDKKind.EventDeletion, content: "", tags: [["a", pack.coord], ["k", String(EMOJI_SET)]], pubkey: me });
  await signEvent(del);
  await publishFast(del);
  if (isPackInUse(pack.coord)) await setPackInUse(pack.coord, false).catch(() => undefined);
  usePackStore.setState((s) => {
    const { [pack.coord]: _, ...packs } = s.packs;
    return { packs };
  });
}
