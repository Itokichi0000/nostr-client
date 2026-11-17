// 写真フレームとステッカーの形（画面の部品を持たない。tests/unit/photoFrame.test.ts が Node で読む）。
// 枠は「紙の大きさ・写真を置く場所・写真の下に描く形・上に描く形」で決める。形はどれも SVG の path の文字列にしてあり、
// 画面（react-native-svg の Path）と、Web 版の書き出し（canvas の Path2D）で同じものを描く。
// 写真は切らない：写真の縦横比のまま置き、まわりに枠のぶんだけ紙を広げる
import { sheetFor, type Sheet } from "../ink";

export const PHOTO_FRAMES = [
  { id: "none", label: "なし" }, // i18n-ignore
  { id: "white", label: "白ふち" }, // i18n-ignore
  { id: "film", label: "フィルム" }, // i18n-ignore
  { id: "hand", label: "手描き" }, // i18n-ignore
  { id: "pop", label: "ポップ" }, // i18n-ignore
] as const;
export type FrameId = (typeof PHOTO_FRAMES)[number]["id"];

export const isFrameId = (v: unknown): v is FrameId => PHOTO_FRAMES.some((f) => f.id === v);

/** 枠の形 1 つ。evenodd：重なったところをくり抜く塗り方 */
export type FrameShape = { d: string; fill?: string; stroke?: string; sw?: number; evenodd?: boolean };

export type Box = { x: number; y: number; w: number; h: number };

export type FrameLayout = { sheet: Sheet; photo: Box; under: FrameShape[]; over: FrameShape[] };

const r1 = (n: number) => Math.round(n * 10) / 10;

/** 四角（角の丸みつき）の path */
export function rectPath(x: number, y: number, w: number, h: number, r = 0): string {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  if (k === 0) return `M${r1(x)} ${r1(y)}h${r1(w)}v${r1(h)}h${r1(-w)}z`;
  return `M${r1(x + k)} ${r1(y)}h${r1(w - 2 * k)}a${k} ${k} 0 0 1 ${k} ${k}v${r1(h - 2 * k)}a${k} ${k} 0 0 1 ${-k} ${k}h${r1(2 * k - w)}a${k} ${k} 0 0 1 ${-k} ${-k}v${r1(2 * k - h)}a${k} ${k} 0 0 1 ${k} ${-k}z`;
}

/** 決まった種から、いつも同じ並びの数（0〜1）を作る（手描きの線のゆらぎ。開くたびに形が変わらないように） */
function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

/** 四角のまわりを、少しゆらしながら 1 周する線（手で引いたように）。wobble：ゆらぎの大きさ */
export function wobblyRect(box: Box, wobble: number, seed: number): string {
  const rand = seeded(seed);
  const step = 70;
  const pts: [number, number][] = [];
  const side = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      pts.push([x0 + (x1 - x0) * t + (rand() - 0.5) * 2 * wobble, y0 + (y1 - y0) * t + (rand() - 0.5) * 2 * wobble]);
    }
  };
  const { x, y, w, h } = box;
  side(x, y, x + w, y);
  side(x + w, y, x + w, y + h);
  side(x + w, y + h, x, y + h);
  side(x, y + h, x, y);
  // はじめの点を少し通りすぎて終わる（手で引いた線の重なり）
  pts.push([pts[0][0] + wobble, pts[0][1] - wobble * 0.6], [pts[1][0], pts[1][1] + wobble * 0.8]);
  let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    const mx = (px + pts[i + 1][0]) / 2;
    const my = (py + pts[i + 1][1]) / 2;
    d += `Q${r1(px)} ${r1(py)} ${r1(mx)} ${r1(my)}`;
  }
  const last = pts[pts.length - 1];
  return `${d}L${r1(last[0])} ${r1(last[1])}`;
}

/** 枠ごとの余白（左・上・右・下。紙の上の長さ） */
const MARGINS: Record<FrameId, [number, number, number, number]> = {
  none: [0, 0, 0, 0],
  white: [44, 44, 44, 150],
  film: [0, 96, 0, 96],
  hand: [56, 56, 56, 56],
  pop: [42, 42, 68, 68],
};

/**
 * 写真（幅 imgW・高さ imgH）に枠を付けたときの並び。写真は、長い辺を 1000 にした大きさで置く（細長すぎる写真は 1:3 まで）
 */
export function layoutFrame(id: FrameId, imgW: number, imgH: number): FrameLayout {
  const inner = sheetFor(imgW, imgH);
  const [l, t, r, b] = MARGINS[id] ?? MARGINS.none;
  const sheet: Sheet = { w: inner.w + l + r, h: inner.h + t + b };
  const photo: Box = { x: l, y: t, w: inner.w, h: inner.h };
  const full = rectPath(0, 0, sheet.w, sheet.h);
  if (id === "white") {
    return {
      sheet,
      photo,
      under: [{ d: full, fill: "#ffffff" }],
      // 白い地の上でも紙の端がわかるように、細い線で囲む
      over: [
        { d: rectPath(photo.x, photo.y, photo.w, photo.h), stroke: "#e3dcec", sw: 2 },
        { d: rectPath(2, 2, sheet.w - 4, sheet.h - 4), stroke: "#d9d2e4", sw: 4 },
      ],
    };
  }
  if (id === "film") {
    // 上下の帯に、送り穴を等しいあいだで並べる
    const hole = { w: 46, h: 54 };
    const n = Math.max(3, Math.floor(sheet.w / 96));
    const gap = (sheet.w - n * hole.w) / n;
    let holes = "";
    for (let i = 0; i < n; i++) {
      const x = gap / 2 + i * (hole.w + gap);
      holes += rectPath(x, (t - hole.h) / 2, hole.w, hole.h, 9) + rectPath(x, sheet.h - b + (b - hole.h) / 2, hole.w, hole.h, 9);
    }
    return { sheet, photo, under: [{ d: full, fill: "#17151c" }, { d: holes, fill: "#f4f1f8" }], over: [] };
  }
  if (id === "hand") {
    return {
      sheet,
      photo,
      under: [{ d: full, fill: "#fbf6ea" }],
      over: [
        { d: wobblyRect({ x: photo.x - 6, y: photo.y - 6, w: photo.w + 12, h: photo.h + 12 }, 5, 11), stroke: "#2a2723", sw: 8 },
        { d: wobblyRect({ x: photo.x - 22, y: photo.y - 22, w: photo.w + 44, h: photo.h + 44 }, 7, 29), stroke: "#e0452f", sw: 5 },
      ],
    };
  }
  if (id === "pop") {
    return {
      sheet,
      photo,
      under: [
        { d: full, fill: "#ffe45c" },
        // 右下へずらした影
        { d: rectPath(photo.x + 26, photo.y + 26, photo.w, photo.h, 18), fill: "#ff3d8b", stroke: "#1d1b22", sw: 10 },
      ],
      over: [{ d: rectPath(photo.x, photo.y, photo.w, photo.h), stroke: "#1d1b22", sw: 14 }],
    };
  }
  return { sheet, photo, under: [], over: [] };
}

// ── ステッカー

/** 置いたステッカー。x・y は真ん中の位置、size は高さ（紙の上の長さ）。画像は ratio（幅 / 高さ）を持つ */
export type Sticker =
  | { id: number; kind: "emoji"; text: string; x: number; y: number; size: number }
  | { id: number; kind: "image"; uri: string; ratio: number; x: number; y: number; size: number };

export const STICKER_MIN = 70;
export const STICKER_MAX = 900;
export const MAX_STICKERS = 24;
/** 置いたときの大きさ（紙の短い辺に対する割合） */
export const STICKER_START = 0.24;

/** すぐ置ける絵文字 */
export const STICKER_EMOJIS = ["❤️", "⭐", "✨", "🔥", "😂", "😍", "🥳", "😎", "👍", "🎉", "💬", "🌸", "🐱", "🐶", "☀️", "🌙", "⚡", "💯", "👀", "🍙", "🍣", "🗻", "🎵", "💤"];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** ステッカーの占める四角 */
export function stickerBox(s: Sticker): Box {
  const w = s.kind === "image" ? s.size * clamp(s.ratio, 0.2, 5) : s.size;
  return { x: s.x - w / 2, y: s.y - s.size / 2, w, h: s.size };
}

/** 絵文字を描くときの文字の大きさと、文字の下の線（ベースライン）の位置。画面の SVG と書き出しの canvas で同じ式を使う */
export const emojiFont = (s: { size: number }) => s.size * 0.84;
export const emojiBaseline = (s: { y: number; size: number }) => s.y + s.size * 0.3;

/** (x, y) にあるステッカー（重なっていれば、いちばん上＝あとから置いたもの） */
export function hitSticker(list: readonly Sticker[], x: number, y: number): Sticker | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const b = stickerBox(list[i]);
    // 小さなステッカーでも押しやすいように、まわりを少し広く取る
    const pad = Math.max(0, (90 - Math.min(b.w, b.h)) / 2);
    if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) return list[i];
  }
  return null;
}

/** 真ん中が紙の外に出ないように置く */
export function placeSticker<T extends Sticker>(s: T, x: number, y: number, sheet: Sheet): T {
  return { ...s, x: clamp(x, 0, sheet.w), y: clamp(y, 0, sheet.h) };
}

/** 大きさを変える（上限・下限つき） */
export function scaleSticker<T extends Sticker>(s: T, factor: number): T {
  return { ...s, size: Math.round(clamp(s.size * factor, STICKER_MIN, STICKER_MAX)) };
}

/** 枠を替えて紙の大きさが変わったとき、ステッカーを同じ割合の場所へ移す */
export function refitStickers(list: readonly Sticker[], from: Sheet, to: Sheet): Sticker[] {
  if (from.w === to.w && from.h === to.h) return [...list];
  return list.map((s) => ({ ...s, x: clamp((s.x / from.w) * to.w, 0, to.w), y: clamp((s.y / from.h) * to.h, 0, to.h) }));
}
