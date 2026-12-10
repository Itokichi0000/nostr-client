// Kemuri（ストーリー）の重ねるもの：ステッカー・文字・手描きの線・「あなたも」・コメントの見せ方の、タグの読み書きと、ステッカーの答えの集計。
// 形は docs/notes/kemuri2-spec.md・docs/custom-events.md の「Kemuri（ストーリー）」。
// 部品を持たない（画面・NDK・@/ を import しない）。tests/unit/storyStickers.test.ts がそのまま読む。
//
// 決まり：
// - 他人が書いたタグは、ここでだけ読む。形・長さ・数を確かめ、知らない種類・知らない値は捨てる
// - 座標（x・y）・大きさ・回転は、範囲の外なら範囲に寄せる（丸めのずれで捨てない）。数でないものは捨てる
// - 同じ id のステッカー・文字は、はじめのものだけ使う

import { decodeDoodle } from "../lib/doodleCodec";
import { CUSTOM_TAGS } from "./customEvents";

export const STICKER_TAG = CUSTOM_TAGS.storySticker;
export const TEXT_TAG = CUSTOM_TAGS.storyText;
export const INK_TAG = CUSTOM_TAGS.storyInk;
export const COMMENTS_TAG = CUSTOM_TAGS.storyComments;
export const ADDYOURS_TAG = CUSTOM_TAGS.storyAddYours;
export const ANSWER_TAG = CUSTOM_TAGS.storyAnswer;

/** Kemuri の画面（縦 16:9）の座標の大きさ。左上が 0、右下が 1000 */
export const STORY_COORD = 1000;
export const MAX_STICKERS = 10;
export const MAX_TEXTS = 10;
export const MAX_TEXT_CHARS = 200;
/** 手描きの線のデータ（lib/doodleCodec.ts で縮めたもの）の上限 */
export const MAX_INK_CHARS = 30_000;
export const SCALE_MIN = 50;
export const SCALE_MAX = 300;
export const DEFAULT_SCALE = 100;

/** ステッカーの中の文字の上限 */
export const STICKER_LIMITS = { question: 100, option: 40, emoji: 16, title: 40, label: 40, prompt: 80, url: 500 } as const;

const ID = /^[A-Za-z0-9]{8}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
/** 乱数で作るステッカー・文字の id の文字 */
const ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

// ─── 型 ─────────────────────────────────────────────

export type StoryCommentsMode = "everyone" | "author";
export const STORY_FONT_IDS = ["rounded", "serif", "mono", "hand"] as const;
export type StoryFontId = (typeof STORY_FONT_IDS)[number];
export const STORY_ALIGNS = ["left", "center", "right"] as const;
export type StoryAlign = (typeof STORY_ALIGNS)[number];
export const STORY_TEXT_BGS = ["none", "solid", "soft"] as const;
export type StoryTextBg = (typeof STORY_TEXT_BGS)[number];

/** 置いたもの共通：id・中心の位置（0〜1000）・大きさ（%、50〜300） */
type Placed = { id: string; x: number; y: number; scale: number };

export type StickerType = "poll" | "question" | "quiz" | "slider" | "countdown" | "mention" | "link" | "addyours";
export const STICKER_TYPES: readonly StickerType[] = ["poll", "question", "quiz", "slider", "countdown", "mention", "link", "addyours"];

export type StorySticker = Placed &
  (
    | { type: "poll"; question: string; options: string[] }
    | { type: "question"; prompt: string }
    | { type: "quiz"; question: string; correct: number; options: string[] }
    | { type: "slider"; emoji: string; prompt: string }
    | { type: "countdown"; title: string; endsAt: number }
    | { type: "mention"; pubkey: string }
    | { type: "link"; url: string; label: string }
    | { type: "addyours"; prompt: string }
  );

export type StoryText = Placed & {
  text: string;
  color: string;
  font: StoryFontId;
  align: StoryAlign;
  /** 回転（度、-180〜180） */
  rotate: number;
  bg: StoryTextBg;
};

/** 「あなたも」のお題をつないで上げた Kemuri：元の Kemuri の id とお題 */
export type StoryAddYours = { from: string; prompt: string };

// ─── 小さな道具 ────────────────────────────────────────

const clampNum = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 数として読む（数でない・空なら null）。範囲の外は寄せる */
function num(v: string | undefined, lo: number, hi: number): number | null {
  if (v === undefined || v.trim() === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(clampNum(n, lo, hi));
}

/** 文字を読む：前後の空白を取り、改行を 1 つの空白にし、上限で切る。空なら null */
function str(v: string | undefined, max: number, keepLines = false): string | null {
  if (typeof v !== "string") return null;
  // 他人が書いた長い値は、読む前に切る（上限は文字の数なので、サロゲート・空白の分を見込んで多めに）
  if (v.length > max * 4 + 64) v = v.slice(0, max * 4 + 64);
  const s = (keepLines ? v.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n") : v.replace(/\s+/g, " ")).trim();
  if (!s) return null;
  return [...s].slice(0, max).join("");
}

// 長さを先に見て、1 本の量指定子で読む（前は 2 つの量指定子が同じ文字を取り合い、長い URL のあとに空白があると数秒止まった）
const isHttps = (url: string) => url.length <= STICKER_LIMITS.url && /^https:\/\/[^\s/?#]\S*$/i.test(url);

/** ステッカー・文字の id を作る（8 文字の英数。rand は 0 以上 1 未満を返す関数。テストのため渡せる） */
export function newPlacedId(rand: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 8; i++) out += ID_CHARS[Math.floor(rand() * ID_CHARS.length) % ID_CHARS.length];
  return out;
}

function readPlaced(t: string[]): Placed | null {
  const id = t[1];
  if (!id || !ID.test(id)) return null;
  const x = num(t[3], 0, STORY_COORD);
  const y = num(t[4], 0, STORY_COORD);
  const scale = num(t[5], SCALE_MIN, SCALE_MAX);
  if (x === null || y === null || scale === null) return null;
  return { id, x, y, scale };
}

// ─── ステッカー ───────────────────────────────────────

/** 選択肢（2〜4 つ）。足りない・空のものがあれば null */
function readOptions(vals: string[]): string[] | null {
  const opts = vals.slice(0, 4).map((v) => str(v, STICKER_LIMITS.option));
  if (opts.length < 2 || opts.some((o) => o === null)) return null;
  return opts as string[];
}

/** 1 つのステッカーのタグを読む（形が合わなければ null） */
export function readStickerTag(t: string[]): StorySticker | null {
  if (t[0] !== STICKER_TAG) return null;
  const type = t[2] as StickerType;
  if (!STICKER_TYPES.includes(type)) return null;
  const placed = readPlaced(t);
  if (!placed) return null;
  const v = t.slice(6);
  switch (type) {
    case "poll": {
      const question = str(v[0], STICKER_LIMITS.question);
      const options = readOptions(v.slice(1));
      return question && options ? { ...placed, type, question, options } : null;
    }
    case "question": {
      const prompt = str(v[0], STICKER_LIMITS.question);
      return prompt ? { ...placed, type, prompt } : null;
    }
    case "quiz": {
      const question = str(v[0], STICKER_LIMITS.question);
      const options = readOptions(v.slice(2));
      const correct = v[1] !== undefined && /^[0-3]$/.test(v[1]) ? Number(v[1]) : -1;
      return question && options && correct >= 0 && correct < options.length ? { ...placed, type, question, correct, options } : null;
    }
    case "slider": {
      const emoji = str(v[0], STICKER_LIMITS.emoji);
      const prompt = str(v[1], STICKER_LIMITS.question) ?? "";
      return emoji ? { ...placed, type, emoji, prompt } : null;
    }
    case "countdown": {
      const title = str(v[0], STICKER_LIMITS.title);
      const endsAt = v[1] !== undefined && /^\d{1,11}$/.test(v[1]) ? Number(v[1]) : 0;
      return title && endsAt > 0 ? { ...placed, type, title, endsAt } : null;
    }
    case "mention": {
      const pubkey = v[0];
      return pubkey && HEX64.test(pubkey) ? { ...placed, type, pubkey } : null;
    }
    case "link": {
      const url = v[0]?.trim();
      if (!url || !isHttps(url)) return null;
      const label = str(v[1], STICKER_LIMITS.label) ?? "";
      return { ...placed, type, url, label };
    }
    case "addyours": {
      const prompt = str(v[0], STICKER_LIMITS.prompt);
      return prompt ? { ...placed, type, prompt } : null;
    }
  }
}

/** Kemuri のタグから、ステッカーを全部読む（10 個まで・同じ id ははじめのものだけ） */
export function readStickers(tags: string[][]): StorySticker[] {
  const out: StorySticker[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    if (out.length >= MAX_STICKERS) break;
    const s = readStickerTag(t);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

/** ステッカーをタグにする。書けない形なら null（読むときと同じ確かめを通す） */
export function stickerTag(s: StorySticker): string[] | null {
  const head = [STICKER_TAG, s.id, s.type, String(Math.round(s.x)), String(Math.round(s.y)), String(Math.round(s.scale))];
  let tag: string[];
  switch (s.type) {
    case "poll":
      tag = [...head, s.question, ...s.options.slice(0, 4)];
      break;
    case "question":
      tag = [...head, s.prompt];
      break;
    case "quiz":
      tag = [...head, s.question, String(s.correct), ...s.options.slice(0, 4)];
      break;
    case "slider":
      tag = [...head, s.emoji, s.prompt];
      break;
    case "countdown":
      tag = [...head, s.title, String(Math.floor(s.endsAt))];
      break;
    case "mention":
      tag = [...head, s.pubkey];
      break;
    case "link":
      tag = [...head, s.url, s.label];
      break;
    case "addyours":
      tag = [...head, s.prompt];
      break;
  }
  return readStickerTag(tag) ? tag : null;
}

/** ステッカーを並べてタグにする（書けないものは落とす・10 個まで）。メンションの人には p タグも付ける */
export function stickerTags(stickers: readonly StorySticker[]): string[][] {
  const out: string[][] = [];
  const mentioned = new Set<string>();
  const seen = new Set<string>();
  for (const s of stickers) {
    if (out.length >= MAX_STICKERS) break;
    if (seen.has(s.id)) continue;
    const tag = stickerTag(s);
    if (!tag) continue;
    seen.add(s.id);
    out.push(tag);
    if (s.type === "mention") mentioned.add(s.pubkey);
  }
  for (const pk of mentioned) out.push(["p", pk]);
  return out;
}

// ─── 文字 ──────────────────────────────────────────

export function readTextTag(t: string[]): StoryText | null {
  if (t[0] !== TEXT_TAG) return null;
  const id = t[1];
  if (!id || !ID.test(id)) return null;
  const text = str(t[2], MAX_TEXT_CHARS, true);
  const x = num(t[3], 0, STORY_COORD);
  const y = num(t[4], 0, STORY_COORD);
  const scale = num(t[5], SCALE_MIN, SCALE_MAX);
  if (!text || x === null || y === null || scale === null) return null;
  const color = t[6] && COLOR.test(t[6]) ? t[6].toLowerCase() : "#ffffff";
  const font = STORY_FONT_IDS.includes(t[7] as StoryFontId) ? (t[7] as StoryFontId) : "rounded";
  const align = STORY_ALIGNS.includes(t[8] as StoryAlign) ? (t[8] as StoryAlign) : "center";
  const rotate = num(t[9], -180, 180) ?? 0;
  const bg = STORY_TEXT_BGS.includes(t[10] as StoryTextBg) ? (t[10] as StoryTextBg) : "none";
  return { id, text, x, y, scale, color, font, align, rotate, bg };
}

export function readTexts(tags: string[][]): StoryText[] {
  const out: StoryText[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    if (out.length >= MAX_TEXTS) break;
    const s = readTextTag(t);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

export function textTag(s: StoryText): string[] | null {
  const tag = [
    TEXT_TAG,
    s.id,
    s.text,
    String(Math.round(s.x)),
    String(Math.round(s.y)),
    String(Math.round(s.scale)),
    s.color,
    s.font,
    s.align,
    String(Math.round(s.rotate)),
    s.bg,
  ];
  const back = readTextTag(tag);
  // 長すぎる文は読むときに切られるので、書くときも同じ形で書く
  return back ? [TEXT_TAG, back.id, back.text, ...tag.slice(3)] : null;
}

export function textTags(texts: readonly StoryText[]): string[][] {
  const out: string[][] = [];
  const seen = new Set<string>();
  for (const s of texts) {
    if (out.length >= MAX_TEXTS) break;
    if (seen.has(s.id)) continue;
    const tag = textTag(s);
    if (!tag) continue;
    seen.add(s.id);
    out.push(tag);
  }
  return out;
}

// ─── 手描きの線・コメントの見せ方・「あなたも」 ─────────────────────

/**
 * 手描きの線のデータ（lib/doodleCodec.ts の encodeDoodle で縮めた文字列）。1 つだけ・30KB まで。
 * 開いて形を確かめ（decodeDoodle）、読めたものだけ文字列のまま返す（描くところでもう一度 decodeDoodle で開く）
 */
export function readInk(tags: string[][]): string | null {
  const v = tags.find((x) => x[0] === INK_TAG)?.[1];
  if (!v || v.length > MAX_INK_CHARS) return null;
  return decodeDoodle(v, MAX_INK_CHARS) ? v : null;
}

export function inkTag(encoded: string | null | undefined): string[] | null {
  if (!encoded || encoded.length > MAX_INK_CHARS || !decodeDoodle(encoded, MAX_INK_CHARS)) return null;
  return [INK_TAG, encoded];
}

/** コメントをみんなに見せるか。封をした Kemuri はいつも本人にだけ。ないとき・知らない値は everyone */
export function readCommentsMode(tags: string[][], close = false): StoryCommentsMode {
  if (close) return "author";
  return tags.find((t) => t[0] === COMMENTS_TAG)?.[1] === "author" ? "author" : "everyone";
}

export const commentsTag = (mode: StoryCommentsMode): string[] => [COMMENTS_TAG, mode];

export function readAddYours(tags: string[][]): StoryAddYours | null {
  const t = tags.find((x) => x[0] === ADDYOURS_TAG);
  if (!t || !t[1] || !HEX64.test(t[1])) return null;
  const prompt = str(t[2], STICKER_LIMITS.prompt);
  return prompt ? { from: t[1], prompt } : null;
}

export function addYoursTag(a: StoryAddYours): string[] | null {
  return readAddYours([[ADDYOURS_TAG, a.from, a.prompt]]) ? [ADDYOURS_TAG, a.from, [...a.prompt.trim()].slice(0, STICKER_LIMITS.prompt).join("")] : null;
}

// ─── ステッカーの答え ───────────────────────────────────

/** 1 つの答え（コメント kind 1111 の noroshi-answer。question は本文が答え） */
export type StickerAnswer = { pubkey: string; createdAt: number; id: string; sticker: string; value: string; text: string };

/** 答えのタグを読む（ステッカーの id と値）。ないとき null */
export function readAnswerTag(tags: string[][]): { sticker: string; value: string } | null {
  const t = tags.find((x) => x[0] === ANSWER_TAG);
  if (!t || !t[1] || !ID.test(t[1])) return null;
  const value = typeof t[2] === "string" ? t[2].slice(0, 8) : "";
  return { sticker: t[1], value };
}

/** 答えのタグを作る（値が合わなければ null）。question は値を空にして、答えは本文に入れる */
export function answerTag(sticker: StorySticker, value: number | string): string[] | null {
  switch (sticker.type) {
    case "poll":
    case "quiz": {
      const n = Number(value);
      return Number.isInteger(n) && n >= 0 && n < sticker.options.length ? [ANSWER_TAG, sticker.id, String(n)] : null;
    }
    case "slider": {
      const n = Number(value);
      return Number.isFinite(n) ? [ANSWER_TAG, sticker.id, String(Math.round(clampNum(n, 0, 100)))] : null;
    }
    case "question":
      return [ANSWER_TAG, sticker.id, ""];
    default:
      return null;
  }
}

/** ほかのアプリで見る人のための、答えの本文（question はその答えの文） */
export function answerContent(sticker: StorySticker, value: number | string): string {
  switch (sticker.type) {
    case "poll":
      return `📊 ${sticker.options[Number(value)] ?? ""}`.trim();
    case "quiz":
      return `🎯 ${sticker.options[Number(value)] ?? ""}`.trim();
    case "slider":
      return `${sticker.emoji} ${Math.round(clampNum(Number(value) || 0, 0, 100))}`;
    case "question":
      return String(value).trim().slice(0, 500);
    default:
      return "";
  }
}

export type StickerResult =
  | { type: "poll"; counts: number[]; total: number; mine: number | null }
  | { type: "quiz"; counts: number[]; total: number; correct: number; right: number; mine: number | null }
  | { type: "slider"; average: number | null; total: number; mine: number | null }
  | { type: "question"; answers: { pubkey: string; text: string; createdAt: number; id: string }[]; total: number; mine: string | null }
  | { type: "none" };

/**
 * ステッカーの答えを数える。1 人につき、いちばん新しい答えだけ（同じ時刻なら id の大きいほう）。
 * そのステッカーへの答えで、値の合うものだけを数える。me：自分の公開鍵（自分の答えを mine に）
 */
export function tallySticker(sticker: StorySticker, answers: readonly StickerAnswer[], me?: string | null): StickerResult {
  const latest = new Map<string, StickerAnswer>();
  for (const a of answers) {
    if (a.sticker !== sticker.id || !HEX64.test(a.pubkey)) continue;
    if (!validAnswer(sticker, a)) continue;
    const prev = latest.get(a.pubkey);
    if (!prev || a.createdAt > prev.createdAt || (a.createdAt === prev.createdAt && a.id > prev.id)) latest.set(a.pubkey, a);
  }
  const list = [...latest.values()];
  const mineA = me ? latest.get(me) : undefined;
  switch (sticker.type) {
    case "poll":
    case "quiz": {
      const counts = sticker.options.map(() => 0);
      for (const a of list) counts[Number(a.value)] += 1;
      const mine = mineA ? Number(mineA.value) : null;
      if (sticker.type === "poll") return { type: "poll", counts, total: list.length, mine };
      return { type: "quiz", counts, total: list.length, correct: sticker.correct, right: counts[sticker.correct] ?? 0, mine };
    }
    case "slider": {
      const total = list.length;
      const sum = list.reduce((acc, a) => acc + Number(a.value), 0);
      return { type: "slider", average: total > 0 ? Math.round(sum / total) : null, total, mine: mineA ? Number(mineA.value) : null };
    }
    case "question": {
      const answersOut = list.map((a) => ({ pubkey: a.pubkey, text: a.text, createdAt: a.createdAt, id: a.id })).sort((a, b) => b.createdAt - a.createdAt);
      return { type: "question", answers: answersOut, total: answersOut.length, mine: mineA ? mineA.text : null };
    }
    default:
      return { type: "none" };
  }
}

function validAnswer(sticker: StorySticker, a: StickerAnswer): boolean {
  switch (sticker.type) {
    case "poll":
    case "quiz":
      return /^[0-3]$/.test(a.value) && Number(a.value) < sticker.options.length;
    case "slider":
      return /^\d{1,3}$/.test(a.value) && Number(a.value) <= 100;
    case "question":
      return a.text.trim().length > 0;
    default:
      return false;
  }
}

/** 割合（%、合計 0 なら 0）。足して 100 にならないことがある（四捨五入） */
export const percentOf = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

/** カウントダウンの残り（秒）。終わっていたら 0 */
export const countdownLeft = (endsAt: number, now: number) => Math.max(0, Math.floor(endsAt - now));
