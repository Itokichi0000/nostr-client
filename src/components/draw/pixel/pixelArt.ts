// ドット絵（16×16・32×32 のマス目）の中身。画面の部品を持たない（tests/unit/pixelArt.test.ts が Node で読む）。
// マスは 1 つ 1 バイト：0 は「地」（何も塗っていない）、1〜15 は色の表（PIXEL_COLORS）の番号。
// 書き出しは、1 マスを整数倍に広げた PNG（lib/pngEncode.ts。色の表つきなので、ぼやけない・どの端末でも同じ絵になる）
import { encodeIndexedPng, type Rgba } from "../../../lib/pngEncode";

/** 選べるマス目の数（1 辺） */
export const PIXEL_SIZES = [16, 32] as const;
export type PixelSize = (typeof PIXEL_SIZES)[number];

/** 書き出す絵の 1 辺（px）。16 なら 1 マス 32px、32 なら 16px */
export const PIXEL_EXPORT = 512;

/** 色（番号 1 から。0 は地）。名前は出すときに t() で訳す */
export const PIXEL_COLORS = [
  { label: "墨", color: "#1d1b22" }, // i18n-ignore
  { label: "白", color: "#ffffff" }, // i18n-ignore
  { label: "灰", color: "#9a94a8" }, // i18n-ignore
  { label: "赤", color: "#e0452f" }, // i18n-ignore
  { label: "橙", color: "#f28c28" }, // i18n-ignore
  { label: "黄", color: "#f7d038" }, // i18n-ignore
  { label: "黄緑", color: "#8ccf4d" }, // i18n-ignore
  { label: "緑", color: "#2f9e5b" }, // i18n-ignore
  { label: "水色", color: "#5bc8f5" }, // i18n-ignore
  { label: "青", color: "#2f6fe0" }, // i18n-ignore
  { label: "紫", color: "#8c5bd6" }, // i18n-ignore
  { label: "桃", color: "#ff7eb6" }, // i18n-ignore
  { label: "茶", color: "#8a5a3c" }, // i18n-ignore
  { label: "肌", color: "#f6c9a0" }, // i18n-ignore
  { label: "紺", color: "#2b2f5e" }, // i18n-ignore
] as const;

/** 地（塗っていないところ）の色。clear は透明 */
export const PIXEL_GROUNDS = [
  { id: "white", label: "白", color: "#ffffff" }, // i18n-ignore
  { id: "night", label: "黒", color: "#17151c" }, // i18n-ignore
  { id: "clear", label: "透明", color: null }, // i18n-ignore
] as const;
export type PixelGround = (typeof PIXEL_GROUNDS)[number]["id"];

export const isPixelSize = (n: unknown): n is PixelSize => n === 16 || n === 32;
export const isPixelGround = (v: unknown): v is PixelGround => PIXEL_GROUNDS.some((g) => g.id === v);

export const emptyCells = (size: number) => new Uint8Array(size * size);

/** 何も塗っていないか */
export function isBlank(cells: Uint8Array): boolean {
  for (let i = 0; i < cells.length; i++) if (cells[i] !== 0) return false;
  return true;
}

const inside = (size: number, x: number, y: number) => x >= 0 && y >= 0 && x < size && y < size;

/**
 * (x0, y0) から (x1, y1) まで、とぎれずに塗る（速くなぞっても、あいだのマスが抜けないように）。
 * マス目の外は塗らない。1 マスでも変わったら true
 */
export function paintLine(cells: Uint8Array, size: number, x0: number, y0: number, x1: number, y1: number, color: number): boolean {
  let changed = false;
  let x = Math.round(x0);
  let y = Math.round(y0);
  const ex = Math.round(x1);
  const ey = Math.round(y1);
  const dx = Math.abs(ex - x);
  const dy = -Math.abs(ey - y);
  const sx = x < ex ? 1 : -1;
  const sy = y < ey ? 1 : -1;
  let err = dx + dy;
  // マス目の 1 辺の何倍も離れた点を渡されても、回りすぎない
  for (let guard = 0; guard < size * 8; guard++) {
    if (inside(size, x, y) && cells[y * size + x] !== color) {
      cells[y * size + x] = color;
      changed = true;
    }
    if (x === ex && y === ey) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
  return changed;
}

/** バケツ：(x, y) とつながっている同じ色のマスを、まとめて塗る（上下左右）。変わったら true */
export function floodFill(cells: Uint8Array, size: number, x: number, y: number, color: number): boolean {
  if (!inside(size, x, y)) return false;
  const from = cells[y * size + x];
  if (from === color) return false;
  const stack = [y * size + x];
  cells[y * size + x] = color;
  while (stack.length > 0) {
    const at = stack.pop() as number;
    const cx = at % size;
    const cy = (at - cx) / size;
    const next = [cx > 0 ? at - 1 : -1, cx < size - 1 ? at + 1 : -1, cy > 0 ? at - size : -1, cy < size - 1 ? at + size : -1];
    for (const n of next) {
      if (n < 0 || cells[n] !== from) continue;
      cells[n] = color;
      stack.push(n);
    }
  }
  return true;
}

/** マス目の数を変える。16 → 32 は 1 マスを 4 マスに（絵は変わらない）。32 → 16 は 2×2 の左上を残す（細かいところは消える） */
export function resizeCells(cells: Uint8Array, from: number, to: number): Uint8Array {
  if (from === to) return cells.slice();
  const out = new Uint8Array(to * to);
  for (let y = 0; y < to; y++) for (let x = 0; x < to; x++) out[y * to + x] = cells[Math.min(from - 1, Math.floor((y * from) / to)) * from + Math.min(from - 1, Math.floor((x * from) / to))];
  return out;
}

/** 1 マスを scale × scale に広げる */
export function scaleUp(cells: Uint8Array, size: number, scale: number): Uint8Array {
  const edge = size * scale;
  const out = new Uint8Array(edge * edge);
  for (let y = 0; y < size; y++) {
    const row = y * scale * edge;
    for (let x = 0; x < size; x++) out.fill(cells[y * size + x], row + x * scale, row + (x + 1) * scale);
    // 同じ行を scale 回並べる
    for (let k = 1; k < scale; k++) out.copyWithin(row + k * edge, row, row + edge);
  }
  return out;
}

const hexRgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** 書き出しの色の表（0 が地） */
export function pixelPalette(ground: PixelGround): Rgba[] {
  const g = PIXEL_GROUNDS.find((x) => x.id === ground) ?? PIXEL_GROUNDS[0];
  const first: Rgba = g.color ? [...hexRgb(g.color), 255] : [0, 0, 0, 0];
  return [first, ...PIXEL_COLORS.map((c): Rgba => [...hexRgb(c.color), 255])];
}

/** ドット絵を PNG にする（1 マスを整数倍に広げる。16・32 のどちらも 512px 四方） */
export function pixelPng(cells: Uint8Array, size: number, ground: PixelGround): { bytes: Uint8Array; width: number; height: number } {
  if (cells.length !== size * size) throw new Error("pixel: cells do not match the size");
  const scale = Math.max(1, Math.floor(PIXEL_EXPORT / size));
  const edge = size * scale;
  return { bytes: encodeIndexedPng(edge, edge, scaleUp(cells, size, scale), pixelPalette(ground)), width: edge, height: edge };
}

/**
 * 画面に描く形：色ごとに 1 本の path（横に続く同じ色は 1 つの四角にまとめる）。座標はマス目（1 マス = 1）。
 * 地（0）は描かない
 */
export function cellPaths(cells: Uint8Array, size: number): { color: number; d: string }[] {
  const byColor = new Map<number, string>();
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      const c = cells[y * size + x];
      let end = x + 1;
      while (end < size && cells[y * size + end] === c) end++;
      if (c !== 0) byColor.set(c, `${byColor.get(c) ?? ""}M${x} ${y}h${end - x}v1h${x - end}z`);
      x = end;
    }
  }
  return [...byColor].sort((a, b) => a[0] - b[0]).map(([color, d]) => ({ color, d }));
}

/** 端末に残す描きかけ */
export type PixelDraft = { size: PixelSize; ground: PixelGround; cells: Uint8Array };

const HEX = "0123456789abcdef";

/** 描きかけを文字にする（1 マス 1 文字の 16 進数） */
export function encodePixelDraft(draft: PixelDraft): string {
  let c = "";
  for (let i = 0; i < draft.cells.length; i++) c += HEX[draft.cells[i] & 15];
  return JSON.stringify({ v: 1, n: draft.size, bg: draft.ground, c });
}

/** 描きかけを読む。形のおかしいもの・何も塗っていないものは null */
export function decodePixelDraft(text: string | null | undefined): PixelDraft | null {
  if (!text || text.length > 4000) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const { v, n, bg, c } = raw as { v?: unknown; n?: unknown; bg?: unknown; c?: unknown };
  if (v !== 1 || !isPixelSize(n) || !isPixelGround(bg) || typeof c !== "string" || c.length !== n * n) return null;
  const cells = new Uint8Array(n * n);
  for (let i = 0; i < c.length; i++) {
    const at = HEX.indexOf(c[i]);
    if (at < 0) return null;
    cells[i] = at;
  }
  return isBlank(cells) ? null : { size: n, ground: bg, cells };
}
