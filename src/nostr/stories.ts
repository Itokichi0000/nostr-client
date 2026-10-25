// のろし（ストーリー）：フォローしている人が、この 24 時間に上げた写真つきの投稿。
// ホームの上に人ごとの丸いアイコンで並び、押すと写真を 1 枚ずつ全画面でめくる。
// 写真つきの投稿をすると、何もしなくても自動でここに並ぶ（kind 1 の画像の URL・NIP-68 の kind 20）
import { getReplyTag, NDKKind, NDKSubscriptionCacheUsage, type NDKEvent, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { contentWarning, imageMetaFromTags, parseContent, type ImageMeta } from "@/lib/content";
import { isHttpUrl } from "@/lib/openUrl";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";

/** 写真の投稿（NIP-68）。Olas などが使う */
export const PICTURE_KIND = 20 as NDKKind;
/** 何時間前までの写真を並べるか */
export const STORY_HOURS = 24;
/** 1 人分として持っておく投稿の数（新しいものから） */
const PER_AUTHOR = 20;
/** 届いたものを store に書くまでの間（たくさん届いても 1 件ずつ書かない） */
const FLUSH_MS = 200;

export type StoryPost = {
  id: string;
  pubkey: string;
  at: number;
  images: { url: string; meta?: ImageMeta }[];
  /** 本文から画像の URL を除いたもの */
  text: string;
  event: NDKEvent;
};

type StoriesState = { byPubkey: Record<string, StoryPost[]> };
export const useStoriesStore = create<StoriesState>()(() => ({ byPubkey: {} }));

const nowSec = () => Math.floor(Date.now() / 1000);
/** 画像の URL がありそうか（細かくは parseContent で見る） */
const MAYBE_IMAGE = /\.(png|jpe?g|gif|webp|avif|heic)/i;

/** ほかの人への返信は並べない（自分の連投＝自分への返信は残す） */
function isReplyToOthers(e: NDKEvent): boolean {
  if (!getReplyTag(e)) return false;
  const to = e.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]);
  return to.some((p) => p !== e.pubkey);
}

/** 投稿から、のろしに出す写真と本文を取り出す（写真がなければ null） */
export function storyFromEvent(e: NDKEvent): StoryPost | null {
  if (!e.id || (e.kind !== NDKKind.Text && e.kind !== PICTURE_KIND)) return null;
  if (isReplyToOthers(e) || contentWarning(e.tags) !== null) return null;
  // ほとんどの投稿は写真がないので、本文を細かく分ける前に軽く見分ける（フォローが多いと 1 日で数千件届く）
  if (e.kind === NDKKind.Text && !MAYBE_IMAGE.test(e.content) && !e.tags.some((t) => t[0] === "imeta")) return null;
  const images: StoryPost["images"] = [];
  const seen = new Set<string>();
  const add = (url: string, meta?: ImageMeta) => {
    if (!isHttpUrl(url) || seen.has(url)) return;
    seen.add(url);
    images.push({ url, meta });
  };
  let text = e.content;
  if (e.kind === PICTURE_KIND) {
    // kind 20 は imeta タグに写真が入っている（本文は説明だけ）
    for (const [url, meta] of imageMetaFromTags(e.tags)) if (!meta.mime || meta.mime.startsWith("image/")) add(url, meta);
  } else {
    for (const seg of parseContent(e.content, e.tags)) {
      if (seg.type !== "image") continue;
      add(seg.url, seg.meta);
      text = text.split(seg.url).join("");
    }
  }
  if (images.length === 0) return null;
  return { id: e.id, pubkey: e.pubkey, at: e.created_at ?? 0, images, text: text.replace(/\s+/g, " ").trim(), event: e };
}

let draft: Record<string, StoryPost[]> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  flushTimer = null;
  if (!draft) return;
  useStoriesStore.setState({ byPubkey: draft });
  draft = null;
}

function put(post: StoryPost) {
  const base = draft ?? useStoriesStore.getState().byPubkey;
  const list = base[post.pubkey] ?? [];
  if (list.some((p) => p.id === post.id)) return;
  const next = [...list, post].sort((a, b) => b.at - a.at).slice(0, PER_AUTHOR);
  draft = { ...base, [post.pubkey]: next };
  if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
}

function onEvent(e: NDKEvent) {
  const post = storyFromEvent(e);
  if (!post || post.at < nowSec() - STORY_HOURS * 3600) return;
  // 人の名前の下に全画面で出すので、署名を確かめてから並べる（写真つきだけなので数は少ない）
  void verified(e).then((ok) => {
    if (ok && authors.has(post.pubkey)) put(post);
  });
}

let sub: NDKSubscription | null = null;
let watchingKey = "";
let authors = new Set<string>();

function subscribe() {
  sub?.stop();
  sub = null;
  if (authors.size === 0) return;
  sub = ndk.subscribe(
    { kinds: [NDKKind.Text, PICTURE_KIND], authors: [...authors], since: nowSec() - STORY_HOURS * 3600 },
    { closeOnEose: false, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent },
  );
}

/** フォローしている人と自分ののろしを聞く（Services から。人が変わったら聞き直す） */
export function watchStories(pubkeys: string[]) {
  const sorted = [...new Set(pubkeys)].sort();
  const key = sorted.join(",");
  if (key === watchingKey) return;
  watchingKey = key;
  authors = new Set(sorted);
  // 外れた人の分は消す
  const current = draft ?? useStoriesStore.getState().byPubkey;
  draft = Object.fromEntries(Object.entries(current).filter(([p]) => authors.has(p)));
  flush();
  subscribe();
}

/** 裏から戻った・リレーがつなぎ直されたとき（NDK は購読を送り直さないので、作り直す） */
export function refreshStories() {
  if (watchingKey) subscribe();
}

export function stopStories() {
  sub?.stop();
  sub = null;
  watchingKey = "";
  authors = new Set();
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  draft = null;
  useStoriesStore.setState({ byPubkey: {} });
}
