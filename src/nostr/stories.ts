// けむり（ストーリー）：24 時間で消える、写真とひとこと。
//   - みんなに：kind 20（NIP-68 の写真の投稿）に t タグ "noroshi-story" と expiration（NIP-40、24 時間）を付けて上げる
//   - 親しい友達だけ：同じ中身を rumor にして、友達 1 人ずつにギフトラップ（NIP-59）で送る（DM と同じ封筒。リレーには中身も宛先の一覧も見えない）。
//     受け取った側は DM の受信（dm/store.ts）が開けて、ここに渡す
//   - 親しい友達の一覧：kind 30000（NIP-51 のフォローセット）d="noroshi-close-friends"。中身は自分あてに暗号化（NIP-44）して、ほかの人には見えない
//   - フォローの人のふつうの写真つき投稿（kind 1 の画像・kind 20）も、上げてから 24 時間はけむりとして並べる（何もしなくても自動で）。
//     写真 1 枚を 1 つのけむりにし、元の投稿（note）に ♥・返信・「投稿を開く」でつなぐ
//   - 選んだ人だけ：親しい友達と同じ封筒で、そのけむりだけ選んだ人（30 人まで）に送る。rumor に ["noroshi-audience","chosen"]
//   - 見た人：見た人の Noroshi が、上げた人にだけ封筒（kind STORY_VIEW_KIND の rumor）で知らせる（足あとと同じ仕組み・同じ条件）
//   - 記録：自分のけむりは、消えたあとも端末に残して見返せる（ログアウトで消す）。ミュート：その人のけむりを列に出さない（端末の中だけ）
import { useHomeDigest } from "@/components/home/homeDigest";
import { getReplyTag, NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { create } from "zustand";

import { contentWarning, imageMetaFromTags, parseContent } from "@/lib/content";
import { flushOnHide } from "@/lib/flushOnHide";
import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";
import { usePrefs } from "@/lib/prefs";
import { isStoryTextSize, STORY_BGS, type StoryTextSize } from "@/theme/storyLook";

import { sendFootprint } from "./dm/store";
import { remember } from "./eventCache";
import { forgetStoryResponses } from "./storyComments";
import { signsWithoutAsking } from "./footprints";
import { useDeleted } from "./hidden";
import { isMuted, useMutedPubkeys } from "./mute";
import { isFollowing, myContacts } from "./myFollows";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { onReconnect } from "./reconnect";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent, withSignerTimeout } from "./signers";
import { t } from "@/i18n";
import { CUSTOM_D, CUSTOM_KINDS, CUSTOM_TAGS } from "./customEvents";
import {
  addYoursTag,
  commentsTag,
  inkTag,
  readAddYours,
  readCommentsMode,
  readInk,
  readStickers,
  readTexts,
  stickerTags,
  textTags,
  type StoryAddYours,
  type StoryCommentsMode,
  type StorySticker,
  type StoryText,
} from "./storyStickers";

export const STORY_KIND = 20;
/** 動画の Kemuri（NIP-71 の短い動画）。60 秒まで */
export const STORY_VIDEO_KIND = 22;
export const STORY_KINDS = [STORY_KIND, STORY_VIDEO_KIND];
export const MAX_STORY_VIDEO_SEC = 60;
export const STORY_TAG = CUSTOM_TAGS.story;
export const STORY_SEC = 24 * 3600;
export const CLOSE_FRIENDS_KIND = 30000;
export const CLOSE_FRIENDS_D = CUSTOM_D.closeFriends;
/** 親しい友達の上限（1 人ずつ封をするので、署名アプリに頼む数が増えすぎないように） */
export const MAX_CLOSE_FRIENDS = 30;
/** そのけむりだけ選んで見せる人の上限（親しい友達と同じ） */
export const MAX_CHOSEN = 30;
/** 「見ました」の中身の kind（NIP にない。通知サーバーの server/src/format.js と同じ値） */
export const STORY_VIEW_KIND = CUSTOM_KINDS.storyView;
const AUDIENCE_TAG = CUSTOM_TAGS.storyAudience;
const BG_TAG = CUSTOM_TAGS.storyBg;
const SIZE_TAG = CUSTOM_TAGS.storySize;
/** ほかの人の Kemuri を自分の Kemuri に載せたもの：元の人（公開鍵）。文字だけの元は、その文も写す（元が消えても見えるように） */
const FROM_TAG = CUSTOM_TAGS.storyFrom;
const FROM_TEXT_TAG = CUSTOM_TAGS.storyFromText;

export type Story = {
  id: string;
  pubkey: string;
  /** 20（写真・文字）か 22（動画）。前の版で端末に残したものにはないので、ないときは 20 */
  kind?: 20 | 22;
  createdAt: number;
  expires: number;
  text: string;
  /** 親しい友達だけのものは、画像も暗号化して置く（key・nonce・hash で開く） */
  image?: { url: string; mime: string; dim?: string; key?: string; nonce?: string; hash?: string };
  /** 親しい友達だけ・選んだ人だけに送られたもの（封をして届いたもの） */
  close?: boolean;
  /** 親しい友達でなく、そのけむりのために選ばれた人に送られたもの */
  audience?: "chosen";
  /** 文字だけのけむりの地の色・文字の大きさ（theme/storyLook.ts） */
  bg?: string;
  size?: StoryTextSize;
  /** 紹介している投稿（q タグ） */
  quote?: string;
  /** ほかの人の Kemuri を載せたもの（Instagram の「ストーリーズに追加」）。元の人と、文字だけの元の文 */
  from?: { pubkey: string; text?: string };
  /** 動画の Kemuri（kind 22）。親しい友達だけのものは暗号化して置く（key・nonce・hash で開く）。poster は表紙の絵 */
  video?: { url: string; mime: string; dim?: string; duration?: number; poster?: string; key?: string; nonce?: string; hash?: string };
  /** コメント・リアクション・答えを、みんなに見せるか・上げた人にだけか（封をしたものはいつも author） */
  comments?: StoryCommentsMode;
  /** ステッカー・置いた文字・手描きの線（nostr/storyStickers.ts。描くのは components/story/StoryLayers.tsx） */
  stickers?: StorySticker[];
  texts?: StoryText[];
  ink?: string;
  /** 「あなたも」のお題をつないで上げたもの */
  addYours?: StoryAddYours;
  /** 自分の封をしたけむりを届けた人（端末の中だけ。rumor には入れない） */
  to?: string[];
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
  /** けむりをミュートした人（端末の中だけ。フォローもミュートもそのまま） */
  muted: Record<string, true>;
  /** 自分のけむりを見た人：けむりの id → 公開鍵 → 見た時刻 */
  views: Record<string, Record<string, number>>;
  /** 自分のけむりの記録（新しい順。消えたあとも端末に残す） */
  archive: Story[];
};

const EMPTY = { byId: {}, seen: {}, closeFriends: null, closeEvent: null, muted: {}, views: {}, archive: [] };

export const useStories = create<StoriesState>()(() => ({ owner: null, ...EMPTY }));

const nowSec = () => Math.floor(Date.now() / 1000);
/** これより先の時刻のけむりは受け取らない（いつまでも列の先頭に居座らせない） */
const FUTURE_GRACE = 900;

const seenKey = (owner: string) => `noroshi.stories.seen.${owner}`;
const closeKey = (owner: string) => `noroshi.stories.close.${owner}`;
const mutedKey = (owner: string) => `noroshi.stories.muted.${owner}`;
const viewsKey = (owner: string) => `noroshi.stories.views.${owner}`;
const archiveKey = (owner: string) => `noroshi.stories.archive.${owner}`;
const chosenKey = (owner: string) => `noroshi.stories.chosen.${owner}`;
const viewedKey = (owner: string) => `noroshi.stories.viewed.${owner}`;
const HEX = /^[0-9a-f]{64}$/;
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
  if ((e.kind !== STORY_KIND && e.kind !== STORY_VIDEO_KIND) || !e.id) return null;
  if (!e.tags.some((t) => t[0] === "t" && t[1] === STORY_TAG)) return null;
  const createdAt = e.created_at ?? 0;
  if (createdAt > nowSec() + FUTURE_GRACE || contentWarning(e.tags) !== null) return null;
  const exp = Number(tagValue(e.tags, "expiration"));
  // 24 時間より長くは残さない（期限のないもの・遠い先の期限も 24 時間で消す）
  const expires = Math.min(Number.isFinite(exp) && exp > 0 ? exp : createdAt + STORY_SEC, createdAt + STORY_SEC);
  const imeta = e.tags.find((t) => t[0] === "imeta");
  const isVideo = e.kind === STORY_VIDEO_KIND;
  let image: Story["image"];
  let video: Story["video"];
  if (imeta) {
    const field = (k: string) => imeta.find((v) => v.startsWith(`${k} `))?.slice(k.length + 1);
    const url = field("url");
    const mime = field("m") ?? (isVideo ? "video/mp4" : "image/jpeg");
    const key = field("decryption-key");
    const nonce = field("decryption-nonce");
    const enc = !!key && !!nonce && field("encryption-algorithm") === "aes-gcm";
    const sealed = enc ? { key, nonce, hash: field("x") } : {};
    if (!isVideo && url && isMediaUrl(url) && mime.startsWith("image/")) image = { url, mime, dim: field("dim"), ...sealed };
    if (isVideo && url && isMediaUrl(url) && mime.startsWith("video/")) {
      const dur = Number(field("duration"));
      // 60 秒をこえる動画は Kemuri として扱わない（長さが書いていないものは、見る画面が 60 秒で次へ送る）
      if (Number.isFinite(dur) && dur > MAX_STORY_VIDEO_SEC + 0.5) return null;
      const poster = field("image");
      video = {
        url,
        mime,
        dim: field("dim"),
        ...(Number.isFinite(dur) && dur > 0 ? { duration: dur } : {}),
        ...(poster && isMediaUrl(poster) ? { poster } : {}),
        ...sealed,
        ...(!enc && field("x") ? { hash: field("x") } : {}),
      };
    }
  }
  // 動画の Kemuri は動画がなければ Kemuri でない
  if (isVideo && !video) return null;
  const text = e.content.slice(0, 500);
  const q = tagValue(e.tags, "q");
  const quote = q && HEX.test(q) ? q : undefined;
  const fromPk = tagValue(e.tags, FROM_TAG);
  const from = fromPk && HEX.test(fromPk) ? { pubkey: fromPk, text: tagValue(e.tags, FROM_TEXT_TAG)?.slice(0, 500) || undefined } : undefined;
  const stickers = readStickers(e.tags);
  const texts = readTexts(e.tags);
  const ink = readInk(e.tags);
  if (!image && !video && !text.trim() && !quote && !from?.text && stickers.length === 0 && texts.length === 0 && !ink) return null;
  const bg = tagValue(e.tags, BG_TAG);
  const size = tagValue(e.tags, SIZE_TAG);
  const addYours = readAddYours(e.tags);
  return {
    id: e.id,
    pubkey: e.pubkey,
    kind: isVideo ? STORY_VIDEO_KIND : STORY_KIND,
    createdAt,
    expires,
    text,
    image,
    ...(video ? { video } : {}),
    close,
    comments: readCommentsMode(e.tags, close),
    ...(stickers.length > 0 ? { stickers } : {}),
    ...(texts.length > 0 ? { texts } : {}),
    ...(ink ? { ink } : {}),
    ...(addYours ? { addYours } : {}),
    ...(close && tagValue(e.tags, AUDIENCE_TAG) === "chosen" ? { audience: "chosen" as const } : {}),
    ...(bg && STORY_BGS.some((b) => b.id === bg) ? { bg } : {}),
    ...(isStoryTextSize(size) ? { size } : {}),
    ...(quote ? { quote } : {}),
    ...(from ? { from } : {}),
  };
}

/** 画像の URL がありそうか（細かくは parseContent で見る。たくさん届くので、署名を確かめる前に軽く見分ける） */
const MAYBE_IMAGE = /\.(png|jpe?g|gif|webp|avif|heic)/i;
const PICTURE_KIND = 20;

/** 写真のありそうな投稿か（署名を確かめる前の、軽い見分け） */
function maybePhotoPost(e: NDKEvent): boolean {
  // Kemuri のハイライト（期限なしで上げ直した写真）は、Kemuri の列に戻さない
  if (e.kind === PICTURE_KIND) return !e.tags.some((t) => t[0] === CUSTOM_TAGS.storyHighlight);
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
  // 自分のけむり（ほかの端末で上げたものも）は記録に残す
  const { owner } = useStories.getState();
  const own = fresh.filter((s) => s.pubkey === owner && !s.note);
  if (owner && own.length > 0) addToArchive(owner, own);
}

// ─── 記録（自分のけむり） ───────────────────────────────

/** 記録に残す数 */
const ARCHIVE_MAX = 300;

function addToArchive(owner: string, stories: Story[]) {
  const st = useStories.getState();
  if (st.owner !== owner) return;
  const known = new Set(st.archive.map((s) => s.id));
  const add = stories.filter((s) => !known.has(s.id));
  if (add.length === 0) return;
  const archive = [...add, ...st.archive].sort((a, b) => b.createdAt - a.createdAt).slice(0, ARCHIVE_MAX);
  useStories.setState({ archive });
  kv.setItem(archiveKey(owner), JSON.stringify(archive));
}

/** 記録から消す（端末の中だけ。リレーの上のけむりはそのまま） */
export function removeFromArchive(id: string) {
  const { owner, archive } = useStories.getState();
  if (!owner) return;
  const next = archive.filter((s) => s.id !== id);
  useStories.setState({ archive: next });
  kv.setItem(archiveKey(owner), JSON.stringify(next));
}

// ─── ミュート（その人のけむりを列に出さない） ───────────────────

export function setStoryMuted(pubkey: string, on: boolean) {
  const { owner, muted } = useStories.getState();
  if (!owner || !HEX.test(pubkey)) return;
  const next = { ...muted };
  if (on) next[pubkey] = true;
  else delete next[pubkey];
  useStories.setState({ muted: next });
  kv.setItem(mutedKey(owner), JSON.stringify(next));
}

// ─── 選んだ人（前回選んだ人を覚えておく） ─────────────────────

export function lastChosen(owner: string): string[] {
  const list = readJson<unknown>(chosenKey(owner), []);
  return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string" && HEX.test(p)).slice(0, MAX_CHOSEN) : [];
}

export function rememberChosen(owner: string, people: string[]) {
  kv.setItem(chosenKey(owner), JSON.stringify(people.slice(0, MAX_CHOSEN)));
}

// ─── 見た人 ─────────────────────────────────────────

/** 「見ました」の封筒が消えるまで */
const VIEW_EXPIRE_SEC = 2 * 86400;
/** 見た人を覚えておく長さ・けむりの数 */
const VIEWS_KEEP_SEC = 30 * 86400;
const VIEWS_MAX = 200;
/** 1 つのけむりに覚える見た人の数 */
const VIEWERS_MAX = 1000;

let viewsTimer: ReturnType<typeof setTimeout> | null = null;
function saveViewsNow() {
  if (!viewsTimer) return;
  clearTimeout(viewsTimer);
  viewsTimer = null;
  const { owner, views } = useStories.getState();
  if (owner) kv.setItem(viewsKey(owner), JSON.stringify(views));
}
function saveViews() {
  if (viewsTimer) return;
  // ページを閉じる・裏に回るときは待たずに書く（封筒は「処理済み」として残るので、書く前に消えると「見た人」だけが消える）
  flushOnHide(saveViewsNow);
  viewsTimer = setTimeout(saveViewsNow, 500);
}

/** 届いた「見ました」（dm/store.ts の decryptOne が、開いた rumor を渡す）。自分のけむりのものだけ数える */
export function receiveStoryView(owner: string, rumor: { pubkey: string; created_at?: number; tags: string[][] }) {
  const st = useStories.getState();
  const from = rumor.pubkey;
  if (st.owner !== owner || !HEX.test(from) || from === owner) return;
  if (!rumor.tags.some((t) => t[0] === "p" && t[1] === owner)) return;
  const id = tagValue(rumor.tags, "e");
  if (!id || !HEX.test(id)) return;
  const now = nowSec();
  const at = Math.min(rumor.created_at ?? now, now);
  const prev = st.views[id] ?? {};
  if (at < now - VIEWS_KEEP_SEC || Object.hasOwn(prev, from) || Object.keys(prev).length >= VIEWERS_MAX) return;
  // 自分のけむりがまだ届いていないうち（開いた直後は DM の方が先に開くことがある）にも数えておく。
  // 出すのは自分のけむりのものだけ。数が増えたら、記録にあるけむりのものを残す（知らない id で、本物を押し出させない）
  let views: StoriesState["views"] = { ...st.views, [id]: { ...prev, [from]: at } };
  const ids = Object.keys(views);
  if (ids.length > VIEWS_MAX) {
    const order = new Map(st.archive.map((s, i) => [s.id, i]));
    const latest = (k: string) => Math.max(...Object.values(views[k]));
    const rank = (k: string) => (order.has(k) || st.byId[k] ? 0 : 1);
    const keep = ids.sort((a, b) => rank(a) - rank(b) || (order.get(a) ?? 0) - (order.get(b) ?? 0) || latest(b) - latest(a)).slice(0, VIEWS_MAX);
    views = Object.fromEntries(keep.map((k) => [k, views[k]]));
  }
  useStories.setState({ views });
  saveViews();
}

/** 自分のけむりを見た人（新しい順。ミュートした人は出さない） */
export function useStoryViewers(id: string | undefined): { pubkey: string; at: number }[] {
  const views = useStories((s) => (id ? s.views[id] : undefined));
  const muted = useMutedPubkeys();
  return useMemo(
    () =>
      Object.entries(views ?? {})
        .filter(([pk]) => !muted.has(pk))
        .map(([pubkey, at]) => ({ pubkey, at }))
        .sort((a, b) => b.at - a.at),
    [views, muted],
  );
}

/**
 * ほかの人のけむりを見た（story/[pubkey].tsx が呼ぶ）。足あとと同じく、署名の確認が出ないとき（秘密鍵がアプリの中にある）だけ、
 * 上げた人にだけ封をして知らせる。同じけむりには 1 回だけ。フォローの人のふつうの投稿から作ったけむりには送らない
 */
export function sendStoryView(s: Story): void {
  const me = ndk.signer?.pubkey;
  if (!usePrefs.getState().storyViews || !me || s.pubkey === me || s.note || !HEX.test(s.id) || !HEX.test(s.pubkey)) return;
  if (isMuted(s.pubkey) || !signsWithoutAsking()) return;
  const now = nowSec();
  const sent = readJson<Record<string, number>>(viewedKey(me), {});
  if (Object.hasOwn(sent, s.id)) return;
  const keep = Object.fromEntries(Object.entries(sent).filter(([, at]) => typeof at === "number" && now - at < STORY_SEC * 2));
  kv.setItem(viewedKey(me), JSON.stringify({ ...keep, [s.id]: now }));
  const rumor = new NDKEvent(ndk, {
    kind: STORY_VIEW_KIND,
    pubkey: me,
    created_at: now,
    content: "",
    tags: [
      ["p", s.pubkey],
      ["e", s.id],
      ["alt", "Noroshi の Kemuri を見ました"], // i18n-ignore（イベントの中身。ネットワークに出す）
    ],
  });
  const undo = () => {
    const cur = readJson<Record<string, number>>(viewedKey(me), {});
    if (cur[s.id] === now) {
      delete cur[s.id];
      kv.setItem(viewedKey(me), JSON.stringify(cur));
    }
  };
  void sendFootprint(rumor, s.pubkey, [
    ["k", String(STORY_VIEW_KIND)],
    ["expiration", String(now + VIEW_EXPIRE_SEC)],
  ])
    .then((ok) => (ok ? undefined : undo()))
    .catch(undo);
}

// ─── 親しい友達だけのけむり（端末に覚えておく。開き直しても 24 時間は見られる） ───

function savePrivate(owner: string) {
  const now = nowSec();
  const list = Object.values(useStories.getState().byId).filter((s) => s.close && s.expires > now);
  kv.setItem(closeKey(owner), JSON.stringify(list));
}

/**
 * 届いたけむりを端末に書くのは、少しあとにまとめて（届くたびに全部を書き直すと、封筒をたくさん送られたときに
 * 届いた数の 2 乗で重くなる）。やめるとき（stopStories）は待たずに書く
 */
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const SAVE_DELAY_MS = 1500;
function savePrivateSoon(owner: string) {
  if (saveTimer) return;
  flushOnHide(flushPrivateSave);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (useStories.getState().owner === owner) savePrivate(owner);
  }, SAVE_DELAY_MS);
}
function flushPrivateSave() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const { owner } = useStories.getState();
  if (owner) savePrivate(owner);
}

/** 1 人から置いておく、親しい友達だけのけむりの数 */
const MAX_PRIVATE_PER_PERSON = 20;

/** DM の受信から：ギフトラップで届いた kind 20 の rumor */
export function receivePrivateStory(owner: string, rumor: { id?: string; pubkey: string; created_at?: number; content: string; tags: string[][]; kind?: number }) {
  const st = useStories.getState();
  if (st.owner !== owner) return;
  // フォローしていない人のものは置かない（出すのもフォローの人のものだけ。知らない人にたくさん送り込まれても端末に溜めない）。
  // フォロー一覧をまだ読めていないあいだは置いておく（出すときに選ぶ）
  if (rumor.pubkey !== owner && myContacts() && !isFollowing(rumor.pubkey)) return;
  const s = parseStory(rumor, true);
  if (!s) return;
  let n = 0;
  for (const o of Object.values(st.byId)) if (o.close && o.pubkey === s.pubkey) n += 1;
  if (n >= MAX_PRIVATE_PER_PERSON) return;
  put([s]);
  savePrivateSoon(owner);
}

// ─── 始める・やめる ───────────────────────────────────

let closeSub: NDKSubscription | null = null;
/** 署名者ができる前に届いた親しい友達の一覧（開けないので、署名者ができたら開く） */
let waitingClose: NDKEvent | null = null;

/** 届いた親しい友達の一覧を開いて置く。署名者がまだなければ待たせる（空の一覧と決めつけない） */
async function takeCloseFriends(owner: string, e: NDKEvent) {
  const prev = useStories.getState().closeEvent;
  if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
  if (e.content && ndk.signer?.pubkey !== owner) {
    if (!waitingClose || (waitingClose.created_at ?? 0) < (e.created_at ?? 0)) waitingClose = e;
    return;
  }
  const list = await readCloseFriends(owner, e).catch(() => null);
  if (useStories.getState().owner !== owner) return;
  // 開けなかった（署名アプリが答えない など）ときも待たせる。署名者が変わったらもう一度開く
  if (list === null) {
    if (!waitingClose || (waitingClose.created_at ?? 0) < (e.created_at ?? 0)) waitingClose = e;
    return;
  }
  const now = useStories.getState().closeEvent;
  if (now && (now.created_at ?? 0) >= (e.created_at ?? 0)) return;
  useStories.setState({ closeEvent: e, closeFriends: list });
}

/** 署名者ができた・変わったときに呼ぶ（Services）。待たせていた親しい友達の一覧を開く */
export function signerReadyForStories() {
  const { owner } = useStories.getState();
  const e = waitingClose;
  if (!owner || !e || ndk.signer?.pubkey !== owner) return;
  waitingClose = null;
  void takeCloseFriends(owner, e);
}

export function startStories(owner: string) {
  if (useStories.getState().owner === owner) return;
  stopStories();
  const now = nowSec();
  const saved = readJson<Story[]>(closeKey(owner), []).filter((s) => s && s.expires > now);
  const seen = readJson<Record<string, true>>(seenKey(owner), {});
  const archive = readJson<unknown>(archiveKey(owner), []);
  useStories.setState({
    owner,
    ...EMPTY,
    byId: Object.fromEntries(saved.map((s) => [s.id, s])),
    seen,
    muted: readJson<Record<string, true>>(mutedKey(owner), {}),
    views: readJson<StoriesState["views"]>(viewsKey(owner), {}),
    archive: Array.isArray(archive) ? (archive as Story[]).filter((s) => s && typeof s.id === "string" && typeof s.createdAt === "number") : [],
  });
  // 一覧がないとわかったら（読み終わって、届いたものを開き終わり、開くのを待っているものもない）空にする。
  // 届いた一覧を開く前に空と決めると、空のまま選んだときに前の一覧を上書きしてしまう
  let busy = 0;
  let eosed = false;
  const settle = () => {
    if (!eosed || busy > 0 || waitingClose || useStories.getState().owner !== owner) return;
    if (useStories.getState().closeFriends === null) useStories.setState({ closeFriends: [] });
  };
  closeSub = ndk.subscribe(
    { kinds: [CLOSE_FRIENDS_KIND], authors: [owner], "#d": [CLOSE_FRIENDS_D] },
    {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) => {
        busy++;
        void verified(e)
          .then((ok) => {
            if (!ok || e.pubkey !== owner || useStories.getState().owner !== owner) return;
            return takeCloseFriends(owner, e);
          })
          .finally(() => {
            busy--;
            settle();
          });
      },
      onEose: () => {
        eosed = true;
        settle();
      },
    },
  );
}

export function stopStories() {
  flushPrivateSave();
  closeSub?.stop();
  closeSub = null;
  waitingClose = null;
  useStories.setState({ owner: null, ...EMPTY });
  // 置き場を空にしたので、次はまた 24 時間ぶんを読む
  readUntil.clear();
}

/** ログアウトで、端末に覚えたけむり（親しい友達だけのもの・記録・見た人・ミュート・選んだ人）と「見た」の記録を消す */
export function forgetStories(owner: string) {
  // まだ書いていない分は書かない（消したあとに書き戻さない）
  if (saveTimer && (useStories.getState().owner ?? owner) === owner) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  for (const key of [closeKey, seenKey, mutedKey, viewsKey, archiveKey, chosenKey, viewedKey]) kv.removeItem(key(owner));
  // 封をして届いた・送ったコメント・答え・リアクション（storyComments.ts）
  forgetStoryResponses(owner);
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
/** 写真つきの投稿を読むとき、1 つのリレーから受け取る数の上限（フォロー 500 人の 24 時間ぶんを、上限なしに全部受け取っていた） */
const PHOTO_LIMIT = 200;

type PublicStoriesWatch = { refs: number; update: (authors: string[]) => void; stop: () => void; stopTimer: ReturnType<typeof setTimeout> | null };

/**
 * 人ごとに、けむり・写真つき投稿をどの時刻まで読んだか（読んだものはけむりの置き場に残っている）。
 * 聞き直すとき（ほかの画面から戻った・フォローが変わった）は、ここから後だけを読む。前は聞き直すたびに、フォロー全員の 24 時間ぶんを読んでいた
 * （Web 版では、ほかの画面を開くとホームの部品が止まり、戻るたびに聞き直していた）
 */
const readUntil = new Map<string, number>();
const MAX_READ_UNTIL = 3000;

function noteRead(authors: string[], at: number) {
  for (const pk of authors) {
    readUntil.delete(pk);
    readUntil.set(pk, at);
  }
  while (readUntil.size > MAX_READ_UNTIL) readUntil.delete(readUntil.keys().next().value as string);
}

/** 読んだことのない人（24 時間ぶんを読む）と、読んだことのある人・その人たちをどこから読めばよいか */
function splitByRead(authors: string[]): { fresh: string[]; known: string[]; from: number } {
  const floor = nowSec() - STORY_SEC;
  const fresh: string[] = [];
  const known: string[] = [];
  let from = Infinity;
  for (const pk of authors) {
    const at = readUntil.get(pk);
    if (at === undefined || at < floor) fresh.push(pk);
    else {
      known.push(pk);
      from = Math.min(from, at);
    }
  }
  return { fresh, known, from: Number.isFinite(from) ? from : floor };
}
/** いま聞いているもの（ホームの列は 1 つ。フォローが変わっても作り直さずに、聞く人を変える） */
let publicWatch: PublicStoriesWatch | null = null;

/**
 * フォローの人のけむりを聞く。返す関数で止める。
 * フォローが変わって呼び直されたとき（画面の effect の作り直し）は止めずに聞く人を変え、足した人のぶんだけ読む。
 * 止めたあとに聞き直すとき（ほかの画面から戻った）は、人ごとに前に読んだところから読む（readUntil）。
 * 前はフォロー・フォロー解除・ほかの画面から戻るたびに、全員の 24 時間ぶんの投稿を読み直していた
 */
export function watchPublicStories(authors: string[]): () => void {
  if (authors.length === 0) return () => {};
  if (publicWatch) {
    if (publicWatch.stopTimer) clearTimeout(publicWatch.stopTimer);
    publicWatch.stopTimer = null;
    publicWatch.update(authors);
  } else {
    publicWatch = startPublicStories(authors);
  }
  const watch = publicWatch;
  watch.refs += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    watch.refs -= 1;
    if (watch.refs > 0) return;
    // 同じ画面がすぐ呼び直すとき（フォローが変わった）は止めない。呼び直されなければ止める
    watch.stopTimer = setTimeout(() => {
      if (watch.refs > 0 || publicWatch !== watch) return;
      publicWatch = null;
      watch.stop();
    }, 0);
  };
}

function startPublicStories(authors: string[]): PublicStoriesWatch {
  let who = authors.slice(0, 500);
  let whoSet = new Set(who);
  let live: NDKSubscription | null = null;
  let poll: NDKSubscription | null = null;
  const reads: NDKSubscription[] = [];
  let pending: Story[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    put(pending);
    pending = [];
  };
  const onEvent = (e: NDKEvent) => {
    // 写真のない投稿がほとんどなので、署名を確かめる前に落とす（動画の Kemuri は parseStory が見分ける）
    if (!maybePhotoPost(e) && e.kind !== STORY_VIDEO_KIND) return;
    // id が中身と合うか・署名が正しいかを確かめてから使う（verified が id を中身から計算し直す）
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
  // ふつうの写真つき投稿の読み方。フォロー全員の投稿が届くが、使うのは写真のありそうなものだけで、それは onEvent が verified() で
  // 確かめてから使う。NDK に全部を確かめさせない（id の計算し直しも）・確かめていないものを端末のキャッシュに入れない
  const photoOpts = {
    closeOnEose: true,
    cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
    skipVerification: true,
    skipValidation: true,
    dontSaveToCache: true,
    onEvent,
  };
  /** 写真つき投稿を読む。読み終わったら（途中で止めたら覚えない）、その人たちをそこまで読んだと覚える */
  const readPhotosOf = (people: string[], since: number) => {
    const at = nowSec() - 60;
    return ndk.subscribe(
      { kinds: [NDKKind.Text], authors: people, since, limit: PHOTO_LIMIT },
      { ...photoOpts, onEose: () => noteRead(people, at) },
    );
  };
  /** 1 回だけ読む（けむりと写真つき投稿）。読んだことのない人は 24 時間ぶん、ある人は前に読んだところから */
  const readOnce = (list: string[]) => {
    const { fresh, known, from } = splitByRead(list);
    const floor = nowSec() - STORY_SEC;
    for (const [people, since] of [
      [fresh, floor],
      [known, from],
    ] as const) {
      if (people.length === 0) continue;
      reads.push(ndk.subscribe({ kinds: STORY_KINDS, authors: [...people], since }, { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent }));
      reads.push(readPhotosOf([...people], since));
    }
    while (reads.length > 20) reads.shift()?.stop();
  };
  // けむり（kind 20）は、いまからの分をずっと聞く。ふつうの写真つき投稿（kind 1）は、タイムラインと同じものを二重に聞き続けると重いので、
  // 3 分ごとに前回より新しいものだけを読みに行く（前は kind 1 もずっと聞いていて、届く投稿を全部 2 回ずつ受け取っていた）
  const listen = () => {
    live?.stop();
    live = ndk.subscribe(
      { kinds: STORY_KINDS, authors: who, since: nowSec() - 60 },
      { closeOnEose: false, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent },
    );
  };
  let since = nowSec() - 60;
  /** ホームの「フォロー」に新しい投稿が届いた時刻（届いているあいだは、写真つきの投稿もそこから拾える） */
  let digestAt = 0;
  const readPhotos = () => {
    // フォローのタイムラインが動いているあいだは読みに行かない。同じ投稿を 3 分ごとにフォロー全員ぶんまとめて受け取り直し、
    // 公開リレーでは 1 回に 2,000 件を超えて、そのたびに画面が止まっていた（2026-11-03）。止まっているとき（ほかのフィード・
    // 下を読んでいて新着を溜めている）だけ、前に読んだところから読む
    if (Date.now() - digestAt < PHOTO_POLL_MS) return;
    poll?.stop();
    const from = since;
    since = nowSec() - 60;
    poll = readPhotosOf(who, from);
  };
  readOnce(who);
  listen();
  const every = setInterval(readPhotos, PHOTO_POLL_MS);
  // あいだに届いた写真つきの投稿は、ホームのタイムライン（もう聞いている）から拾う
  const handled = new Set<string>();
  const offDigest = useHomeDigest.subscribe((st, prev) => {
    if (st.events !== prev.events && st.events.length > 0) {
      digestAt = Date.now();
      since = nowSec() - 60;
    }
    for (const e of st.events) {
      if (e.kind !== NDKKind.Text || !whoSet.has(e.pubkey) || handled.has(e.id)) continue;
      handled.add(e.id);
      onEvent(e);
    }
    if (handled.size > 3000) handled.clear();
  });
  const off = onReconnect(() => {
    // つなぎ直したリレーで聞き逃したかもしれない分（前に読んだところから）
    readOnce(who);
    listen();
  });
  const update = (next: string[]) => {
    const nextWho = next.slice(0, 500);
    const added = nextWho.filter((pk) => !whoSet.has(pk));
    who = nextWho;
    whoSet = new Set(nextWho);
    // 外した人だけなら何もしない（並べるときにフォローの人だけに絞っている。次に読むときから外れる）
    if (added.length === 0) return;
    // 足した人の分だけ読み、ずっと聞くけむりの購読は、足した人も入れて今から聞き直す
    readOnce(added);
    listen();
  };
  const stop = () => {
    off();
    offDigest();
    clearInterval(every);
    if (timer) clearTimeout(timer);
    live?.stop();
    poll?.stop();
    for (const sub of reads) sub.stop();
  };
  return { refs: 0, update, stop, stopTimer: null };
}

export type StoryRing = { pubkey: string; stories: Story[]; unseen: boolean; close: boolean };

/** けむりを人ごとにまとめる（まだ見ていない人を先に、新しい順）。withMuted：けむりをミュートした人も入れる（その人のけむりを開いたとき） */
export function useStoryRings(authors: Set<string> | null, withMuted = false): StoryRing[] {
  const byId = useStories((s) => s.byId);
  const seen = useStories((s) => s.seen);
  const owner = useStories((s) => s.owner);
  const storyMuted = useStories((s) => s.muted);
  const muted = useMutedPubkeys();
  // 消した投稿・偽の署名だとわかった投稿のけむりは出さない
  const deleted = useDeleted((s) => s.ids);
  return useMemo(() => {
    const now = nowSec();
    const groups = new Map<string, Story[]>();
    for (const s of Object.values(byId)) {
      if (s.expires <= now) continue;
      if (s.pubkey !== owner && muted.has(s.pubkey)) continue;
      if (!withMuted && Object.hasOwn(storyMuted, s.pubkey)) continue;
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
        return { pubkey, stories, unseen: stories.some((s) => !seen[s.id]), close: stories.some((s) => s.close && s.audience !== "chosen") };
      })
      .sort((a, b) => {
        if (a.pubkey === owner) return -1;
        if (b.pubkey === owner) return 1;
        if (a.unseen !== b.unseen) return a.unseen ? -1 : 1;
        return b.stories[b.stories.length - 1].createdAt - a.stories[a.stories.length - 1].createdAt;
      });
  }, [byId, seen, owner, authors, muted, deleted, storyMuted, withMuted]);
}

// ─── 上げる・消す ─────────────────────────────────────

/** けむりの写真。親しい友達だけのものは暗号化して置いたもの（key・nonce） */
export type StoryMedia = {
  url: string;
  mime: string;
  sha256?: string;
  width?: number;
  height?: number;
  key?: string;
  nonce?: string;
  /** 動画の長さ（秒。60 秒まで）と表紙の絵（https） */
  duration?: number;
  poster?: string;
};

/** 動画の Kemuri として上げるか（mime が video/*） */
export const isVideoMedia = (m: StoryMedia | undefined) => !!m && m.mime.startsWith("video/");

/** けむりの見た目と紹介する投稿・消えるまでの時間 */
export type StoryOptions = {
  bg?: string;
  size?: StoryTextSize;
  quote?: { id: string; author?: string };
  hours?: number;
  /** ほかの人の Kemuri を載せるとき：元の id・人・文字だけの元の文 */
  from?: { id: string; pubkey: string; text?: string };
  /** コメントをみんなに見せるか・自分にだけか（封をした Kemuri では使わない。いつも本人にだけ） */
  comments?: StoryCommentsMode;
  stickers?: StorySticker[];
  texts?: StoryText[];
  /** 手描きの線（lib/doodleCodec.ts の encodeDoodle で縮めたもの） */
  ink?: string;
  addYours?: StoryAddYours;
};

function storyTags(media: StoryMedia | undefined, at: number, opt: StoryOptions = {}): string[][] {
  const hours = Math.min(Math.max(opt.hours ?? 24, 1), 24);
  const tags: string[][] = [["t", STORY_TAG], ["expiration", String(at + hours * 3600)], ["alt", "Kemuri（24 時間で消えるストーリー）"]]; // i18n-ignore
  if (opt.from && HEX.test(opt.from.id) && HEX.test(opt.from.pubkey)) {
    tags.push(["q", opt.from.id, "", opt.from.pubkey], [FROM_TAG, opt.from.pubkey]);
    if (opt.from.text?.trim()) tags.push([FROM_TEXT_TAG, opt.from.text.slice(0, 500)]);
  } else if (opt.quote && HEX.test(opt.quote.id)) tags.push(opt.quote.author && HEX.test(opt.quote.author) ? ["q", opt.quote.id, "", opt.quote.author] : ["q", opt.quote.id]);
  if (!media && opt.bg && STORY_BGS.some((b) => b.id === opt.bg)) tags.push([BG_TAG, opt.bg]);
  if (!media && opt.size) tags.push([SIZE_TAG, opt.size]);
  if (opt.comments === "author") tags.push(commentsTag("author"));
  if (opt.stickers?.length) tags.push(...stickerTags(opt.stickers));
  if (opt.texts?.length) tags.push(...textTags(opt.texts));
  const ink = inkTag(opt.ink);
  if (ink) tags.push(ink);
  const addYours = opt.addYours ? addYoursTag(opt.addYours) : null;
  if (addYours) tags.push(addYours);
  if (media) {
    const im = ["imeta", `url ${media.url}`, `m ${media.mime}`];
    if (media.sha256) im.push(`x ${media.sha256}`);
    if (media.width && media.height) im.push(`dim ${media.width}x${media.height}`);
    if (isVideoMedia(media) && media.duration && media.duration > 0) im.push(`duration ${Math.min(MAX_STORY_VIDEO_SEC, Math.round(media.duration * 10) / 10)}`);
    if (isVideoMedia(media) && media.poster && isMediaUrl(media.poster)) im.push(`image ${media.poster}`);
    if (media.key && media.nonce) im.push("encryption-algorithm aes-gcm", `decryption-key ${media.key}`, `decryption-nonce ${media.nonce}`);
    tags.push(im);
  }
  return tags;
}

/** みんなに見えるけむりを上げる */
export async function postPublicStory(text: string, media?: StoryMedia, opt?: StoryOptions): Promise<void> {
  if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const at = nowSec();
  const ev = new NDKEvent(ndk, { kind: isVideoMedia(media) ? STORY_VIDEO_KIND : STORY_KIND, content: text.trim(), tags: storyTags(media, at, opt), created_at: at });
  await signEvent(ev);
  await publishFast(ev);
  const s = parseStory(ev.rawEvent() as Parameters<typeof parseStory>[0]);
  if (s) put([s]);
}

/**
 * 親しい友達だけのけむり。中身（rumor）を作って返す（送るのは DM の送り方で、dm/store.ts の sendPrivateStory）。
 * rumor には宛先の p タグを入れない（受け取った人どうしに、ほかの友達がわからないように）
 */
export function buildPrivateStory(owner: string, text: string, media?: StoryMedia, opt?: StoryOptions & { chosen?: boolean }): NDKEvent {
  const at = nowSec();
  // 封をした Kemuri のコメントはいつも本人にだけ（noroshi-comments は付けない。読むときに author と決まる）
  const tags = storyTags(media, at, { ...opt, comments: undefined });
  if (opt?.chosen) tags.push([AUDIENCE_TAG, "chosen"]);
  const rumor = new NDKEvent(ndk, { kind: isVideoMedia(media) ? STORY_VIDEO_KIND : STORY_KIND, content: text.trim(), tags, created_at: at, pubkey: owner });
  rumor.id = rumor.getEventHash();
  return rumor;
}

/** 自分の封をしたけむりを手元に置く（届けた人 to も覚える。見せた人の一覧に使う） */
export function rememberOwnPrivateStory(owner: string, rumor: NDKEvent, to: string[] = []) {
  const s = parseStory(rumor.rawEvent() as Parameters<typeof parseStory>[0], true);
  if (!s || useStories.getState().owner !== owner) return;
  put([{ ...s, to: to.slice(0, MAX_CHOSEN) }]);
  savePrivate(owner);
}

/** 記録のけむりを、もう一度みんなに上げる（みんなに上げたものだけ。封をして届けたものを公開にしない） */
export async function repostStory(s: Story): Promise<void> {
  if (s.close || s.image?.key || s.video?.key) throw new Error(t("親しい友達・選んだ人だけの Kemuri は、みんなに上げ直せません"));
  await postPublicStory(s.text, storyMediaOf(s), {
    bg: s.bg,
    size: s.size,
    quote: s.quote && !s.from ? { id: s.quote } : undefined,
    from: s.from && s.quote ? { id: s.quote, pubkey: s.from.pubkey, text: s.from.text } : undefined,
    comments: s.comments,
    stickers: s.stickers,
    texts: s.texts,
    ink: s.ink,
    addYours: s.addYours,
  });
}

/** 上げてある Kemuri の写真・動画を、もう一度上げるときの形にする（暗号化したものは呼ぶ側で除く） */
export function storyMediaOf(s: Story): StoryMedia | undefined {
  const m = s.video ?? s.image;
  if (!m) return undefined;
  const [w, h] = (m.dim ?? "").split("x").map(Number);
  return {
    url: m.url,
    mime: m.mime,
    sha256: m.hash,
    ...(w > 0 && h > 0 ? { width: w, height: h } : {}),
    ...(s.video?.duration ? { duration: s.video.duration } : {}),
    ...(s.video?.poster ? { poster: s.video.poster } : {}),
  };
}

/** ほかの人の Kemuri を載せられるか（みんなに上げたものだけ。封をして届いたもの・投稿から作ったものは載せない） */
export function canReshare(s: Story, me: string | null | undefined): boolean {
  return !!me && s.pubkey !== me && !s.close && !s.image?.key && !s.video?.key && !s.note && !s.from;
}

/**
 * ほかの人の Kemuri を、自分の Kemuri に載せる（Instagram の「ストーリーズに追加」）。
 * 写真は同じ URL を使い、文字だけのものは文を写す（元が先に消えても、載せた Kemuri は 24 時間見える）。q タグで元を指す
 */
export async function reshareStory(s: Story, caption: string): Promise<void> {
  const me = useStories.getState().owner;
  if (!canReshare(s, me)) throw new Error(t("この Kemuri は載せられません（みんなに上げたものだけ）"));
  await postPublicStory(caption, storyMediaOf(s), { bg: s.bg, size: s.size, from: { id: s.id, pubkey: s.pubkey, text: s.image || s.video ? undefined : s.text } });
}

/** 自分のけむりを消す（みんなのものは削除のイベント、親しい友達のものは手元から） */
export async function deleteStory(s: Story): Promise<void> {
  const { owner } = useStories.getState();
  if (!s.close) {
    if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
    const del = new NDKEvent(ndk, { kind: 5, content: "", tags: [["e", s.id], ["k", String(s.kind ?? STORY_KIND)]] });
    await signEvent(del);
    await publishFast(del);
  }
  useStories.setState((st) => {
    const byId = { ...st.byId };
    delete byId[s.id];
    return { byId };
  });
  if (owner && s.close) savePrivate(owner);
  removeFromArchive(s.id);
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
    if (!owner || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
    if (closeFriends === null) throw new Error(t("一覧を読み込み中です。少し待ってからもう一度お試しください"));
    const next = on ? [...new Set([...closeFriends, pubkey])] : closeFriends.filter((p) => p !== pubkey);
    if (next.length > MAX_CLOSE_FRIENDS) throw new Error(t("親しい友達は {n} 人までです", { n: MAX_CLOSE_FRIENDS }));
    const content = await withSignerTimeout(ndk.signer.encrypt(ndk.getUser({ pubkey: owner }), JSON.stringify(next.map((p) => ["p", p])), "nip44"));
    // 書き手を決めておく（暗号化を待つあいだにアカウントを切り替えたら、署名しない）
    const ev = new NDKEvent(ndk, { kind: CLOSE_FRIENDS_KIND, content, tags: [["d", CLOSE_FRIENDS_D], ["title", "親しい友達"]], pubkey: owner }); // i18n-ignore
    await signAndPublishReplaceable(ev, (closeEvent?.created_at ?? 0) + 1);
    if (useStories.getState().owner !== owner) return;
    useStories.setState({ closeFriends: next, closeEvent: ev });
  });
  closeQueue = run;
  return run;
}
