// テキストだけの投稿を、落書きの下に敷くカードにする（画面の部品を持たない。Node のテストからも読む）。
// カードは、ほかのクライアントで見る人のために、着せ替えによらず白い地にする。
// 行の折り返しは文字の幅をおおまかに見積もって決め（全角 1、半角 0.56）、決めた行をそのまま描く。
// 行は描き順のデータにも入れるので（lib/doodleCodec.ts の DoodleBase）、再生のときも同じカードになる
import type { DoodleBase } from "@/lib/doodleCodec";
import { PAPER, type Sheet } from "./ink";

export type CardBase = Extract<DoodleBase, { t: "card" }>;

/** カードに描くもの（SVG でも canvas でも同じものを描く） */
export type CardItem =
  | { k: "rect"; x: number; y: number; w: number; h: number; r: number; fill: string; stroke?: string; sw?: number }
  | { k: "circle"; cx: number; cy: number; r: number; fill: string }
  | { k: "text"; x: number; y: number; size: number; bold?: boolean; fill: string; text: string; anchor?: "middle" };

/** 本文の文字の大きさ・行の高さ・1 行の幅（文字の大きさを 1 とした長さ）・行の数の上限 */
const TEXT_SIZE = 42;
const LINE_H = 62;
const TEXT_X = 84;
const TEXT_TOP = 262;
const LINE_UNITS = (PAPER - TEXT_X * 2) / TEXT_SIZE;
export const CARD_MAX_LINES = 10;
const MIN_H = 620;

/** 1 文字の幅（文字の大きさを 1 として）。全角・絵文字は 1、半角は 0.56、空白は 0.3 */
function unitOf(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if (c === 0x20) return 0.3;
  // 英数字・記号・アクセントつきのラテン文字、半角カナ
  if (c < 0x250 || (c >= 0xff61 && c <= 0xff9f)) return 0.56;
  // ギリシャ・キリル・アラビアなど
  if (c < 0x1100) return 0.8;
  return 1;
}

const widthOf = (text: string) => {
  let w = 0;
  for (const ch of text) w += unitOf(ch);
  return w;
};

/**
 * 文を行に分ける。英単語は途中で切らない（1 行より長い単語は切る）。全角の文字はどこでも折り返す。
 * maxLines を超えたら、最後の行の終わりを「…」にする
 */
export function wrapText(text: string, maxUnits = LINE_UNITS, maxLines = CARD_MAX_LINES): string[] {
  const lines: string[] = [];
  let truncated = false;
  const paragraphs = text.replace(/\r/g, "").split("\n");
  let blank = 0;
  outer: for (const raw of paragraphs) {
    const para = raw.trimEnd();
    if (para.trim() === "") {
      // 空の行は 1 つまで（先頭の空の行は出さない）
      blank += 1;
      if (blank === 1 && lines.length > 0) lines.push("");
      continue;
    }
    blank = 0;
    // 単語（半角の続き）・空白・全角 1 文字に分ける
    const tokens: string[] = [];
    let word = "";
    for (const ch of para) {
      const wide = unitOf(ch) >= 1;
      if (ch === " " || ch === "\t" || wide) {
        if (word) tokens.push(word);
        word = "";
        tokens.push(ch === "\t" ? " " : ch);
      } else word += ch;
    }
    if (word) tokens.push(word);
    let line = "";
    let used = 0;
    const flush = () => {
      lines.push(line.trimEnd());
      line = "";
      used = 0;
    };
    for (const tok of tokens) {
      let rest = tok;
      let w = widthOf(rest);
      if (used + w > maxUnits && line !== "") {
        if (lines.length + 1 >= maxLines) {
          truncated = true;
          flush();
          break outer;
        }
        flush();
        if (rest === " ") continue;
      }
      // 1 行より長い単語は、入るところで切る
      while (w > maxUnits) {
        let part = "";
        let pw = 0;
        for (const ch of rest) {
          const u = unitOf(ch);
          if (pw + u > maxUnits) break;
          part += ch;
          pw += u;
        }
        if (part === "") break;
        if (lines.length + 1 >= maxLines) {
          truncated = true;
          line = part;
          flush();
          break outer;
        }
        lines.push(part);
        rest = rest.slice(part.length);
        w = widthOf(rest);
      }
      line += rest;
      used += w;
    }
    if (line !== "") {
      if (lines.length >= maxLines) {
        truncated = true;
        break;
      }
      flush();
    }
    if (lines.length >= maxLines) {
      // まだ段落が残っていれば、切ったことにする
      truncated = truncated || paragraphs.indexOf(raw) < paragraphs.length - 1;
      break;
    }
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (truncated && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last !== "" && widthOf(last) + 1 > maxUnits) last = [...last].slice(0, -1).join("");
    lines[lines.length - 1] = `${last}…`;
  }
  return lines.slice(0, maxLines);
}

/** 投稿の名前・本文・日付から、敷くカード（描き順のデータにも入れる形）を作る */
export function cardBase(input: { name: string; text: string; date: string; tint: string }): CardBase {
  const name = [...input.name.trim()].slice(0, 24).join("") || "?";
  return { t: "card", name, date: input.date.slice(0, 40), lines: wrapText(input.text), tint: input.tint };
}

/** カードの紙の大きさ（行の数で高さが決まる。幅は PAPER） */
export function cardSheet(base: CardBase): Sheet {
  const h = Math.max(MIN_H, Math.min(PAPER, TEXT_TOP + Math.max(1, base.lines.length) * LINE_H + 60));
  return { w: PAPER, h };
}

/** カードに描くものを並べる */
export function layoutCard(base: CardBase): { sheet: Sheet; items: CardItem[] } {
  const sheet = cardSheet(base);
  const items: CardItem[] = [
    { k: "rect", x: 0, y: 0, w: sheet.w, h: sheet.h, r: 0, fill: "#f1eef5" },
    { k: "rect", x: 36, y: 36, w: sheet.w - 72, h: sheet.h - 72, r: 40, fill: "#ffffff", stroke: "#e3dcec", sw: 3 },
    { k: "circle", cx: 128, cy: 136, r: 46, fill: base.tint },
    { k: "text", x: 128, y: 152, size: 46, bold: true, fill: "#ffffff", text: [...base.name][0] ?? "?", anchor: "middle" },
    { k: "text", x: 196, y: 130, size: 38, bold: true, fill: "#2f2a3b", text: base.name },
    { k: "text", x: 196, y: 174, size: 26, fill: "#8f899c", text: base.date },
  ];
  base.lines.forEach((line, i) => {
    if (line) items.push({ k: "text", x: TEXT_X, y: TEXT_TOP + i * LINE_H, size: TEXT_SIZE, fill: "#2f2a3b", text: line });
  });
  return { sheet, items };
}
