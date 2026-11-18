// 年間まとめ（遊び機能 yearReview）を 1 枚の画像にするときのカード。画面の部品を持たない（tests/unit/collect7.test.ts）。
// 描くものは投稿のカード（components/draw/noteCard.ts の CardItem）と同じ形で、SVG でも canvas でも同じに描ける。
// 文は呼ぶ側が画面の言葉にして渡す（ここでは訳さない）。着せ替えによらず白い地
import type { Sheet } from "../../components/draw/ink";
import type { CardItem } from "../../components/draw/noteCard";

export type YearCardInput = {
  /** 見出し（「2026 年の Noroshi」など） */
  title: string;
  /** 名前 */
  name: string;
  /** 大きく出す数（投稿の数）と、その説明 */
  big: string;
  bigLabel: string;
  /** 表の行（名前と値） */
  rows: readonly { label: string; value: string }[];
  /** 月ごとの数（12 個）と、月の名前（12 個） */
  monthly: readonly number[];
  monthNames: readonly string[];
  /** 地の色 */
  tint: string;
};

const W = 1000;
const H = 1250;
const INK = "#2f2a3b";
const SUB = "#8f899c";
const MARK = "#ff3d8b";
/** 表に出す行の数の上限 */
export const YEAR_CARD_ROWS = 6;

/** 文字列を、おおまかな幅（全角 1、半角 0.56）で units まで切る */
export function clipText(text: string, units: number): string {
  let w = 0;
  let out = "";
  for (const ch of text) {
    w += (ch.codePointAt(0) ?? 0) <= 0xff ? 0.56 : 1;
    if (w > units) return `${out}…`;
    out += ch;
  }
  return out;
}

export function layoutYearCard(input: YearCardInput): { sheet: Sheet; items: CardItem[] } {
  const items: CardItem[] = [
    { k: "rect", x: 0, y: 0, w: W, h: H, r: 0, fill: input.tint },
    { k: "rect", x: 40, y: 40, w: W - 80, h: H - 80, r: 44, fill: "#ffffff", stroke: INK, sw: 6 },
    { k: "text", x: 90, y: 140, size: 40, bold: true, fill: SUB, text: clipText(input.title, 20) },
    { k: "text", x: 90, y: 200, size: 36, bold: true, fill: INK, text: clipText(input.name, 22) },
    { k: "text", x: 90, y: 340, size: 120, bold: true, fill: INK, text: clipText(input.big, 9) },
    { k: "text", x: 90, y: 395, size: 34, fill: SUB, text: clipText(input.bigLabel, 24) },
  ];
  let y = 480;
  for (const row of input.rows.slice(0, YEAR_CARD_ROWS)) {
    items.push({ k: "rect", x: 90, y: y - 46, w: W - 180, h: 66, r: 18, fill: "#f4f1f8" });
    items.push({ k: "text", x: 116, y, size: 32, fill: SUB, text: clipText(row.label, 12) });
    items.push({ k: "text", x: 520, y, size: 34, bold: true, fill: INK, text: clipText(row.value, 11) });
    y += 82;
  }
  // 月ごとの棒（いちばん多い月を高さ 170 に）
  const top = Math.max(1, ...input.monthly.slice(0, 12).map((n) => (Number.isFinite(n) && n > 0 ? n : 0)));
  const baseY = H - 170;
  const barW = 46;
  const gap = (W - 180 - barW * 12) / 11;
  for (let i = 0; i < 12; i++) {
    const n = input.monthly[i];
    const v = Number.isFinite(n) && n > 0 ? n : 0;
    const h = Math.max(6, Math.round((v / top) * 170));
    const x = 90 + i * (barW + gap);
    items.push({ k: "rect", x, y: baseY - h, w: barW, h, r: 10, fill: v > 0 ? input.tint : "#ebe6f0", stroke: v > 0 ? INK : undefined, sw: v > 0 ? 3 : undefined });
    items.push({ k: "text", x: x + barW / 2, y: baseY + 38, size: 22, fill: SUB, text: clipText(input.monthNames[i] ?? String(i + 1), 2.5), anchor: "middle" });
  }
  items.push(
    { k: "circle", cx: W - 268, cy: H - 84, r: 22, fill: MARK },
    { k: "text", x: W - 268, y: H - 74, size: 28, bold: true, fill: "#ffffff", text: "の", anchor: "middle" }, // i18n-ignore
    { k: "text", x: W - 236, y: H - 72, size: 34, bold: true, fill: SUB, text: "Noroshi" },
  );
  return { sheet: { w: W, h: H }, items };
}

/** 保存するときのファイルの名前 */
export const yearCardFileName = (year: number): string => `noroshi-${Number.isInteger(year) ? year : "year"}.png`;
