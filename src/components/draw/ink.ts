// 落書きの線（画面の部品を持たない。Node のテストからも読む）。点は紙の上の位置（長い辺が 1000）で持ち、
// 描くときも書き出すときも同じ形の path にする
import type { PickedMedia } from "@/lib/upload";
import type { Stroke } from "@/lib/doodleCodec";

export type { Stroke } from "@/lib/doodleCodec";

/** 紙の長い辺（viewBox） */
export const PAPER = 1000;
/** 書き出す画像の長い辺（px） */
export const EXPORT_PX = 1080;
/** 手描きスタンプの大きさ（px、正方形） */
export const STAMP_PX = 256;
/** 手描きアイコンの大きさ（px、正方形） */
export const AVATAR_PX = 512;
/** 署名の大きさ（長い辺の px）と紙（横長。投稿の最後に小さく付ける絵） */
export const SIGN_PX = 600;
/** 1 つの線の点の数の上限（長く描き続けても重くならないように） */
export const MAX_POINTS = 4000;
/** 線の数の上限 */
export const MAX_STROKES = 600;

/** 紙の大きさ（紙の上の長さ。長い辺が PAPER） */
export type Sheet = { w: number; h: number };
export const SQUARE: Sheet = { w: PAPER, h: PAPER };
export const SIGN_SHEET: Sheet = { w: PAPER, h: 400 };

/** 幅と高さの比から、紙の大きさを決める（長い辺を PAPER に。細長すぎるものは 1:3 までにする） */
export function sheetFor(width: number, height: number): Sheet {
  if (!(width > 0) || !(height > 0)) return SQUARE;
  const ratio = Math.max(1 / 3, Math.min(3, width / height));
  return ratio >= 1 ? { w: PAPER, h: Math.round(PAPER / ratio) } : { w: Math.round(PAPER * ratio), h: PAPER };
}

/** 書き出す画像の大きさ（px）。長い辺を long に、縦横比は紙と同じ */
export function exportSize(sheet: Sheet, long = EXPORT_PX): { width: number; height: number } {
  const scale = long / Math.max(sheet.w, sheet.h);
  return { width: Math.max(1, Math.round(sheet.w * scale)), height: Math.max(1, Math.round(sheet.h * scale)) };
}

/** 紙の色（名前は出すときに t() で訳す） */
export const PAPERS = [
  { id: "washi", label: "和紙", color: "#fbf6ea" }, // i18n-ignore
  { id: "white", label: "白", color: "#ffffff" }, // i18n-ignore
  { id: "sky", label: "空色", color: "#dff1ff" }, // i18n-ignore
  { id: "sakura", label: "桜色", color: "#ffe6ee" }, // i18n-ignore
  { id: "leaf", label: "若草", color: "#e6f6dc" }, // i18n-ignore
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

/** スタンプの筆の太さ（小さく縮めて使うので、太め） */
export const STAMP_WIDTHS = [
  { label: "細い", width: 18 }, // i18n-ignore
  { label: "ふつう", width: 36 }, // i18n-ignore
  { label: "太い", width: 64 }, // i18n-ignore
] as const;

const r = (n: number) => Math.round(n * 10) / 10;

/**
 * 点の並びを、なめらかな path にする（点と点のあいだの中点を、点を制御点にした 2 次曲線でつなぐ）。
 * 1 点だけなら、丸い点（線の端が丸いので、ごく短い線で点になる）
 */
export function inkPath(pts: number[]): string {
  const n = pts.length >> 1;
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

/**
 * 透明な紙（下に画像・カードを敷いた落書き、スタンプ）の線の重なり。消しゴムの線は、それより前の線だけを消す：
 * 続いた消しゴムの線をひとまとめのマスクにして、それまでの線をそのマスクで包む（あとから描いた線は消えない）。
 * draw：そのまま描く線。erased：inner を、erasers の線の形でくり抜いて描く
 */
export type InkNode = { kind: "draw"; strokes: Stroke[] } | { kind: "erased"; inner: InkNode[]; erasers: Stroke[] };

export function inkLayers(strokes: readonly Stroke[]): InkNode[] {
  let nodes: InkNode[] = [];
  let i = 0;
  while (i < strokes.length) {
    const s = strokes[i];
    if (s.color !== null) {
      const last = nodes[nodes.length - 1];
      if (last?.kind === "draw") last.strokes.push(s);
      else nodes.push({ kind: "draw", strokes: [s] });
      i += 1;
      continue;
    }
    const erasers: Stroke[] = [];
    while (i < strokes.length && strokes[i].color === null) erasers.push(strokes[i++]);
    // まだ何も描いていなければ、消すものがない
    if (nodes.length > 0) nodes = [{ kind: "erased", inner: nodes, erasers }];
  }
  return nodes;
}

/** 書き出した画像を、添付と同じ形（選んだ写真）にする */
export function pngMedia(uri: string, size: { width: number; height: number }, extra: Partial<PickedMedia> = {}): PickedMedia {
  return { uri, mime: "image/png", width: size.width, height: size.height, ...extra };
}

/** 紙の中の点 (px, py) から紙の外の点 (x, y) へ向かう線が、紙の縁を横切るところ */
export function edgePoint(px: number, py: number, x: number, y: number, w: number, h: number): [number, number] {
  let k = 1;
  const dx = x - px;
  const dy = y - py;
  if (x < 0 && dx !== 0) k = Math.min(k, -px / dx);
  if (x > w && dx !== 0) k = Math.min(k, (w - px) / dx);
  if (y < 0 && dy !== 0) k = Math.min(k, -py / dy);
  if (y > h && dy !== 0) k = Math.min(k, (h - py) / dy);
  k = Math.max(0, k);
  return [Math.min(w, Math.max(0, px + dx * k)), Math.min(h, Math.max(0, py + dy * k))];
}
