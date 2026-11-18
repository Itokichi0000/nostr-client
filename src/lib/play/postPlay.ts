// 投稿の遊び（スクラッチ・手紙・効果音・21 文字チャレンジ）の独自のタグの読み書き。サイコロ・おみくじは fortune.ts。
// 形は docs/custom-events.md。画面の部品を持たない（tests/unit/postPlay.test.ts）。
//
// 決まり：
// - 印はタグだけ。本文は、ほかのクライアントでもそのまま読める文のまま
// - 他人が書いたタグは、形を確かめてから使う（知らない値は捨てる）
import { CUSTOM_TAGS } from "../../nostr/customEvents";

type Tags = readonly (readonly string[])[];

const HEX64 = /^[0-9a-f]{64}$/;
const marked = (tags: Tags, name: string) => tags.some((t) => t[0] === name && t[1] === "1");

// ── スクラッチ投稿

/**
 * スクラッチの閲覧注意の理由（NIP-36 の content-warning に書く。ほかのクライアントでは、この理由で隠れる）。
 * 日本語の画面から送るときは「スクラッチ」、英語の画面からは "Scratch card"
 */
export const SCRATCH_REASONS = ["スクラッチ", "Scratch card"] as const; // i18n-ignore

/** スクラッチ投稿に付けるタグ */
export function scratchTags(english = false): string[][] {
  return [
    ["content-warning", SCRATCH_REASONS[english ? 1 : 0]],
    [CUSTOM_TAGS.scratch, "1"],
  ];
}

export const isScratch = (tags: Tags): boolean => marked(tags, CUSTOM_TAGS.scratch);

/**
 * スクラッチのために付けた閲覧注意だけを外したタグ（Noroshi では、銀の面が閲覧注意の代わりになる）。
 * 本人が別に付けた閲覧注意（理由がスクラッチでないもの）は残す（めくったあとに、いつもの閲覧注意が出る）
 */
export function withoutScratchWarning<T extends readonly string[]>(tags: readonly T[]): T[] {
  return tags.filter((t) => !(t[0] === "content-warning" && (SCRATCH_REASONS as readonly string[]).includes(t[1] ?? "")));
}

// ── 手紙モード

export const letterTag = (): string[] => [CUSTOM_TAGS.letter, "1"];

export const isLetter = (tags: Tags): boolean => marked(tags, CUSTOM_TAGS.letter);

/** 宛先を読む数の上限 */
export const MAX_LETTER_TO = 20;

/** 手紙の宛先（p タグの人。書いた本人は除く・重ねない・公開鍵の形でないものは捨てる） */
export function letterRecipients(tags: Tags, author?: string): string[] {
  const out: string[] = [];
  for (const t of tags) {
    if (t[0] !== "p" || typeof t[1] !== "string" || !HEX64.test(t[1]) || t[1] === author || out.includes(t[1])) continue;
    out.push(t[1]);
    if (out.length >= MAX_LETTER_TO) break;
  }
  return out;
}

/** 本文（送る直前の形）に、人への参照（nostr:npub1…・nprofile1…）があるか */
export function hasPersonRef(text: string): boolean {
  return /(?:npub|nprofile)1[02-9ac-hj-np-z]{20,1000}/.test(text);
}

/** 打っている途中の文に、宛先らしいもの（@ から始まる言葉か、npub）があるか */
export function looksAddressed(text: string): boolean {
  return /(?:^|\s)@[^\s@]/.test(text) || hasPersonRef(text);
}

// ── 効果音付き投稿

/** 投稿に付けられる音（lib/feedback.ts の音のうち、演出用の 4 つ。通知・Zap・送信の音は、本物と紛らわしいので付けられない） */
export const POST_SOUNDS = ["coin", "puff", "crackle", "pop"] as const;
export type PostSound = (typeof POST_SOUNDS)[number];

export const isPostSound = (v: unknown): v is PostSound => typeof v === "string" && (POST_SOUNDS as readonly string[]).includes(v);

export const soundTag = (sound: PostSound): string[] => [CUSTOM_TAGS.sound, sound];

/** 投稿に付いている音（知らない名前は捨てる。いくつもあれば、はじめの知っている 1 つ） */
export function soundOf(tags: Tags): PostSound | null {
  for (const t of tags) if (t[0] === CUSTOM_TAGS.sound && isPostSound(t[1])) return t[1];
  return null;
}

// ── 21 文字チャレンジ（数え方は challenge21.ts）

export const challenge21Tag = (): string[] => [CUSTOM_TAGS.challenge21, "1"];

export const hasChallenge21 = (tags: Tags): boolean => marked(tags, CUSTOM_TAGS.challenge21);
