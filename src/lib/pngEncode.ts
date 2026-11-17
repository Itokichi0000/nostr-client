// 色の表（パレット）つきの PNG を、部品を使わずに組み立てる（ドット絵の書き出し。components/draw/pixel）。
// iPhone・Android・Web のどこでも同じバイト列になる（canvas や端末の書き出しを通さないので、ぼやけない・色が変わらない）。
//
// 形：PNG の署名 → IHDR（8 ビット・色の表つき）→ PLTE → tRNS（透明な色があるとき）→ IDAT（zlib）→ IEND。
// 圧縮は deflate の「決まった符号（fixed Huffman）」だけを使う。同じ色の続き（1 つ前のバイトと同じ）と、
// 上の行と同じ行（1 行ぶん前と同じ）だけを探す。拡大したドット絵は同じ行・同じ色の続きばかりなので、これで数 KB になる。
// 画面の部品・@/ の値を import しない（tests/unit/pngEncode.test.ts が Node の zlib で開いて確かめる）

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32（PNG のかたまりの確かめ） */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Adler-32（zlib の確かめ） */
export function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; ) {
    // 5552 バイトまでは、あふれずに足せる
    const stop = Math.min(bytes.length, i + 5552);
    for (; i < stop; i++) {
      a += bytes[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** ビットを下の桁から詰めていく入れもの（deflate の並び） */
class BitWriter {
  private out: number[] = [];
  private acc = 0;
  private n = 0;
  /** 下の桁から n ビット書く（長さ・距離の「余りのビット」） */
  bits(value: number, n: number) {
    this.acc |= value << this.n;
    this.n += n;
    while (this.n >= 8) {
      this.out.push(this.acc & 0xff);
      this.acc >>>= 8;
      this.n -= 8;
    }
  }
  /** 符号を書く（符号は上の桁から並べる決まりなので、逆さにして書く） */
  code(code: number, n: number) {
    let rev = 0;
    for (let i = 0; i < n; i++) rev |= ((code >> i) & 1) << (n - 1 - i);
    this.bits(rev, n);
  }
  finish(): number[] {
    if (this.n > 0) this.out.push(this.acc & 0xff);
    this.acc = 0;
    this.n = 0;
    return this.out;
  }
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

/** 文字・長さの符号（決まった符号の表。RFC 1951 3.2.6） */
function litLen(w: BitWriter, sym: number) {
  if (sym < 144) w.code(0x30 + sym, 8);
  else if (sym < 256) w.code(0x190 + (sym - 144), 9);
  else if (sym < 280) w.code(sym - 256, 7);
  else w.code(0xc0 + (sym - 280), 8);
}

/** 表の中で、value 以下のいちばん大きい base の位置 */
function slot(base: number[], value: number): number {
  let i = base.length - 1;
  while (base[i] > value) i--;
  return i;
}

/** いちばん長く戻れる距離（deflate の窓） */
const MAX_DIST = 32768;
const MAX_LEN = 258;

/**
 * deflate（決まった符号・1 つのかたまり）。dists：「これだけ前と同じ」を探す距離（1 = 同じバイトの続き、行の長さ = 上の行と同じ）。
 * 距離を渡さなければ、圧縮せずに符号だけに置き換える
 */
export function deflateFixed(data: Uint8Array, dists: number[] = [1]): Uint8Array {
  const w = new BitWriter();
  // 最後のかたまり（BFINAL = 1）・決まった符号（BTYPE = 01）
  w.bits(1, 1);
  w.bits(1, 2);
  const cands = dists.filter((d) => Number.isInteger(d) && d >= 1 && d <= MAX_DIST);
  const n = data.length;
  let i = 0;
  while (i < n) {
    let best = 0;
    let bestDist = 0;
    for (const d of cands) {
      if (d > i) continue;
      const max = Math.min(MAX_LEN, n - i);
      let len = 0;
      while (len < max && data[i + len] === data[i + len - d]) len++;
      if (len > best) {
        best = len;
        bestDist = d;
      }
    }
    if (best >= 3) {
      const ls = slot(LEN_BASE, best);
      litLen(w, 257 + ls);
      if (LEN_EXTRA[ls]) w.bits(best - LEN_BASE[ls], LEN_EXTRA[ls]);
      const ds = slot(DIST_BASE, bestDist);
      w.code(ds, 5);
      if (DIST_EXTRA[ds]) w.bits(bestDist - DIST_BASE[ds], DIST_EXTRA[ds]);
      i += best;
    } else {
      litLen(w, data[i]);
      i += 1;
    }
  }
  // かたまりの終わり
  litLen(w, 256);
  return Uint8Array.from(w.finish());
}

/** zlib の形（2 バイトの頭 ＋ deflate ＋ Adler-32） */
export function zlibFixed(data: Uint8Array, dists?: number[]): Uint8Array {
  const body = deflateFixed(data, dists);
  const out = new Uint8Array(body.length + 6);
  // 0x78 0x01：deflate・窓 32K・圧縮の強さ「いちばん速い」（(0x78 * 256 + 0x01) は 31 で割り切れる）
  out[0] = 0x78;
  out[1] = 0x01;
  out.set(body, 2);
  const sum = adler32(data);
  out[out.length - 4] = sum >>> 24;
  out[out.length - 3] = (sum >>> 16) & 0xff;
  out[out.length - 2] = (sum >>> 8) & 0xff;
  out[out.length - 1] = sum & 0xff;
  return out;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const len = data.length;
  out[0] = len >>> 24;
  out[1] = (len >>> 16) & 0xff;
  out[2] = (len >>> 8) & 0xff;
  out[3] = len & 0xff;
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out, 4, 8 + len);
  out[8 + len] = crc >>> 24;
  out[9 + len] = (crc >>> 16) & 0xff;
  out[10 + len] = (crc >>> 8) & 0xff;
  out[11 + len] = crc & 0xff;
  return out;
}

/** 色の表の 1 色（赤・緑・青・不透明さ。どれも 0〜255） */
export type Rgba = readonly [number, number, number, number];

/** PNG の幅・高さの上限（ドット絵の書き出しは 512。大きすぎる絵で固まらないように） */
export const MAX_PNG_EDGE = 4096;

/**
 * 色の表つきの PNG を作る。pixels：左上から右へ、1 点 1 バイト（色の表の番号）。palette：256 色まで。
 * 形のおかしいもの（大きさが合わない・表にない番号）は投げる
 */
export function encodeIndexedPng(width: number, height: number, pixels: Uint8Array, palette: readonly Rgba[]): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_PNG_EDGE || height > MAX_PNG_EDGE) throw new Error("png: bad size");
  if (pixels.length !== width * height) throw new Error("png: pixels do not match the size");
  if (palette.length < 1 || palette.length > 256) throw new Error("png: bad palette");
  for (let i = 0; i < pixels.length; i++) if (pixels[i] >= palette.length) throw new Error("png: color index out of the palette");

  const ihdr = new Uint8Array(13);
  ihdr[0] = width >>> 24;
  ihdr[1] = (width >>> 16) & 0xff;
  ihdr[2] = (width >>> 8) & 0xff;
  ihdr[3] = width & 0xff;
  ihdr[4] = height >>> 24;
  ihdr[5] = (height >>> 16) & 0xff;
  ihdr[6] = (height >>> 8) & 0xff;
  ihdr[7] = height & 0xff;
  // 8 ビット・色の表つき（3）・圧縮 0・フィルタ 0・インターレースなし
  ihdr[8] = 8;
  ihdr[9] = 3;

  const plte = new Uint8Array(palette.length * 3);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  palette.forEach((c, i) => {
    plte[i * 3] = clamp(c[0]);
    plte[i * 3 + 1] = clamp(c[1]);
    plte[i * 3 + 2] = clamp(c[2]);
  });
  // 透明さは、透けている色のある最後の番号まで書けばよい
  let lastClear = -1;
  palette.forEach((c, i) => {
    if (clamp(c[3]) < 255) lastClear = i;
  });
  const trns = lastClear >= 0 ? Uint8Array.from(palette.slice(0, lastClear + 1).map((c) => clamp(c[3]))) : null;

  // 行ごとに、頭にフィルタの種類（0 = なし）を付ける
  const stride = width + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) raw.set(pixels.subarray(y * width, (y + 1) * width), y * stride + 1);
  const idat = zlibFixed(raw, [1, stride]);

  const parts = [Uint8Array.from(SIGNATURE), chunk("IHDR", ihdr), chunk("PLTE", plte), ...(trns ? [chunk("tRNS", trns)] : []), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** バイト列を base64 にする（btoa のない環境でも同じ結果になるように、自分で並べる） */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? B64[c & 63] : "=";
  }
  return out;
}
