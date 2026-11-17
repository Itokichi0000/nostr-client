// i18n-ignore-file（かな・句読点の表と、音を数えるための文字。画面に出す文はない）
// 俳句モード（遊び機能 haiku）：かなの音（モーラ）を数えて、5・7・5 にそろっているかを見る。
// 形態素解析の辞書は入れない。漢字・英数字の入った行は、本人が打った「よみ」（かな）で数える。
// 投稿に付ける印は ["noroshi-verse", "5-7-5"]（docs/custom-events.md）。本文は 3 行の文のまま（知らないクライアントでも読める）
//
// このファイルは画面の部品を import しない（ユニットテストからそのまま読む。tests/unit/haiku.test.ts）

/** 印の 2 つ目の値（句の形） */
export const VERSE_SHAPE = "5-7-5";
export const HAIKU_SHAPE = [5, 7, 5] as const;

/** 前の音と合わせて 1 音になる小さなかな（拗音など）。数えない。「っ」「ん」「ー」は 1 音として数える */
const SMALL = new Set([..."ぁぃぅぇぉゃゅょゎゕゖァィゥェォャュョヮヵヶ"]);

const isKana = (c: string) => {
  const p = c.codePointAt(0) ?? 0;
  // ひらがな（ぁ〜ゖ）・カタカナ（ァ〜ヺ）・長音（ー）
  return (p >= 0x3041 && p <= 0x3096) || (p >= 0x30a1 && p <= 0x30fa) || p === 0x30fc;
};

/** 読みがわからない文字（漢字・々〆・英字・数字） */
const isUnknown = (c: string) => {
  const p = c.codePointAt(0) ?? 0;
  return (
    (p >= 0x3400 && p <= 0x4dbf) ||
    (p >= 0x4e00 && p <= 0x9fff) ||
    (p >= 0xf900 && p <= 0xfaff) ||
    (p >= 0x20000 && p <= 0x2fa1f) ||
    p === 0x3005 ||
    p === 0x3006 ||
    (p >= 0x30 && p <= 0x39) ||
    (p >= 0x41 && p <= 0x5a) ||
    (p >= 0x61 && p <= 0x7a)
  );
};

/** 数える長さの上限（句の欄は短いが、本文から来た長い行でも止まらないように） */
const MAX_COUNT_CHARS = 400;

export type MoraCount = {
  /** 数えられた音の数（かなの分） */
  mora: number;
  /** 漢字・英数字があって、数えきれていない */
  unknown: boolean;
};

/**
 * かなの音の数。小さな ゃゅょぁぃぅぇぉゎ は数えず、っ・ん・ー は 1 音。記号・空白・絵文字は数えない。
 * 半角カタカナ・濁点の分かれた字は、そろえてから数える（NFKC）
 */
export function countMora(text: string): MoraCount {
  let mora = 0;
  let unknown = false;
  for (const c of text.slice(0, MAX_COUNT_CHARS).normalize("NFKC")) {
    if (isKana(c)) {
      if (!SMALL.has(c)) mora += 1;
    } else if (isUnknown(c)) unknown = true;
  }
  return { mora, unknown };
}

/** よみを打つ欄が要る行か（漢字・英数字が入っている） */
export function needsReading(line: string): boolean {
  return countMora(line).unknown;
}

/**
 * 1 つの句の音の数。漢字・英数字の入った行は、よみ（かな）があればよみで数える。
 * よみがない・よみにも漢字が入っているときは unknown（数えきれていない）
 */
export function lineMora(line: string, reading = ""): MoraCount {
  const own = countMora(line);
  if (!own.unknown) return own;
  const r = reading.trim();
  return r ? countMora(r) : own;
}

/**
 * 本文を 3 つの句に分ける：1 行目・2 行目・残り（3 行目より後ろは、空白でつないで 3 つ目に入れる）。
 * 欄に出す分なので、前後の空白は落とさない（打っている途中の空白を消さない）
 */
export function haikuLines(text: string): [string, string, string] {
  const l = text.split("\n");
  return [l[0] ?? "", l[1] ?? "", l.slice(2).join(" ")];
}

/** 3 つの句を、本文（改行区切り）に戻す。うしろの空の行は付けない */
export function joinHaiku(lines: readonly string[]): string {
  const out = lines.slice(0, 3).map((l) => l.replace(/\n/g, " "));
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

/** 送る本文：句ごとに前後の空白を落とし、空の行を詰める。4 行より多ければ、3 行目より後ろを 3 つ目にまとめる */
export function haikuBody(text: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return (lines.length > 3 ? [lines[0], lines[1], lines.slice(2).join(" ")] : lines).join("\n");
}

export type HaikuCheck = {
  parts: (MoraCount & { want: number })[];
  /** 3 つの句が 5・7・5 で、数えきれていない句もない */
  ok: boolean;
  /** 数えきれていない句がある（よみを入れると数えられる） */
  unknown: boolean;
};

/** 5・7・5 にそろっているか */
export function checkHaiku(text: string, readings: readonly string[] = []): HaikuCheck {
  const lines = haikuLines(text);
  const parts = lines.map((l, i) => ({ ...lineMora(l, readings[i] ?? ""), want: HAIKU_SHAPE[i] }));
  const unknown = parts.some((p) => p.unknown);
  return { parts, unknown, ok: !unknown && parts.every((p) => p.mora === p.want) };
}

/** 投稿に、句の印が付いているか */
export function hasVerseTag(tags: string[][], name: string): boolean {
  for (const t of tags) if (t[0] === name && t[1] === VERSE_SHAPE) return true;
  return false;
}

/** 短冊に出せる 1 つの句の長さ・句の数 */
const TANZAKU_LINE_MAX = 24;

/**
 * 短冊（縦書き）で出す句。短冊に向かない本文（4 行より多い・長い行・リンクや nostr: の参照・写真の URL が入っている）は null
 * （そのときは、ふつうの本文として出す）
 */
export function tanzakuLines(content: string): string[] | null {
  if (typeof content !== "string" || content.length > 400) return null;
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0 || lines.length > 3) return null;
  for (const l of lines) {
    if ([...l].length > TANZAKU_LINE_MAX) return null;
    if (l.includes("://") || l.includes("nostr:") || l.includes("#") || l.includes("＃")) return null;
  }
  return lines;
}

/** 1 列の字数で折り返した、縦書きの列（右から左へ並べる）。列の頭に来てはいけない字は、前の列のおしりに付ける */
const NO_HEAD = new Set([..."、。，．,.」』）)！？!?ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ"]);

export function tanzakuColumns(lines: readonly string[], perColumn = 14, maxColumns = 6): string[][] {
  const cols: string[][] = [];
  for (const line of lines) {
    let cur: string[] = [];
    for (const ch of line) {
      if (cur.length >= perColumn && !NO_HEAD.has(ch)) {
        cols.push(cur);
        cur = [];
      }
      cur.push(ch);
    }
    if (cur.length > 0) cols.push(cur);
  }
  return cols.slice(0, maxColumns);
}
