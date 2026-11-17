// 投稿を 1 枚の画像にして共有するときのカード（遊び機能 noteCard）。画面の部品を持たない（tests/unit/shareCard.test.ts が Node で読む）。
// 土台は、落書きリプライで下に敷くカード（noteCard.ts：名前・日付・本文。着せ替えによらず白い地）。
// その下に Noroshi の印を足す。長い本文は、行の数の上限で切って「…」にする（wrapText）
import type { Sheet } from "./ink";
import { cardBase, layoutCard, type CardItem } from "./noteCard";

/** 印の段の高さ */
const FOOTER_H = 50;
/** 印の色（アイコンの「の」と同じピンク） */
const MARK = "#ff3d8b";

export type ShareCardInput = { name: string; text: string; date: string; tint: string };

/** 投稿のカードに、Noroshi の印を足したもの */
export function layoutShareCard(input: ShareCardInput): { sheet: Sheet; items: CardItem[] } {
  const base = cardBase(input);
  const card = layoutCard(base);
  const sheet: Sheet = { w: card.sheet.w, h: card.sheet.h + FOOTER_H };
  // カードの地と白い面を、印の段のぶんだけ下へ広げる（はじめの 2 つが、地と白い面）
  const items = card.items.map((it, i): CardItem => (it.k === "rect" && i < 2 ? { ...it, h: it.h + FOOTER_H } : it));
  const y = sheet.h - 76;
  items.push(
    { k: "circle", cx: sheet.w - 268, cy: y, r: 22, fill: MARK },
    { k: "text", x: sheet.w - 268, y: y + 10, size: 28, bold: true, fill: "#ffffff", text: "の", anchor: "middle" }, // i18n-ignore
    { k: "text", x: sheet.w - 236, y: y + 12, size: 34, bold: true, fill: "#8f899c", text: "Noroshi" },
  );
  return { sheet, items };
}

/** 保存するときのファイルの名前（投稿の id の頭を付ける。id が 16 進数でなければ付けない） */
export function shareCardFileName(id: string): string {
  const head = /^[0-9a-f]{8}/.exec(id)?.[0];
  return head ? `noroshi-${head}.png` : "noroshi-note.png";
}
