// Kemuri のハイライト（名前つきのまとまり）のタグの読み書き。画面・保存の部品を import しない（tests/unit/storyHighlights.test.ts から読む）。
// 形は docs/custom-events.md：
// - 残す 1 つは、期限のない投稿として上げ直す（写真・文字は kind 20、動画は kind 22）。元の Kemuri の id を ["noroshi-highlight", <id>] で持つ。
//   Kemuri の印（t "noroshi-story"）と期限（expiration）は付けない。写真・動画は元の imeta を写し、置いた文字・ステッカー・手描き・地も写す
//   （メンションのステッカーの p タグは写さない：上げ直すたびに相手へ知らせが行かないように）
// - まとまりは NIP-51 の set（kind 30006）。d は "noroshi-highlight-<乱数>"、["title", 名前]、["image", 表紙の URL]、e タグに上の投稿の id を新しいものから。
//   前の版の 1 つだけの形（d "noroshi-highlights"）も読み、「ハイライト」という名前のまとまりとして扱う（はじめて書くときに新しい形へ移す）
// - まとまりの見た目と並び：["noroshi-color", <色の id>]（src/theme/highlightLook.ts。知らない id は読み飛ばし、d から決めた色）、
//   ["noroshi-emoji", <絵文字>]（写真のない表紙に大きく出す）、["noroshi-pos", <整数>]（大きいものが先。なければ 0）

import { HIGHLIGHT_COLOR_IDS } from "../theme/highlightLook";
import { CUSTOM_D, CUSTOM_TAGS } from "./customEvents";
import { addYoursTag, inkTag, stickerTags, textTags, type StoryAddYours, type StorySticker, type StoryText } from "./storyStickers";

export const HIGHLIGHT_SET_KIND = 30006;
/** 前の版の 1 つだけのまとまり */
export const LEGACY_HIGHLIGHT_D = CUSTOM_D.storyHighlights;
/** まとまりの d の頭（うしろに乱数） */
export const HIGHLIGHT_D_PREFIX = CUSTOM_D.storyHighlightPrefix;
export const HIGHLIGHT_TAG = CUSTOM_TAGS.storyHighlight;
/** 1 つのまとまりに入れておける数 */
export const MAX_HIGHLIGHTS = 30;
/** まとまりの数 */
export const MAX_HIGHLIGHT_SETS = 20;
/** まとまりの名前の長さ（Instagram と同じく短く） */
export const MAX_HIGHLIGHT_TITLE = 30;
export const HIGHLIGHT_COLOR_TAG = CUSTOM_TAGS.highlightColor;
export const HIGHLIGHT_EMOJI_TAG = CUSTOM_TAGS.highlightEmoji;
export const HIGHLIGHT_POS_TAG = CUSTOM_TAGS.highlightPos;
/** 表紙の絵文字の長さ（コードポイント。肌の色・ZWJ でつないだ絵文字が入る長さ） */
export const MAX_HIGHLIGHT_EMOJI = 8;
/** 「NEW」の印を出す長さ（書き換えてから） */
export const HIGHLIGHT_NEW_SEC = 3 * 86_400;

const HEX = /^[0-9a-f]{64}$/;
const D_TAIL = /^[0-9a-z]{6,32}$/;

/** ハイライトのまとまりの d か（新しい形・前の版の形） */
export function isHighlightD(d: string | undefined): boolean {
  if (!d) return false;
  if (d === LEGACY_HIGHLIGHT_D) return true;
  return d.startsWith(HIGHLIGHT_D_PREFIX) && D_TAIL.test(d.slice(HIGHLIGHT_D_PREFIX.length));
}

/** 新しいまとまりの d（乱数は秘密でないので Math.random でよい） */
export function newHighlightD(random: () => number = Math.random): string {
  let tail = "";
  while (tail.length < 12) tail += Math.floor(random() * 36).toString(36);
  return HIGHLIGHT_D_PREFIX + tail.slice(0, 12);
}

/** まとまりの名前を整える（前後の空白・改行を取り、長さで切る）。空なら null */
export function cleanHighlightTitle(s: string | undefined): string | null {
  const v = [...(s ?? "").replace(/[\r\n\t]+/g, " ").trim()].slice(0, MAX_HIGHLIGHT_TITLE).join("");
  return v ? v : null;
}

/** 色の id（知らないものは null） */
export function cleanHighlightColor(s: string | undefined | null): string | null {
  return s && HIGHLIGHT_COLOR_IDS.includes(s) ? s : null;
}

/** 色が決まっていないまとまりの色：d から決める（だれが見ても同じ） */
export function fallbackHighlightColor(d: string): string {
  let h = 0;
  for (let i = 0; i < d.length; i++) h = (h * 31 + d.charCodeAt(i)) >>> 0;
  return HIGHLIGHT_COLOR_IDS[h % HIGHLIGHT_COLOR_IDS.length];
}

/** 表紙の絵文字を整える：空白・改行・制御文字・英数字を含むもの、長すぎるものは null */
export function cleanHighlightEmoji(s: string | undefined | null): string | null {
  const v = (s ?? "").trim();
  if (!v || /[\s\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(v) || /[0-9A-Za-z]/.test(v)) return null;
  return [...v].length <= MAX_HIGHLIGHT_EMOJI ? v : null;
}

/** 並び順を読む（整数の文字列だけ。範囲の外・形の違うものは null） */
export function readHighlightPos(s: string | undefined | null): number | null {
  if (!s || !/^-?[0-9]{1,9}$/.test(s)) return null;
  return Number(s);
}

/** プロフィールに並べる順：並び順（大きいものが先、なければ 0）→ 新しく書き換えたものが先 */
export function sortHighlightSets<T extends { pos?: number; createdAt: number }>(sets: readonly T[]): T[] {
  return [...sets].sort((a, b) => (b.pos ?? 0) - (a.pos ?? 0) || b.createdAt - a.createdAt);
}

/** 「先頭に移す」ときの並び順（いまのいちばん大きい値の次） */
export function frontHighlightPos(sets: readonly { pos?: number }[]): number {
  return Math.max(0, ...sets.map((s) => s.pos ?? 0)) + 1;
}

/** 「NEW」の印を出すか：3 日以内に書き換えられ、この端末でそのあと開いていない */
export function isHighlightNew(createdAt: number, seenAt: number | undefined, nowSec: number): boolean {
  if (!createdAt || nowSec - createdAt > HIGHLIGHT_NEW_SEC || createdAt > nowSec + 600) return false;
  return !seenAt || seenAt < createdAt;
}

const httpsUrl = (u: string | undefined): string | undefined => (u && u.length <= 2000 && u.startsWith("https://") && !/\s/.test(u) ? u : undefined);

export type HighlightSet = {
  d: string;
  /** 名前。前の版の形で名前がないものは null（画面で「ハイライト」と出す） */
  title: string | null;
  /** 表紙（https だけ）。ないときは 1 つ目の写真・動画の表紙を使う */
  image?: string;
  ids: string[];
  /** 色の id（知らないもの・ないときは undefined。描くときは fallbackHighlightColor） */
  color?: string;
  /** 表紙の絵文字 */
  emoji?: string;
  /** 並び順（大きいものが先） */
  pos?: number;
  /** 前の版の 1 つだけの形 */
  legacy: boolean;
  createdAt: number;
};

/** まとまり（kind 30006）を読む。ハイライトの d でないものは null */
export function readHighlightSet(e: { tags: readonly string[][]; created_at?: number }): HighlightSet | null {
  const d = e.tags.find((t) => t[0] === "d")?.[1];
  if (!isHighlightD(d) || !d) return null;
  const legacy = d === LEGACY_HIGHLIGHT_D;
  // 前の版は題に「Kemuri のハイライト」と入れていた。名前として出さず、画面の「ハイライト」にする
  const title = legacy ? null : cleanHighlightTitle(e.tags.find((t) => t[0] === "title")?.[1]);
  const image = httpsUrl(e.tags.find((t) => t[0] === "image")?.[1]);
  const color = cleanHighlightColor(e.tags.find((t) => t[0] === HIGHLIGHT_COLOR_TAG)?.[1]);
  const emoji = cleanHighlightEmoji(e.tags.find((t) => t[0] === HIGHLIGHT_EMOJI_TAG)?.[1]);
  const pos = readHighlightPos(e.tags.find((t) => t[0] === HIGHLIGHT_POS_TAG)?.[1]);
  return {
    d,
    title,
    ...(image ? { image } : {}),
    ...(color ? { color } : {}),
    ...(emoji ? { emoji } : {}),
    ...(pos !== null ? { pos } : {}),
    ids: highlightIds(e.tags),
    legacy,
    createdAt: e.created_at ?? 0,
  };
}

/** まとまりの中の投稿の id（並びのまま・重なりなし・上限まで） */
export function highlightIds(tags: readonly string[][]): string[] {
  const out: string[] = [];
  for (const t of tags) {
    if (t[0] !== "e" || !t[1] || !HEX.test(t[1]) || out.includes(t[1])) continue;
    out.push(t[1]);
    if (out.length >= MAX_HIGHLIGHTS) break;
  }
  return out;
}

/**
 * まとまりのタグを組み立てる。base のほかのタグ（知らないもの）は残す。
 * title が null なら base の題を残す、image が null なら表紙を外す、undefined なら base のまま。
 * color・emoji・pos も、null なら外す・undefined なら base のまま（形の違う値は書かない）
 */
export function highlightSetTags(
  base: readonly string[][] | undefined,
  next: { d: string; title?: string | null; image?: string | null; color?: string | null; emoji?: string | null; pos?: number | null; ids: readonly string[] },
): string[][] {
  const prev = base ?? [];
  const own = ["d", "e", "title", "image", HIGHLIGHT_COLOR_TAG, HIGHLIGHT_EMOJI_TAG, HIGHLIGHT_POS_TAG];
  const others = prev.filter((t) => !own.includes(t[0]));
  const old = (name: string) => prev.find((t) => t[0] === name)?.[1];
  const color = next.color === undefined ? cleanHighlightColor(old(HIGHLIGHT_COLOR_TAG)) : cleanHighlightColor(next.color);
  const emoji = next.emoji === undefined ? cleanHighlightEmoji(old(HIGHLIGHT_EMOJI_TAG)) : cleanHighlightEmoji(next.emoji);
  const pos = next.pos === undefined ? readHighlightPos(old(HIGHLIGHT_POS_TAG)) : next.pos === null || !Number.isInteger(next.pos) || Math.abs(next.pos) > 999_999_999 ? null : next.pos;
  const title = next.title === undefined || next.title === null ? cleanHighlightTitle(prev.find((t) => t[0] === "title")?.[1]) : cleanHighlightTitle(next.title);
  const image = next.image === undefined ? httpsUrl(prev.find((t) => t[0] === "image")?.[1]) : next.image === null ? undefined : httpsUrl(next.image);
  const ids: string[] = [];
  for (const id of next.ids) if (HEX.test(id) && !ids.includes(id) && ids.length < MAX_HIGHLIGHTS) ids.push(id);
  const head: string[][] = [["d", next.d]];
  if (title) head.push(["title", title]);
  if (image) head.push(["image", image]);
  if (color) head.push([HIGHLIGHT_COLOR_TAG, color]);
  if (emoji) head.push([HIGHLIGHT_EMOJI_TAG, emoji]);
  if (pos !== null) head.push([HIGHLIGHT_POS_TAG, String(pos)]);
  return [...head, ...others, ...ids.map((x) => ["e", x])];
}

/** id の並びの先頭に足す（同じものは前から外す） */
export function withHighlightId(ids: readonly string[], id: string): string[] {
  return [id, ...ids.filter((x) => x !== id)].slice(0, MAX_HIGHLIGHTS);
}

/** 上げ直すもとの Kemuri（stories.ts の Story と同じ形の、要るところだけ） */
export type HighlightSource = {
  id: string;
  kind?: 20 | 22;
  text: string;
  image?: { url: string; mime: string; dim?: string; key?: string; hash?: string };
  video?: { url: string; mime: string; dim?: string; duration?: number; poster?: string; key?: string; hash?: string };
  close?: boolean;
  audience?: string;
  note?: string;
  bg?: string;
  size?: string;
  quote?: string;
  from?: { pubkey: string; text?: string };
  stickers?: StorySticker[];
  texts?: StoryText[];
  ink?: string;
  addYours?: StoryAddYours;
};

/** ハイライトにできる Kemuri か：みんなに上げたもの（写真・動画・文字）。選んだ人だけ・親しい友達だけ・暗号化したもの・投稿から作ったものは出さない */
export function canHighlightStory(s: HighlightSource): boolean {
  if (!HEX.test(s.id) || s.close || s.audience || s.note) return false;
  if (s.image && (s.image.key || !s.image.url.startsWith("https://"))) return false;
  if (s.video && (s.video.key || !s.video.url.startsWith("https://"))) return false;
  return !!(s.image || s.video || s.text.trim() || s.texts?.length || s.stickers?.length || s.ink || s.quote || s.from?.text);
}

/** 上げ直す投稿の kind（動画は 22、ほかは 20） */
export const highlightItemKind = (s: HighlightSource): 20 | 22 => (s.video ? 22 : 20);

/** 上げ直す投稿のタグ */
export function highlightItemTags(s: HighlightSource): string[][] {
  const tags: string[][] = [];
  const media = s.video ?? s.image;
  if (media) {
    const im = ["imeta", `url ${media.url}`, `m ${media.mime}`];
    if (media.hash) im.push(`x ${media.hash}`);
    if (media.dim) im.push(`dim ${media.dim}`);
    if (s.video?.duration) im.push(`duration ${s.video.duration}`);
    if (s.video?.poster) im.push(`image ${s.video.poster}`);
    tags.push(im);
  }
  tags.push([HIGHLIGHT_TAG, s.id]);
  if (media) {
    tags.push(["m", media.mime]);
    if (media.hash) tags.push(["x", media.hash]);
  }
  if (!media && s.bg) tags.push([CUSTOM_TAGS.storyBg, s.bg]);
  if (!media && s.size) tags.push([CUSTOM_TAGS.storySize, s.size]);
  if (s.from && s.quote && HEX.test(s.quote) && HEX.test(s.from.pubkey)) {
    tags.push(["q", s.quote, "", s.from.pubkey], [CUSTOM_TAGS.storyFrom, s.from.pubkey]);
    if (s.from.text?.trim()) tags.push([CUSTOM_TAGS.storyFromText, s.from.text.slice(0, 500)]);
  } else if (s.quote && HEX.test(s.quote)) tags.push(["q", s.quote]);
  if (s.stickers?.length) tags.push(...stickerTags(s.stickers).filter((t) => t[0] !== "p"));
  if (s.texts?.length) tags.push(...textTags(s.texts));
  const ink = inkTag(s.ink);
  if (ink) tags.push(ink);
  const add = s.addYours ? addYoursTag(s.addYours) : null;
  if (add) tags.push(add);
  tags.push(["alt", "Kemuri のハイライト（Noroshi）"]); // i18n-ignore（ほかのアプリ向けの説明）
  return tags;
}

/** 投稿がハイライトとして上げ直したものか（元の Kemuri の id。違えば null） */
export function highlightOrigin(tags: readonly string[][]): string | null {
  const v = tags.find((t) => t[0] === HIGHLIGHT_TAG)?.[1];
  return v && HEX.test(v) ? v : null;
}

/**
 * 上げ直した投稿のタグを、Kemuri として読める形にする（parseStory に渡すため）。
 * ハイライトの印がないもの・Kemuri の印がもともと付いているもの（ふつうの Kemuri）は null
 */
export function highlightAsStoryTags(tags: readonly string[][]): string[][] | null {
  if (!highlightOrigin(tags)) return null;
  if (tags.some((t) => t[0] === "t" && t[1] === CUSTOM_TAGS.story)) return null;
  return [["t", CUSTOM_TAGS.story], ...tags.filter((t) => t[0] !== "expiration")];
}
