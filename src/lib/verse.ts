// 川柳・俳句：かなの音（モーラ）を数えて、5・7・5 にそろっているかを見る。
// 漢字は読みがわからないので数えない（「目安」と出す）。投稿には ["noroshi-verse","5-7-5"] と t タグを付ける
import { findKigo, type Kigo } from "./kigo";
import { parseRuby } from "./ruby";

/** 投稿に付ける印（ほかのクライアントでは、ただの 3 行の文に見える） */
export const VERSE_TAG = "noroshi-verse";
export const VERSE_SHAPE = "5-7-5";
/** 縦書きの印 */
export const VERTICAL_TAG = "noroshi-vertical";

/** 前の音と合わせて 1 音になる小さなかな（拗音）。促音「っ」は 1 音として数える */
const SMALL = new Set([..."ぁぃぅぇぉゃゅょゎゕゖァィゥェォャュョヮ"]);
const isKana = (c: string) => /[ぁ-ゖァ-ヺー]/u.test(c);
/** 読みがわからない文字（漢字・英字・数字） */
const isUnknown = (c: string) => /[㐀-䶿一-鿿豈-﫿々〆A-Za-z0-9]/u.test(c);

export type MoraCount = { mora: number; unknown: boolean };

/** 1 つの句の音の数。拗音は前と合わせて 1 音、促音・長音・撥音は 1 音。記号・空白は数えない */
export function countMora(text: string): MoraCount {
  let mora = 0;
  let unknown = false;
  for (const c of text.normalize("NFKC")) {
    if (isKana(c)) {
      if (!SMALL.has(c)) mora += 1;
    } else if (isUnknown(c)) unknown = true;
  }
  return { mora, unknown };
}

/** 数えるときは、ハッシュタグ・リンク・nostr: の参照を外す */
function stripRefs(text: string): string {
  return text
    .replace(/(^|\s)#[^\s#]{1,60}/gu, "$1")
    .replace(/https?:\/\/\S{1,2000}/g, "")
    .replace(/nostr:[a-z0-9]{1,2000}/g, "");
}

/** 句に分ける：改行で 3 行ならそれ、1 行なら空白（全角も）で分ける */
export function splitVerse(text: string): string[] {
  const lines = stripRefs(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 1) return lines[0].split(/[ 　]+/).filter(Boolean);
  return lines;
}

export type VerseCheck = {
  parts: (MoraCount & { text: string })[];
  /** 3 つの句が 5・7・5 で、読めない文字もない */
  ok: boolean;
  /** 漢字などがあって、数えられない句がある（目安） */
  estimate: boolean;
  kigo: Kigo | null;
};

const SHAPE = [5, 7, 5];

/** ルビ（漢字《かんじ》）があれば、読みのほうで数える */
const reading = (text: string) =>
  parseRuby(text)
    .map((p) => (typeof p === "string" ? p : p.ruby))
    .join("");

export function checkVerse(text: string): VerseCheck {
  const parts = splitVerse(text).map((p) => ({ text: p, ...countMora(reading(p)) }));
  const estimate = parts.some((p) => p.unknown);
  const ok = parts.length === 3 && !estimate && parts.every((p, i) => p.mora === SHAPE[i]);
  return { parts, ok, estimate, kigo: findKigo(text) };
}

/** 送るときに付けるタグ（季語があれば俳句、なければ川柳） */
export function verseTags(text: string): string[][] {
  return [["t", findKigo(text) ? "haiku" : "senryu"], [VERSE_TAG, VERSE_SHAPE]];
}

/** 本文を縦書き・短冊で出すか（川柳の印か、縦書きの印） */
export function verticalMode(tags: string[][]): "verse" | "vertical" | null {
  let vertical = false;
  for (const t of tags) {
    if (t[0] === VERSE_TAG && t[1] === VERSE_SHAPE) return "verse";
    if (t[0] === VERTICAL_TAG && t[1] === "1") vertical = true;
  }
  return vertical ? "vertical" : null;
}
