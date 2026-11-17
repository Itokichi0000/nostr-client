// 描く過程の再生のための、線のデータの読み書き（画面の部品を持たない。tests/unit/strokeData.test.ts）。
//
// 描いた絵（PNG）の中に、線のデータを PNG の決まった形の文字のかたまり（tEXt。鍵は "noroshi-strokes"）として入れる。
// 画像を置き場所に上げるだけで線のデータも一緒に届き、ほかのクライアントではふつうの画像に見える（知らないかたまりは読み飛ばす）。
// 投稿には ["noroshi-strokes", 画像の URL] を付け、Noroshi はその画像を取ってきて、中の線を描いた順に再生する。
// 仕様は docs/custom-events.md
import { MAX_POINTS, MAX_STROKES, PAPER, type Stroke } from "./ink";

/** PNG の中の、線のデータの鍵 */
export const STROKES_KEY = "noroshi-strokes";
/** 入れる線のデータの大きさの上限（文字数）。こえたら点を間引く */
export const MAX_STROKES_TEXT = 150_000;
/** 読むときの上限（ほかの人が作ったデータ） */
export const MAX_READ_TEXT = 400_000;
/** 読むときの、点の数の上限（全部の線の合計） */
export const MAX_TOTAL_POINTS = 80_000;

const DIGITS = "0123456789abcdefghijklmnopqrstuv";
const COLOR = /^#[0-9a-f]{6}$/i;

/** 位置（0〜1000）を 2 文字にする（32 進数 2 けた。0〜1023） */
function packCoord(v: number): string {
  const n = Math.min(1023, Math.max(0, Math.round(v)));
  return DIGITS[n >> 5] + DIGITS[n & 31];
}

function packPoints(pts: number[], step: number): string {
  const n = Math.floor(pts.length / 2);
  let out = "";
  for (let i = 0; i < n; i++) {
    // 間引くときも、はじめと終わりの点は残す
    if (step > 1 && i % step !== 0 && i !== n - 1) continue;
    out += packCoord(pts[i * 2]) + packCoord(pts[i * 2 + 1]);
  }
  return out;
}

/**
 * 線のデータを文字にする。大きすぎるときは点を間引き（2 つに 1 つ、3 つに 1 つ…）、それでも入らなければ null
 * （再生のデータなしで、絵だけを出す）。消しゴムの線（color が null）も、描いた順のまま入れる
 */
export function encodeStrokes(strokes: Stroke[], paper: string, maxText = MAX_STROKES_TEXT): string | null {
  if (strokes.length === 0 || !COLOR.test(paper)) return null;
  for (let step = 1; step <= 8; step++) {
    const s = strokes.slice(-MAX_STROKES).map((st) => [st.color, Math.round(st.width * 10) / 10, packPoints(st.pts, step)]);
    const text = JSON.stringify({ v: 1, paper: paper.toLowerCase(), s });
    if (text.length <= maxText) return text;
  }
  return null;
}

/** 文字から線のデータを読む。ほかの人が作ったものなので、形・数・色をすべて確かめる。おかしければ null */
export function decodeStrokes(text: string): { paper: string; strokes: Stroke[] } | null {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_READ_TEXT) return null;
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (!j || typeof j !== "object") return null;
  const { v, paper, s } = j as { v?: unknown; paper?: unknown; s?: unknown };
  if (v !== 1 || typeof paper !== "string" || !COLOR.test(paper) || !Array.isArray(s) || s.length === 0 || s.length > MAX_STROKES) return null;
  const strokes: Stroke[] = [];
  let total = 0;
  for (const row of s) {
    if (!Array.isArray(row) || row.length !== 3) return null;
    const [color, width, packed] = row as [unknown, unknown, unknown];
    if (color !== null && (typeof color !== "string" || !COLOR.test(color))) return null;
    if (typeof width !== "number" || !Number.isFinite(width) || width < 1 || width > 80) return null;
    if (typeof packed !== "string" || packed.length === 0 || packed.length % 4 !== 0 || packed.length > MAX_POINTS * 4) return null;
    const pts: number[] = [];
    for (let i = 0; i < packed.length; i += 2) {
      const hi = DIGITS.indexOf(packed[i]);
      const lo = DIGITS.indexOf(packed[i + 1]);
      if (hi < 0 || lo < 0) return null;
      pts.push(Math.min(PAPER, hi * 32 + lo));
    }
    total += pts.length / 2;
    if (total > MAX_TOTAL_POINTS) return null;
    strokes.push({ color: color === null ? null : color.toLowerCase(), width, pts });
  }
  return { paper: paper.toLowerCase(), strokes };
}

// ── PNG の中の文字のかたまり（tEXt）

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

let crcTable: Uint32Array | null = null;
/** PNG のかたまりの確かめの数（CRC-32。PNG の仕様どおり） */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const isPng = (b: Uint8Array) => b.length > 20 && PNG_SIGNATURE.every((v, i) => b[i] === v);
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const typeAt = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

/** PNG のかたまりを順に見る。fn が true を返したら止める。形がおかしければ false を返す */
function walkChunks(png: Uint8Array, fn: (type: string, dataStart: number, length: number, chunkStart: number) => boolean | void): boolean {
  if (!isPng(png)) return false;
  let at = 8;
  // かたまりの数に上限（こわれたファイルで回り続けないように）
  for (let n = 0; n < 4096 && at + 12 <= png.length; n++) {
    const length = u32(png, at);
    const dataStart = at + 8;
    if (length > png.length || dataStart + length + 4 > png.length) return false;
    const type = typeAt(png, at + 4);
    if (fn(type, dataStart, length, at) === true) return true;
    if (type === "IEND") return true;
    at = dataStart + length + 4;
  }
  return false;
}

/**
 * PNG に、文字のかたまり（tEXt：鍵と文字）を足す（終わりの印 IEND の前）。text は ASCII の文字だけ。
 * PNG でない・終わりの印が見つからないときは null（もとの絵をそのまま使う）
 */
export function embedPngText(png: Uint8Array, keyword: string, text: string): Uint8Array | null {
  if (!/^[\x20-\x7e]{1,79}$/.test(keyword) || !/^[\x20-\x7e]*$/.test(text)) return null;
  let iend = -1;
  const ok = walkChunks(png, (type, _d, _l, chunkStart) => {
    if (type === "IEND") iend = chunkStart;
  });
  if (!ok || iend < 0) return null;
  const length = keyword.length + 1 + text.length;
  const chunk = new Uint8Array(12 + length);
  chunk[0] = (length >>> 24) & 0xff;
  chunk[1] = (length >>> 16) & 0xff;
  chunk[2] = (length >>> 8) & 0xff;
  chunk[3] = length & 0xff;
  chunk.set([0x74, 0x45, 0x58, 0x74], 4); // "tEXt"
  let at = 8;
  for (let i = 0; i < keyword.length; i++) chunk[at++] = keyword.charCodeAt(i);
  chunk[at++] = 0;
  for (let i = 0; i < text.length; i++) chunk[at++] = text.charCodeAt(i);
  const crc = crc32(chunk, 4, 8 + length);
  chunk[at++] = (crc >>> 24) & 0xff;
  chunk[at++] = (crc >>> 16) & 0xff;
  chunk[at++] = (crc >>> 8) & 0xff;
  chunk[at] = crc & 0xff;
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, iend), 0);
  out.set(chunk, iend);
  out.set(png.subarray(iend), iend + chunk.length);
  return out;
}

/** PNG の中の、鍵が keyword の文字（tEXt）を読む。なければ・大きすぎれば・確かめの数が合わなければ null */
export function readPngText(png: Uint8Array, keyword: string, maxLength = MAX_READ_TEXT): string | null {
  let found: string | null = null;
  walkChunks(png, (type, dataStart, length) => {
    if (type !== "tEXt" || length <= keyword.length + 1 || length - keyword.length - 1 > maxLength) return;
    for (let i = 0; i < keyword.length; i++) if (png[dataStart + i] !== keyword.charCodeAt(i)) return;
    if (png[dataStart + keyword.length] !== 0) return;
    // 確かめの数（種類の 4 文字と中身）が合うものだけ
    if (crc32(png, dataStart - 4, dataStart + length) !== u32(png, dataStart + length)) return;
    let text = "";
    const from = dataStart + keyword.length + 1;
    const to = dataStart + length;
    // 長い文字を 1 文字ずつ足すと遅いので、まとめて作る
    for (let i = from; i < to; i += 8192) text += String.fromCharCode(...png.subarray(i, Math.min(to, i + 8192)));
    found = text;
    return true;
  });
  return found;
}

/** 描いた絵（PNG）に線のデータを入れる。入らなければ（大きすぎる・PNG でない）もとのまま */
export function withStrokes(png: Uint8Array, strokes: Stroke[], paper: string): { bytes: Uint8Array; embedded: boolean } {
  const text = encodeStrokes(strokes, paper);
  const out = text ? embedPngText(png, STROKES_KEY, text) : null;
  return out ? { bytes: out, embedded: true } : { bytes: png, embedded: false };
}

/** 画像（PNG）から線のデータを読む */
export function strokesFromPng(png: Uint8Array): { paper: string; strokes: Stroke[] } | null {
  const text = readPngText(png, STROKES_KEY);
  return text ? decodeStrokes(text) : null;
}

// ── 再生

/** 再生の長さ（ms）：点が多いほど長く。短すぎず、長すぎず */
export function replayDuration(strokes: Stroke[]): number {
  const points = strokes.reduce((n, s) => n + s.pts.length / 2, 0);
  return Math.round(Math.min(12_000, Math.max(1500, points * 5 + strokes.length * 60)));
}

/**
 * 再生の進み（0〜1）のとき、どこまで描けているか。done：描き終えた線の数、partial：その次の線の、描けている点の数（0 なら、まだ）。
 * 線ごとの長さは点の数に比例させ、線と線のあいだに少しだけ間（線 1 本につき点 12 個ぶん）をあける
 */
export function replayFrame(strokes: Stroke[], progress: number): { done: number; partial: number } {
  if (!(progress > 0)) return { done: 0, partial: 0 };
  if (progress >= 1) return { done: strokes.length, partial: 0 };
  const GAP = 12;
  const weights = strokes.map((s) => s.pts.length / 2 + GAP);
  const total = weights.reduce((a, b) => a + b, 0);
  let at = progress * total;
  for (let i = 0; i < strokes.length; i++) {
    if (at < weights[i]) return { done: i, partial: Math.min(strokes[i].pts.length / 2, Math.max(1, Math.floor(at))) };
    at -= weights[i];
  }
  return { done: strokes.length, partial: 0 };
}
