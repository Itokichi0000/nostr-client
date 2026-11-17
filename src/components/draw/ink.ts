// お絵かきの線（画面の部品を持たない）。点は 1000 × 1000 の紙の上の位置で持ち、描くときも書き出すときも同じ形の path にする
import type { PickedMedia } from "@/lib/upload";

/** 紙の大きさ（viewBox） */
export const PAPER = 1000;
/** 書き出す画像の大きさ（四角） */
export const EXPORT_PX = 1024;
/** 1 つの線の点の数の上限（長く描き続けても重くならないように） */
export const MAX_POINTS = 4000;
/** 線の数の上限 */
export const MAX_STROKES = 600;

/** 1 本の線。color が null なら消しゴム（紙の色で塗る） */
export type Stroke = { pts: number[]; color: string | null; width: number };

/** 紙の色（名前は出すときに t() で訳す） */
export const PAPERS = [
  { id: "washi", label: "和紙", color: "#fbf6ea" }, // i18n-ignore
  { id: "white", label: "白", color: "#ffffff" }, // i18n-ignore
  { id: "night", label: "夜", color: "#25212f" }, // i18n-ignore
] as const;
export type PaperId = (typeof PAPERS)[number]["id"];

/** 筆の色（墨・白・朱・山吹・若竹・空・藤・桜） */
export const INKS = [
  { label: "墨", color: "#2a2723" }, // i18n-ignore
  { label: "白", color: "#ffffff" }, // i18n-ignore
  { label: "朱", color: "#e0452f" }, // i18n-ignore
  { label: "山吹", color: "#f2b62c" }, // i18n-ignore
  { label: "若竹", color: "#3fa45b" }, // i18n-ignore
  { label: "空", color: "#3a8ee6" }, // i18n-ignore
  { label: "藤", color: "#8c6bd6" }, // i18n-ignore
  { label: "桜", color: "#f49ab9" }, // i18n-ignore
] as const;

/** 筆の太さ（紙の上の太さ） */
export const WIDTHS = [
  { label: "細い", width: 6 }, // i18n-ignore
  { label: "ふつう", width: 14 }, // i18n-ignore
  { label: "太い", width: 30 }, // i18n-ignore
] as const;

const r = (n: number) => Math.round(n * 10) / 10;

/**
 * 点の並びを、なめらかな path にする（点と点のあいだの中点を、点を制御点にした 2 次曲線でつなぐ）。
 * 1 点だけなら、丸い点（線の端が丸いので、ごく短い線で点になる）
 */
export function inkPath(pts: number[]): string {
  const n = pts.length / 2;
  if (n === 0) return "";
  if (n === 1) return `M${r(pts[0])} ${r(pts[1])}L${r(pts[0] + 0.1)} ${r(pts[1])}`;
  if (n === 2) return `M${r(pts[0])} ${r(pts[1])}L${r(pts[2])} ${r(pts[3])}`;
  let d = `M${r(pts[0])} ${r(pts[1])}`;
  for (let i = 1; i < n - 1; i++) {
    const x = pts[i * 2];
    const y = pts[i * 2 + 1];
    const mx = (x + pts[i * 2 + 2]) / 2;
    const my = (y + pts[i * 2 + 3]) / 2;
    d += `Q${r(x)} ${r(y)} ${r(mx)} ${r(my)}`;
  }
  return `${d}L${r(pts[(n - 1) * 2])} ${r(pts[(n - 1) * 2 + 1])}`;
}

/** スタンプとして書き出す大きさ（四角。地は透明） */
export const STAMP_PX = 512;

/** 書き出した画像を、添付と同じ形（選んだ写真）にする */
export function pngMedia(uri: string, extra: Partial<PickedMedia> = {}): PickedMedia {
  return { uri, mime: "image/png", width: EXPORT_PX, height: EXPORT_PX, ...extra };
}

/** 書き出しの選び方。transparent：紙を塗らない（スタンプ）。replay：線のデータを絵の中に入れる（描く過程の再生） */
export type ExportOptions = { transparent?: boolean; replay?: boolean };

/**
 * 書き出した結果。strokesHash：線のデータを入れた絵の中身の SHA-256（入れたときだけ）。置き場所に上げたあと、
 * 同じハッシュのまま置かれた絵にだけ、再生の印（noroshi-strokes のタグ）を付ける（途中で描き直されたら、線のデータは残っていない）
 */
export type Drawn = { media: PickedMedia; strokesHash?: string };
