// 落書きの描き順（線のデータ）から、描いていく様子の動く GIF を作る（ほかのクライアントでも再生できるように）。
// 画面の部品・@/ の値を import しない（tests/unit/doodleGif.test.ts が Node でそのまま読む）。
//
// 作り方：紙の色を塗った画素の板に、線を時刻の順に少しずつ描き、コマごとに「前のコマから変わった画素」だけを GIF に書く
// （ほかは透明。前のコマを残す dispose 1 で重ねる）。線の形は画面と同じ（ink.ts の inkPath：点と点のあいだの中点を、
// 点を制御点にした 2 次曲線でつなぐ・端は丸い）。ふちは少しぼかす（線ごとに覆った量を持ち、同じ線が重なっても濃くならない）。
// 色の表は、できあがった絵と、使った筆の色から 255 色に減らす（残りの 1 つは透明）。
// 紙が透明な落書き（下に画像・カードを敷いた返信、スタンプ）は作らない（下の絵をここでは描けない）
import { GIFEncoder, nearestColorIndex, quantize } from "gifenc/dist/gifenc.esm.js";

import type { DoodleDoc, Stroke } from "./doodleCodec";

/** GIF の長い辺（px） */
export const GIF_PX = 720;
/** 描いていく様子を見せる長さの上限（ミリ秒）。長く描いた絵は早送りにする */
export const GIF_PLAY_MS = 6000;
/** 1 コマの長さ（ミリ秒） */
export const GIF_FRAME_MS = 80;
/** 描きはじめる前に、白紙を見せる長さ */
export const GIF_LEAD_MS = 400;
/** 描き終わってから、できあがった絵を見せる長さ（そのあと最初から） */
export const GIF_HOLD_MS = 2800;
/** 線と線のあいだの、手を止めていた時間の上限（考えていた時間は縮める） */
export const GIF_GAP_MS = 500;
/** 描いた時刻のない線（前の版の描き順）の長さ */
const DEFAULT_STROKE_MS = 450;
/** これより大きくなった GIF は使わない（PNG だけにする） */
export const GIF_MAX_BYTES = 6_000_000;

const HEX = /^#[0-9a-f]{6}$/i;
const hexToRgb = (hex: string): number => parseInt(hex.slice(1), 16) & 0xffffff;

export type GifResult = { bytes: Uint8Array; width: number; height: number; frames: number };

/** 線ごとの、GIF の中で描きはじめる時刻と、描く長さ（ミリ秒） */
export function strokeTimeline(strokes: readonly Stroke[]): { start: number; dur: number }[] {
  const raw: { start: number; dur: number }[] = [];
  let cursor = 0;
  const timed = strokes.every((s) => typeof s.t === "number" && Number.isFinite(s.t) && (s.t as number) >= 0);
  for (const s of strokes) {
    const dur = typeof s.d === "number" && Number.isFinite(s.d) && s.d > 0 ? Math.min(s.d, 20_000) : DEFAULT_STROKE_MS;
    const start = timed ? (s.t as number) : cursor;
    raw.push({ start, dur });
    cursor = start + dur + 150;
  }
  // 手を止めていた時間を縮める（描いた順は変えない）
  const out: { start: number; dur: number }[] = [];
  let shift = 0;
  let prevEnd = 0;
  for (let i = 0; i < raw.length; i++) {
    const { start, dur } = raw[i];
    const gap = start - prevEnd;
    if (i > 0 && gap > GIF_GAP_MS) shift += gap - GIF_GAP_MS;
    const s = Math.max(0, start - shift);
    out.push({ start: s, dur });
    prevEnd = Math.max(prevEnd, start + dur);
  }
  // 全体を GIF_PLAY_MS に収める（短い絵はそのままの速さ）
  const total = out.reduce((m, x) => Math.max(m, x.start + x.dur), 0);
  const k = total > GIF_PLAY_MS ? GIF_PLAY_MS / total : 1;
  return out.map((x) => ({ start: x.start * k, dur: Math.max(GIF_FRAME_MS / 2, x.dur * k) }));
}

/** inkPath と同じ形の線を、細かい折れ線にする（紙の上の位置）。step：折れ線の 1 区間の長さの目安 */
export function flattenStroke(pts: readonly number[], step: number): number[] {
  const n = pts.length >> 1;
  if (n === 0) return [];
  if (n <= 2) return pts.slice(0, n * 2);
  const out: number[] = [pts[0], pts[1]];
  let sx = pts[0];
  let sy = pts[1];
  for (let i = 1; i < n - 1; i++) {
    const cx = pts[i * 2];
    const cy = pts[i * 2 + 1];
    const ex = (cx + pts[i * 2 + 2]) / 2;
    const ey = (cy + pts[i * 2 + 3]) / 2;
    const len = Math.hypot(cx - sx, cy - sy) + Math.hypot(ex - cx, ey - cy);
    const k = Math.max(1, Math.min(32, Math.ceil(len / step)));
    for (let j = 1; j <= k; j++) {
      const u = j / k;
      const a = (1 - u) * (1 - u);
      const b = 2 * (1 - u) * u;
      const c = u * u;
      out.push(a * sx + b * cx + c * ex, a * sy + b * cy + c * ey);
    }
    sx = ex;
    sy = ey;
  }
  out.push(pts[(n - 1) * 2], pts[(n - 1) * 2 + 1]);
  return out;
}

/** 画素の板。px：色（0xRRGGBB）。変わった画素を覚え、コマごとに渡す */
class Board {
  readonly w: number;
  readonly h: number;
  readonly px: Int32Array;
  private readonly under: Int32Array;
  private readonly cover: Uint8Array;
  private readonly changed: Uint8Array;
  private list: number[] = [];
  /** いま描いている線の色・覆った範囲 */
  private color = 0;
  private box = { x0: 0, y0: 0, x1: -1, y1: -1 };

  constructor(w: number, h: number, paper: number) {
    this.w = w;
    this.h = h;
    this.px = new Int32Array(w * h).fill(paper);
    this.under = new Int32Array(w * h);
    this.cover = new Uint8Array(w * h);
    this.changed = new Uint8Array(w * h);
  }

  /** 線を描きはじめる。範囲の中の今の色を覚え、覆った量を 0 にする */
  begin(color: number, x0: number, y0: number, x1: number, y1: number) {
    this.color = color;
    const bx0 = Math.max(0, Math.floor(x0));
    const by0 = Math.max(0, Math.floor(y0));
    const bx1 = Math.min(this.w - 1, Math.ceil(x1));
    const by1 = Math.min(this.h - 1, Math.ceil(y1));
    this.box = { x0: bx0, y0: by0, x1: bx1, y1: by1 };
    for (let y = by0; y <= by1; y++) {
      const row = y * this.w;
      this.under.set(this.px.subarray(row + bx0, row + bx1 + 1), row + bx0);
      this.cover.fill(0, row + bx0, row + bx1 + 1);
    }
  }

  /** 半径 r（px）の丸い端の線分（a→b）を描く */
  capsule(ax: number, ay: number, bx: number, by: number, r: number) {
    const { x0: bx0, y0: by0, x1: bx1, y1: by1 } = this.box;
    const x0 = Math.max(bx0, Math.floor(Math.min(ax, bx) - r - 1));
    const x1 = Math.min(bx1, Math.ceil(Math.max(ax, bx) + r + 1));
    const y0 = Math.max(by0, Math.floor(Math.min(ay, by) - r - 1));
    const y1 = Math.min(by1, Math.ceil(Math.max(ay, by) + r + 1));
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const color = this.color;
    const cr = (color >> 16) & 255;
    const cg = (color >> 8) & 255;
    const cb = color & 255;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5 - ay;
      const row = y * this.w;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - ax;
        let u = len2 > 0 ? (px * dx + py * dy) / len2 : 0;
        if (u < 0) u = 0;
        else if (u > 1) u = 1;
        const qx = px - u * dx;
        const qy = py - u * dy;
        const d = Math.sqrt(qx * qx + qy * qy);
        const cov = r + 0.5 - d;
        if (cov <= 0) continue;
        const c8 = cov >= 1 ? 255 : Math.round(cov * 255);
        const i = row + x;
        if (c8 <= this.cover[i]) continue;
        this.cover[i] = c8;
        let next: number;
        if (c8 === 255) next = color;
        else {
          const base = this.under[i];
          const a = c8 / 255;
          const r0 = (base >> 16) & 255;
          const g0 = (base >> 8) & 255;
          const b0 = base & 255;
          next = (Math.round(r0 + (cr - r0) * a) << 16) | (Math.round(g0 + (cg - g0) * a) << 8) | Math.round(b0 + (cb - b0) * a);
        }
        if (next !== this.px[i]) {
          this.px[i] = next;
          if (!this.changed[i]) {
            this.changed[i] = 1;
            this.list.push(i);
          }
        }
      }
    }
  }

  /** 前のコマから変わった画素を渡して、忘れる */
  take(): number[] {
    const out = this.list;
    for (const i of out) this.changed[i] = 0;
    this.list = [];
    return out;
  }
}

/** 色の表（255 色）を作る。できあがった絵と、使った色（消された線の色もコマには出る）から */
function buildPalette(final: Int32Array, colors: readonly number[]): number[][] {
  const extra = 64;
  // 大きな絵は間引いて数える（色を減らすのが重くならないように）
  const stride = final.length > 400_000 ? 2 : 1;
  const count = Math.ceil(final.length / stride) + colors.length * extra;
  const rgba = new Uint8Array(count * 4);
  let o = 0;
  for (let i = 0; i < final.length; i += stride) {
    const c = final[i];
    rgba[o++] = (c >> 16) & 255;
    rgba[o++] = (c >> 8) & 255;
    rgba[o++] = c & 255;
    rgba[o++] = 255;
  }
  for (const c of colors) {
    for (let k = 0; k < extra; k++) {
      rgba[o++] = (c >> 16) & 255;
      rgba[o++] = (c >> 8) & 255;
      rgba[o++] = c & 255;
      rgba[o++] = 255;
    }
  }
  return quantize(rgba.subarray(0, o), 255) as number[][];
}

/**
 * 描いていく様子の GIF を作る。紙が透明・線がない・紙の色が読めないときは null。
 * pause：重い処理のあいだに画面へ順番を返す（iPhone で固まらないように）。呼ぶ側が setTimeout(0) などを渡す
 */
export async function encodeDoodleGif(doc: DoodleDoc, opts: { long?: number; pause?: () => Promise<void> } = {}): Promise<GifResult | null> {
  if (!doc.bg || !HEX.test(doc.bg) || doc.base || doc.strokes.length === 0) return null;
  const long = opts.long ?? GIF_PX;
  const pause = opts.pause ?? (() => Promise.resolve());
  const scale = long / Math.max(doc.w, doc.h);
  const width = Math.max(1, Math.round(doc.w * scale));
  const height = Math.max(1, Math.round(doc.h * scale));
  const paper = hexToRgb(doc.bg);

  // 線を GIF の画素の位置の折れ線にしておく
  const lines = doc.strokes.map((s) => {
    const color = s.color && HEX.test(s.color) ? hexToRgb(s.color) : paper; // 消しゴム：紙の色で塗る
    const flat = flattenStroke(s.pts, 6 / scale).map((v) => v * scale);
    const r = Math.max(0.5, (s.width * scale) / 2);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < flat.length; i += 2) {
      x0 = Math.min(x0, flat[i]);
      x1 = Math.max(x1, flat[i]);
      y0 = Math.min(y0, flat[i + 1]);
      y1 = Math.max(y1, flat[i + 1]);
    }
    return { color, flat, r, box: [x0 - r - 2, y0 - r - 2, x1 + r + 2, y1 + r + 2] as const };
  });
  const times = strokeTimeline(doc.strokes);

  // できあがった絵を先に描いて、色の表を作る
  const done = new Board(width, height, paper);
  for (const l of lines) {
    if (l.flat.length === 0) continue;
    done.begin(l.color, ...l.box);
    const n = l.flat.length >> 1;
    if (n === 1) done.capsule(l.flat[0], l.flat[1], l.flat[0], l.flat[1], l.r);
    for (let i = 1; i < n; i++) done.capsule(l.flat[i * 2 - 2], l.flat[i * 2 - 1], l.flat[i * 2], l.flat[i * 2 + 1], l.r);
  }
  await pause();
  const palette = buildPalette(done.px, [paper, ...new Set(lines.map((l) => l.color))]);
  const transparent = palette.length; // 透明に使う色（表の最後）
  const table = [...palette, [0, 0, 0]];
  const cache = new Map<number, number>();
  const indexOf = (c: number) => {
    let i = cache.get(c);
    if (i === undefined) {
      i = nearestColorIndex(palette, [(c >> 16) & 255, (c >> 8) & 255, c & 255]);
      cache.set(c, i);
    }
    return i;
  };
  await pause();

  const gif = GIFEncoder();
  const frame = new Uint8Array(width * height);
  let frames = 0;
  // 最初のコマ：白紙（全部の画素を書く）
  frame.fill(indexOf(paper));
  let pending: { delay: number } | null = null;
  const flush = (delay: number, full: boolean) => {
    gif.writeFrame(frame, width, height, full ? { palette: table, delay, repeat: 0, dispose: 1 } : { delay, transparent: true, transparentIndex: transparent, dispose: 1 });
    frames += 1;
  };

  const board = new Board(width, height, paper);
  // 線ごとに、いまどこまで描いたか（折れ線の点の番号）
  const drawn = new Int32Array(lines.length);
  const started = new Uint8Array(lines.length);
  const end = times.reduce((m, x) => Math.max(m, x.start + x.dur), 0);
  const steps = Math.max(1, Math.ceil(end / GIF_FRAME_MS));
  // 白紙のコマは、描きはじめるまで見せる
  pending = { delay: GIF_LEAD_MS };
  let first = true;
  let budget = 0;
  for (let step = 1; step <= steps; step++) {
    const now = step === steps ? Infinity : step * GIF_FRAME_MS;
    for (let li = 0; li < lines.length; li++) {
      const l = lines[li];
      const n = l.flat.length >> 1;
      if (n === 0 || drawn[li] >= n) continue;
      const { start, dur } = times[li];
      if (now < start) continue;
      const want = now === Infinity ? n : Math.min(n, Math.max(1, Math.ceil(((now - start) / dur) * n)));
      if (want <= drawn[li]) continue;
      if (!started[li]) {
        board.begin(l.color, ...l.box);
        started[li] = 1;
      }
      if (drawn[li] === 0) board.capsule(l.flat[0], l.flat[1], l.flat[0], l.flat[1], l.r);
      for (let i = Math.max(1, drawn[li]); i < want; i++) board.capsule(l.flat[i * 2 - 2], l.flat[i * 2 - 1], l.flat[i * 2], l.flat[i * 2 + 1], l.r);
      drawn[li] = want;
      budget += want;
      // 1 本ずつ描き切るので、重なった線は描いた順に重なる（あとの線が上）
      if (drawn[li] < n) break;
    }
    const changed = board.take();
    if (changed.length === 0) {
      if (pending) pending.delay += GIF_FRAME_MS;
      continue;
    }
    // ひとつ前のコマを書き出してから、このコマを用意する
    if (pending) {
      flush(pending.delay, first);
      first = false;
      frame.fill(transparent);
    }
    for (const i of changed) frame[i] = indexOf(board.px[i]);
    pending = { delay: GIF_FRAME_MS };
    if (budget > 4000) {
      budget = 0;
      await pause();
    }
  }
  if (pending) {
    pending.delay += GIF_HOLD_MS;
    flush(pending.delay, first);
  }
  gif.finish();
  const bytes = gif.bytes();
  if (bytes.length > GIF_MAX_BYTES) return null;
  return { bytes, width, height, frames };
}
