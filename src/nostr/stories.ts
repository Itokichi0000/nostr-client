// けむり（ストーリー）：24 時間で消える、写真とひとこと。
//   - みんなに：kind 20（NIP-68 の写真の投稿）に t タグ "noroshi-story" と expiration（NIP-40、24 時間）を付けて上げる
//   - 親しい友達だけ：同じ中身を rumor にして、友達 1 人ずつにギフトラップ（NIP-59）で送る（DM と同じ封筒。リレーには中身も宛先の一覧も見えない）。
//     受け取った側は DM の受信（dm/store.ts）が開けて、ここに渡す
//   - 親しい友達の一覧：kind 30000（NIP-51 のフォローセット）d="noroshi-close-friends"。中身は自分あてに暗号化（NIP-44）して、ほかの人には見えない
//   - フォローの人のふつうの写真つき投稿（kind 1 の画像・kind 20）も、上げてから 24 時間はけむりとして並べる（何もしなくても自動で）。
//     写真 1 枚を 1 つのけむりにし、元の投稿（note）に ♥・返信・「投稿を開く」でつなぐ
import { useHomeDigest } from "@/components/home/homeDigest";
import { getReplyTag, NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { create } from "zustand";

import { contentWarning, imageMetaFromTags, parseContent } from "@/lib/content";
import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";

import { remember } from "./eventCache";
import { useDeleted } from "./hidden";
import { useMutedPubkeys } from "./mute";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { onReconnect } from "./reconnect";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent, withSignerTimeout } from "./signers";

export const STORY_KIND = 20;
export const STORY_TAG = "noroshi-story";
export const STORY_SEC = 24 * 3600;
export const CLOSE_FRIENDS_KIND = 30000;
export const CLOSE_FRIENDS_D = "noroshi-close-friends";
/** 親しい友達の上限（1 人ずつ封をするので、署名アプリに頼む数が増えすぎないように） */
export const MAX_CLOSE_FRIENDS = 30;

export type Story = {
  id: string;
  pubkey: string;
  createdAt: number;
  expires: number;
  text: string;
  /** 親しい友達だけのものは、画像も暗号化して置く（key・nonce・hash で開く） */
  image?: { url: string; mime: string; dim?: string; key?: string; nonce?: string; hash?: string };
  /** 親しい友達だけに送られたもの */
  close?: boolean;
  /** フォローの人のふつうの写真つき投稿から作ったもの（元の投稿の id）。消すのは投稿の画面から */
  note?: string;
};

type StoriesState = {
  owner: string | null;
  byId: Record<string, Story>;
  /** 見たけむりの id（端末の中だけ） */
  seen: Record<string, true>;
  /** 親しい友達（null は読み込み中） */
  closeFriends: string[] | null;
  closeEvent: NDKEvent | null;
};

export const useStories = create<StoriesState>()(() => ({ owner: null, byId: {}, seen: {}, closeFriends: null, closeEvent: null }));

const nowSec = () => Math.floor(Date.now() / 1000);
/** これより先の時刻のけむりは受け取らない（いつまでも列の先頭に居座らせない） */
const FUTURE_GRACE = 900;

const seenKey = (owner: string) => `noroshi.stories.seen.${owner}`;
const closeKey = (owner: string) => `noroshi.stories.close.${owner}`;
const tagValue = (tags: string[][], name: string) => tags.find((t) => t[0] === name)?.[1];

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(kv.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/** イベント（または rumor）のタグから、けむりを読む。けむりでないものは null */
export function parseStory(e: { id?: string; pubkey: string; created_at?: number; content: string; tags: string[][]; kind?: number }, close = false): Story | null {
  if (e.kind !== STORY_KIND || !e.id) return null;
  if (!e.tags.some((t) => t[0] === "t" && t[1] === STORY_TAG)) return null;
  const createdAt = e.created_at ?? 0;
  if (createdAt > nowSec() + FUTURE_GRACE || contentWarning(e.tags) !== null) return null;
  const exp = Number(tagValue(e.tags, "expiration"));
  // 24 時間より長くは残さない（期限のないもの・遠い先の期限も 24 時間で消す）
  const expires = Math.min(Number.isFinite(exp) && exp > 0 ? exp : createdAt + STORY_SEC, createdAt + STORY_SEC);
  const imeta = e.tags.find((t) => t[0] === "imeta");
  let image: Story["image"];
  if (imeta) {
    const field = (k: string) => imeta.find((v) => v.startsWith(`${k} `))?.slice(k.length + 1);
    const url = field("url");
    const mime = field("m") ?? "image/jpeg";
    const key = field("decryption-key");
    const nonce = field("decryption-nonce");
    const enc = !!key && !!nonce && field("encryption-algorithm") === "aes-gcm";
    if (url && isMediaUrl(url) && mime.startsWith("image/"))
      image = { url, mime, dim: field("dim"), ...(enc ? { key, nonce, hash: field("x") } : {}) };
  }
  const text = e.content.slice(0, 500);
  if (!image && !text.trim()) return null;
  return { id: e.id, pubkey: e.pubkey, createdAt, expires, text, image, close };
}

/** 画像の URL がありそうか（細かくは parseContent で見る。たくさん届くので、署名を確かめる前に軽く見分ける） */
const MAYBE_IMAGE = /\.(png|jpe?g|gif|webp|avif|heic)/i;
const PICTURE_KIND = 20;

/** 写真のありそうな投稿か（署名を確かめる前の、軽い見分け） */
function maybePhotoPost(e: NDKEvent): boolean {
  if (e.kind === PICTURE_KIND) return true;
  return e.kind === NDKKind.Text && (MAYBE_IMAGE.test(e.content) || e.tags.some((t) => t[0] === "imeta"));
}

/** ほかの人への返信か（自分の連投＝自分への返信は、ふつうの投稿として扱う） */
function isReplyToOthers(e: NDKEvent): boolean {
  if (!getReplyTag(e)) return false;
  return e.tags.some((t) => t[0] === "p" && t[1] && t[1] !== e.pubkey);
}

/**
 * フォローの人のふつうの写真つき投稿を、写真 1 枚ずつのけむりにする（写真がなければ空）。
 * 返信・閲覧注意（content-warning）・先の時刻のものは並べない
 */
export function storiesFromPost(e: NDKEvent): Story[] {
  if (!e.id || !maybePhotoPost(e) || isReplyToOthers(e) || contentWarning(e.tags) !== null) return [];
  const createdAt = e.created_at ?? 0;
  if (createdAt > nowSec() + FUTURE_GRACE) return [];
  const images: { url: string; mime: string; dim?: string }[] = [];
  const add = (url: string, mime = "image/jpeg", width?: number, height?: number) => {
    if (!isMediaUrl(url) || images.some((i) => i.url === url) || images.length >= 10) return;
    images.push({ url, mime, dim: width && height ? `${width}x${height}` : undefined });
  };
  let text = e.content;
  if (e.kind === PICTURE_KIND) {
    // kind 20 は imeta タグに写真が入っている（本文は説明だけ）
    for (const [url, m] of imageMetaFromTags(e.tags)) if (!m.mime || m.mime.startsWith("image/")) add(url, m.mime, m.width, m.height);
  } else {
    for (const seg of parseContent(e.content, e.tags)) {
      if (seg.type !== "image") continue;
      add(seg.url, seg.meta?.mime, seg.meta?.width, seg.meta?.height);
      text = text.split(seg.url).join(" ");
    }
  }
  const caption = text.replace(/\s+/g, " ").trim().slice(0, 500);
  return images.map((image, i) => ({
    id: `${e.id}:${i}`,
    pubkey: e.pubkey,
    createdAt,
    expires: createdAt + STORY_SEC,
    text: caption,
    image,
    note: e.id,
  }));
}

function put(stories: Story[]) {
  const now = nowSec();
  const fresh = stories.filter((s) => s.expires > now && !useStories.getState().byId[s.id]);
  if (fresh.length === 0) return;
  useStories.setState((st) => {
    const byId = { ...st.byId };
    for (const s of fresh) byId[s.id] = s;
    return { byId };
  });
}

// ─── 親しい友達だけのけむり（端末に覚えておく。開き直しても 24 時間は見られる） ───

function savePrivate(owner: string) {
  const now = nowSec();
  const list = Object.values(useStories.getState().byId).filter((s) => s.close && s.expires > now);
  kv.setItem(closeKey(owner), JSON.stringify(list));
}

/** DM の受信から：ギフトラップで届いた kind 20 の rumor */
export function receivePrivateStory(owner: string, rumor: { id?: string; pubkey: string; created_at?: number; content: string; tags: string[][]; kind?: number }) {
  const s = parseStory(rumor, true);
  if (!s || useStories.getState().owner !== owner) return;
  put([s]);
  savePrivate(owner);
}

// ─── 始める・やめる ───────────────────────────────────

let closeSub: NDKSubscription | null = null;

export function startStories(owner: string) {
  if (useStories.getState().owner === owner) return;
  stopStories();
  const now = nowSec();
  const saved = readJson<Story[]>(closeKey(owner), []).filter((s) => s && s.expires > now);
  const seen = readJson<Record<string, true>>(seenKey(owner), {});
  useStories.setState({ owner, byId: Object.fromEntries(saved.map((s) => [s.id, s])), seen, closeFriends: null, closeEvent: null });
  closeSub = ndk.subscribe(
    { kinds: [CLOSE_FRIENDS_KIND], authors: [owner], "#d": [CLOSE_FRIENDS_D] },
    {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) =>
        void verified(e).then(async (ok) => {
          if (!ok || e.pubkey !== owner || useStories.getState().owner !== owner) return;
          const prev = useStories.getState().closeEvent;
          if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
          const list = await readCloseFriends(owner, e).catch(() => null);
          if (useStories.getState().owner !== owner || list === null) return;
          useStories.setState({ closeEvent: e, closeFriends: list });
        }),
      onEose: () => {
        if (useStories.getState().owner === owner && useStories.getState().closeFriends === null) useStories.setState({ closeFriends: [] });
      },
    },
  );
}

export function stopStories() {
  closeSub?.stop();
  closeSub = null;
  useStories.setState({ owner: null, byId: {}, seen: {}, closeFriends: null, closeEvent: null });
}

/** ログアウトで、端末に覚えた親しい友達だけのけむりと「見た」の記録を消す */
export function forgetStories(owner: string) {
  kv.removeItem(closeKey(owner));
  kv.removeItem(seenKey(owner));
}

export function markStorySeen(id: string) {
  const { owner, seen } = useStories.getState();
  if (!owner || seen[id]) return;
  const next = { ...seen, [id]: true as const };
  // 古い記録は 500 件まで
  const keys = Object.keys(next);
  if (keys.length > 500) for (const k of keys.slice(0, keys.length - 500)) delete next[k];
  useStories.setState({ seen: next });
  kv.setItem(seenKey(owner), JSON.stringify(next));
}

// ─── みんなのけむり（フォローの人） ───────────────────────

/** フォローの人のけむりを購読する（ホームが見えているあいだ） */
/** 写真つきのふつうの投稿（kind 1）を読み直す間隔。けむりは急がないので、ずっと聞かずにときどき読む */
const PHOTO_POLL_MS = 3 * 60 * 1000;

export function watchPublicStories(authors: string[]): () => void {
  if (authors.length === 0) return () => {};
  const who = authors.slice(0, 500);
  let live: NDKSubscription | null = null;
  let poll: NDKSubscription | null = null;
  let pending: Story[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let since = nowSec() - STORY_SEC;
  const flush = () => {
    timer = null;
    put(pending);
    pending = [];
  };
  const onEvent = (e: NDKEvent) => {
    // 写真のない投稿がほとんどなので、署名を確かめる前に落とす
    if (!maybePhotoPost(e)) return;
    void verified(e).then((ok) => {
      if (!ok) return;
      const story = parseStory(e.rawEvent() as Parameters<typeof parseStory>[0]);
      const found = story ? [story] : storiesFromPost(e);
      if (found.length === 0) return;
      // 「投稿を開く」・♥ ですぐ使えるよう、元の投稿を覚えておく
      if (!story) remember(e);
      pending.push(...found);
      timer ??= setTimeout(flush, 150);
    });
  };
  // けむり（kind 20）はずっと聞く。ふつうの写真つき投稿（kind 1）は、タイムラインと同じものを二重に聞き続けると重いので、
  // 3 分ごとに前回より新しいものだけを読みに行く（前は kind 1 もずっと聞いていて、届く投稿を全部 2 回ずつ受け取っていた）
  const start = () => {
    live?.stop();
    live = ndk.subscribe(
      { kinds: [STORY_KIND], authors: who, since: nowSec() - STORY_SEC },
      { closeOnEose: false, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent },
    );
  };
  const readPhotos = () => {
    poll?.stop();
    const from = since;
    since = nowSec() - 60;
    poll = ndk.subscribe({ kinds: [NDKKind.Text], authors: who, since: from }, { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent });
  };
  start();
  readPhotos();
  const every = setInterval(readPhotos, PHOTO_POLL_MS);
  // あいだに届いた写真つきの投稿は、ホームのタイムライン（もう聞いている）から拾う
  const whoSet = new Set(who);
  const handled = new Set<string>();
  const offDigest = useHomeDigest.subscribe((st) => {
    for (const e of st.events) {
      if (e.kind !== NDKKind.Text || !whoSet.has(e.pubkey) || handled.has(e.id)) continue;
      handled.add(e.id);
      onEvent(e);
    }
    if (handled.size > 3000) handled.clear();
  });
  const off = onReconnect(() => {
    start();
    readPhotos();
  });
  return () => {
    off();
    offDigest();
    clearInterval(every);
    if (timer) clearTimeout(timer);
    live?.stop();
    poll?.stop();
  };
}

export type StoryRing = { pubkey: string; stories: Story[]; unseen: boolean; close: boolean };

/** けむりを人ごとにまとめる（まだ見ていない人を先に、新しい順） */
export function useStoryRings(authors: Set<string> | null): StoryRing[] {
  const byId = useStories((s) => s.byId);
  const seen = useStories((s) => s.seen);
  const owner = useStories((s) => s.owner);
  const muted = useMutedPubkeys();
  // 消した投稿・偽の署名だとわかった投稿のけむりは出さない
  const deleted = useDeleted((s) => s.ids);
  return useMemo(() => {
    const now = nowSec();
    const groups = new Map<string, Story[]>();
    for (const s of Object.values(byId)) {
      if (s.expires <= now) continue;
      if (s.pubkey !== owner && muted.has(s.pubkey)) continue;
      if (deleted[s.note ?? s.id]) continue;
      // 親しい友達だけのけむりも、フォローしている人のものだけ（知らない人に全画面のけむりを送り込ませない）
      if (authors && !authors.has(s.pubkey) && s.pubkey !== owner) continue;
      const list = groups.get(s.pubkey) ?? [];
      list.push(s);
      groups.set(s.pubkey, list);
    }
    return [...groups]
      .map(([pubkey, stories]) => {
        stories.sort((a, b) => a.createdAt - b.createdAt);
        return { pubkey, stories, unseen: stories.some((s) => !seen[s.id]), close: stories.some((s) => s.close) };
      })
      .sort((a, b) => {
        if (a.pubkey === owner) return -1;
        if (b.pubkey === owner) return 1;
        if (a.unseen !== b.unseen) return a.unseen ? -1 : 1;
        return b.stories[b.stories.length - 1].createdAt - a.stories[a.stories.length - 1].createdAt;
      });
  }, [byId, seen, owner, authors, muted, deleted]);
}

// ─── 上げる・消す ─────────────────────────────────────

/** けむりの写真。親しい友達だけのものは暗号化して置いたもの（key・nonce） */
export type StoryMedia = { url: string; mime: string; sha256?: string; width?: number; height?: number; key?: string; nonce?: string };

function storyTags(media: StoryMedia | undefined, at: number): string[][] {
  const tags: string[][] = [["t", STORY_TAG], ["expiration", String(at + STORY_SEC)], ["alt", "けむり（24 時間で消えるストーリー）"]];
  if (media) {
    const im = ["imeta", `url ${media.url}`, `m ${media.mime}`];
    if (media.sha256) im.push(`x ${media.sha256}`);
    if (media.width && media.height) im.push(`dim ${media.width}x${media.height}`);
    if (media.key && media.nonce) im.push("encryption-algorithm aes-gcm", `decryption-key ${media.key}`, `decryption-nonce ${media.nonce}`);
    tags.push(im);
  }
  return tags;
}

/** みんなに見えるけむりを上げる */
export async function postPublicStory(text: string, media?: StoryMedia): Promise<void> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const at = nowSec();
  const ev = new NDKEvent(ndk, { kind: STORY_KIND, content: text.trim(), tags: storyTags(media, at), created_at: at });
  await signEvent(ev);
  await publishFast(ev);
  const s = parseStory(ev.rawEvent() as Parameters<typeof parseStory>[0]);
  if (s) put([s]);
}

/**
 * 親しい友達だけのけむり。中身（rumor）を作って返す（送るのは DM の送り方で、dm/store.ts の sendPrivateStory）。
 * rumor には宛先の p タグを入れない（受け取った人どうしに、ほかの友達がわからないように）
 */
export function buildPrivateStory(owner: string, text: string, media?: StoryMedia): NDKEvent {
  const at = nowSec();
  const rumor = new NDKEvent(ndk, { kind: STORY_KIND, content: text.trim(), tags: storyTags(media, at), created_at: at, pubkey: owner });
  rumor.id = rumor.getEventHash();
  return rumor;
}

export function rememberOwnPrivateStory(owner: string, rumor: NDKEvent) {
  receivePrivateStory(owner, rumor.rawEvent() as Parameters<typeof parseStory>[0]);
}

/** 自分のけむりを消す（みんなのものは削除のイベント、親しい友達のものは手元から） */
export async function deleteStory(s: Story): Promise<void> {
  const { owner } = useStories.getState();
  if (!s.close) {
    if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
    const del = new NDKEvent(ndk, { kind: 5, content: "", tags: [["e", s.id], ["k", String(STORY_KIND)]] });
    await signEvent(del);
    await publishFast(del);
  }
  useStories.setState((st) => {
    const byId = { ...st.byId };
    delete byId[s.id];
    return { byId };
  });
  if (owner && s.close) savePrivate(owner);
}

// ─── 親しい友達の一覧 ─────────────────────────────────

async function readCloseFriends(owner: string, e: NDKEvent): Promise<string[]> {
  const out = new Set<string>();
  if (e.content && ndk.signer) {
    const plain = await withSignerTimeout(ndk.signer.decrypt(ndk.getUser({ pubkey: owner }), e.content, "nip44"));
    const tags = JSON.parse(plain) as unknown;
    if (Array.isArray(tags)) for (const t of tags) if (Array.isArray(t) && t[0] === "p" && /^[0-9a-f]{64}$/.test(String(t[1]))) out.add(String(t[1]));
  }
  return [...out];
}

let closeQueue: Promise<void> = Promise.resolve();

/** 親しい友達に入れる・外す（一覧は自分あてに暗号化して上げる） */
export function setCloseFriend(pubkey: string, on: boolean): Promise<void> {
  const run = closeQueue.catch(() => {}).then(async () => {
    const { owner, closeFriends, closeEvent } = useStories.getState();
    if (!owner || !ndk.signer) throw new Error("署名方式でログインすると使えます");
    if (closeFriends === null) throw new Error("一覧を読み込み中です。少し待ってからもう一度お試しください");
    const next = on ? [...new Set([...closeFriends, pubkey])] : closeFriends.filter((p) => p !== pubkey);
    if (next.length > MAX_CLOSE_FRIENDS) throw new Error(`親しい友達は ${MAX_CLOSE_FRIENDS} 人までです`);
    const content = await withSignerTimeout(ndk.signer.encrypt(ndk.getUser({ pubkey: owner }), JSON.stringify(next.map((p) => ["p", p])), "nip44"));
    const ev = new NDKEvent(ndk, { kind: CLOSE_FRIENDS_KIND, content, tags: [["d", CLOSE_FRIENDS_D], ["title", "親しい友達"]] });
    await signAndPublishReplaceable(ev, (closeEvent?.created_at ?? 0) + 1);
    if (useStories.getState().owner !== owner) return;
    useStories.setState({ closeFriends: next, closeEvent: ev });
  });
  closeQueue = run;
  return run;
}
