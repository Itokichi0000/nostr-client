// 落書きの線（ストローク）を、小さな文字列にする・戻す（画面の部品もライブラリも持たない。Node のテストからも読む）。
// 形の決まりは docs/doodle.md。点は紙の上の整数の位置にそろえ（量子化）、まっすぐな部分の点を間引き、
// 前の点との差を可変長の整数にして base64url にする。大きすぎるときは間引きを強め、それでも入らなければ null（画像だけを投稿する）
//
// 他人が書いたデータを読む側（decodeDoodle）は、形・数・長さを全部確かめる（壊れたデータ・巨大なデータで止まらないように）

/** 1 本の線。color が null なら消しゴム。t：描きはじめ（最初の線からのミリ秒）、d：描くのにかかったミリ秒 */
export type Stroke = { pts: number[]; color: string | null; width: number; t?: number; d?: number };

/**
 * 線の下に敷いたもの（落書きリプライ）。
 * image：元の投稿の画像。card：テキストだけの投稿をカードにしたもの（再生のときに同じカードを描けるよう、並べた行ごと持つ）
 */
export type DoodleBase =
  | { t: "image"; url: string; x?: string }
  | { t: "card"; name: string; date: string; lines: string[]; tint: string };

/**
 * 落書き 1 枚。w・h：紙の大きさ（長い辺が 1000）。bg：紙の色（null なら透明＝下に敷いたものの上に描いた・スタンプ）。
 * bg が色のとき、消しゴムの線は紙の色で塗る。null のとき、消しゴムの線はそれより前の線を本当に消す
 */
export type DoodleDoc = { v: 1; w: number; h: number; bg: string | null; base?: DoodleBase; strokes: Stroke[] };

/** 形の版 */
export const DOODLE_VERSION = 1;
/** 紙の辺の上限（読むとき） */
export const MAX_SIDE = 2000;
/** 線の数・1 本の点の数・全部の点の数の上限（読むとき） */
export const MAX_STROKES = 600;
export const MAX_POINTS = 4000;
export const MAX_TOTAL_POINTS = 60_000;
/** 読む文字列の長さの上限（これより長いものは開かない） */
export const MAX_DECODE_CHARS = 96_000;
/**
 * 書き出す文字列の大きさの上限（バイト）。リモート署名（NIP-46）は中身を NIP-44 で包むので 65,535 バイトまで、
 * 64KB で断るリレーもある。イベントの外側（タグ・署名・JSON の飾り）のぶんを見て、中身は 40KB まで
 */
export const DOODLE_MAX_BYTES = 40_000;
/** 間引きの強さ（紙の上の長さ）。入らなければ順に強める */
export const SIMPLIFY_STEPS = [1.2, 2.5, 4, 7] as const;

const COLOR = /^#[0-9a-f]{6}$/;
const HEX64 = /^[0-9a-f]{64}$/;

// ---- 点の間引き（Ramer–Douglas–Peucker）----

/**
 * まっすぐな部分の点を間引く。eps：元の線からこれより離れない（紙の上の長さ）。端の 2 点は必ず残す。
 * 再帰にしない（長い線で深くならないように、区間を積んで回す）
 */
export function simplify(pts: number[], eps: number): number[] {
  const n = pts.length >> 1;
  if (n <= 2 || eps <= 0) return pts.slice(0, n * 2);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: number[] = [0, n - 1];
  const e2 = eps * eps;
  while (stack.length > 0) {
    const b = stack.pop() as number;
    const a = stack.pop() as number;
    if (b - a < 2) continue;
    const ax = pts[a * 2];
    const ay = pts[a * 2 + 1];
    const dx = pts[b * 2] - ax;
    const dy = pts[b * 2 + 1] - ay;
    const len2 = dx * dx + dy * dy;
    let far = -1;
    let farD = e2;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i * 2] - ax;
      const py = pts[i * 2 + 1] - ay;
      let d2: number;
      if (len2 === 0) d2 = px * px + py * py;
      else {
        // 線分 a–b までの距離（線分の外に出たら、近い端までの距離）
        const u = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const qx = px - u * dx;
        const qy = py - u * dy;
        d2 = qx * qx + qy * qy;
      }
      if (d2 > farD) {
        farD = d2;
        far = i;
      }
    }
    if (far < 0) continue;
    keep[far] = 1;
    stack.push(a, far, far, b);
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1]);
  return out;
}

/** 点を紙の上の整数の位置にそろえる（紙の外は端に寄せる）。同じ位置が続いたら 1 つにする */
export function quantize(pts: number[], w: number, h: number): number[] {
  const out: number[] = [];
  const n = pts.length >> 1;
  for (let i = 0; i < n; i++) {
    const x = Math.max(0, Math.min(w, Math.round(pts[i * 2])));
    const y = Math.max(0, Math.min(h, Math.round(pts[i * 2 + 1])));
    const m = out.length;
    if (m >= 2 && out[m - 2] === x && out[m - 1] === y) continue;
    out.push(x, y);
  }
  return out;
}

// ---- 点の並び ⇄ 文字列 ----

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64_INDEX: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_INDEX[B64[i]] = i;

/** バイトの並びを base64url（= なし）にする */
export function toBase64Url(bytes: number[] | Uint8Array): string {
  let out = "";
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const a = bytes[i];
    const b = i + 1 < n ? bytes[i + 1] : 0;
    const c = i + 2 < n ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    if (i + 1 < n) out += B64[((b & 15) << 2) | (c >> 6)];
    if (i + 2 < n) out += B64[c & 63];
  }
  return out;
}

/** base64url をバイトの並びに戻す。読めない文字があれば null */
export function fromBase64Url(text: string): number[] | null {
  const n = text.length;
  if (n % 4 === 1) return null;
  const out: number[] = [];
  for (let i = 0; i < n; i += 4) {
    const a = B64_INDEX[text[i]];
    const b = B64_INDEX[text[i + 1]];
    if (a === undefined || b === undefined) return null;
    out.push((a << 2) | (b >> 4));
    if (i + 2 < n) {
      const c = B64_INDEX[text[i + 2]];
      if (c === undefined) return null;
      out.push(((b & 15) << 4) | (c >> 2));
      if (i + 3 < n) {
        const d = B64_INDEX[text[i + 3]];
        if (d === undefined) return null;
        out.push(((c & 3) << 6) | d);
      }
    }
  }
  return out;
}

/**
 * 整数の点の並び（x0, y0, x1, y1, …）を文字列にする。前の点との差（最初は 0, 0 からの差）を、
 * 符号を下の桁にたたんで（zigzag）、7 ビットずつの可変長の整数にする
 */
export function encodePoints(pts: number[]): string {
  const bytes: number[] = [];
  let px = 0;
  let py = 0;
  const n = pts.length >> 1;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2];
    const y = pts[i * 2 + 1];
    for (const delta of [x - px, y - py]) {
      let v = delta < 0 ? -delta * 2 - 1 : delta * 2;
      while (v >= 0x80) {
        bytes.push((v & 0x7f) | 0x80);
        v = Math.floor(v / 128);
      }
      bytes.push(v);
    }
    px = x;
    py = y;
  }
  return toBase64Url(bytes);
}

/** encodePoints の逆。形が壊れている・点が多すぎる・紙の外に出るものは null */
export function decodePoints(text: string, w: number, h: number, maxPoints = MAX_POINTS): number[] | null {
  if (typeof text !== "string" || text.length > maxPoints * 8) return null;
  const bytes = fromBase64Url(text);
  if (!bytes) return null;
  const out: number[] = [];
  let px = 0;
  let py = 0;
  let i = 0;
  const read = (): number | null => {
    let v = 0;
    let mul = 1;
    for (let k = 0; k < 4; k++) {
      if (i >= bytes.length) return null;
      const b = bytes[i++];
      v += (b & 0x7f) * mul;
      if (b < 0x80) return v % 2 === 1 ? -(v + 1) / 2 : v / 2;
      mul *= 128;
    }
    return null;
  };
  while (i < bytes.length) {
    const dx = read();
    const dy = read();
    if (dx === null || dy === null) return null;
    px += dx;
    py += dy;
    if (px < 0 || py < 0 || px > w || py > h) return null;
    out.push(px, py);
    if (out.length / 2 > maxPoints) return null;
  }
  return out;
}

// ---- 落書き 1 枚 ⇄ 文字列 ----

/** UTF-8 にしたときのバイト数 */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) {
      n += 4;
      i += 1;
    } else n += 3;
  }
  return n;
}

const int = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);

/** 敷いたものの形を確かめる（他人が書いたもの。読めなければ null） */
export function cleanBase(v: unknown): DoodleBase | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.t === "image") {
    const url = str(o.url, 500);
    if (!url || !/^https?:\/\//i.test(url)) return null;
    const x = typeof o.x === "string" && HEX64.test(o.x) ? o.x : undefined;
    return x ? { t: "image", url, x } : { t: "image", url };
  }
  if (o.t === "card") {
    const name = str(o.name, 80);
    const date = str(o.date, 40);
    const tint = typeof o.tint === "string" && COLOR.test(o.tint) ? o.tint : null;
    if (name === null || date === null || !tint || !Array.isArray(o.lines) || o.lines.length > 14) return null;
    const lines: string[] = [];
    for (const l of o.lines) {
      const line = str(l, 80);
      if (line === null) return null;
      lines.push(line);
    }
    return { t: "card", name, date, lines, tint };
  }
  return null;
}

function pack(doc: DoodleDoc, eps: number): string {
  const s: unknown[] = [];
  const t0 = doc.strokes.length > 0 ? (doc.strokes[0].t ?? 0) : 0;
  for (const st of doc.strokes) {
    const pts = quantize(simplify(st.pts, eps), doc.w, doc.h);
    if (pts.length < 2) continue;
    s.push([st.color ?? "", Math.max(1, Math.min(200, Math.round(st.width))), Math.max(0, Math.round((st.t ?? 0) - t0)), Math.max(0, Math.round(st.d ?? 0)), encodePoints(pts)]);
  }
  const out: Record<string, unknown> = { v: DOODLE_VERSION, w: doc.w, h: doc.h, bg: doc.bg };
  if (doc.base) out.base = doc.base;
  out.s = s;
  return JSON.stringify(out);
}

/**
 * 落書きを文字列にする。maxBytes に入るまで間引きを強め、入らなければ null（線のデータを付けずに、画像だけ投稿する）。
 * 線が 1 本もないときも null。steps：間引きの強さの並び（端末に残す描きかけは、間引かない 0 から始める）
 */
export function encodeDoodle(doc: DoodleDoc, maxBytes = DOODLE_MAX_BYTES, steps: readonly number[] = SIMPLIFY_STEPS): string | null {
  if (doc.strokes.length === 0 || doc.strokes.length > MAX_STROKES) return null;
  for (const eps of steps) {
    const text = pack(doc, eps);
    if (utf8Length(text) <= maxBytes) return text;
  }
  return null;
}

/** encodeDoodle の逆（他人が書いたものを読む）。形・数・長さを確かめ、ひとつでもおかしければ null */
export function decodeDoodle(content: string, maxChars = MAX_DECODE_CHARS): DoodleDoc | null {
  if (typeof content !== "string" || content.length === 0 || content.length > maxChars) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== DOODLE_VERSION) return null;
  const w = int(o.w, 1, MAX_SIDE);
  const h = int(o.h, 1, MAX_SIDE);
  if (w === null || h === null) return null;
  const bg = o.bg === null ? null : typeof o.bg === "string" && COLOR.test(o.bg) ? o.bg : undefined;
  if (bg === undefined) return null;
  let base: DoodleBase | undefined;
  if (o.base !== undefined) {
    const b = cleanBase(o.base);
    if (!b) return null;
    base = b;
  }
  if (!Array.isArray(o.s) || o.s.length === 0 || o.s.length > MAX_STROKES) return null;
  const strokes: Stroke[] = [];
  let total = 0;
  for (const item of o.s) {
    if (!Array.isArray(item) || item.length !== 5) return null;
    const [c, wd, t, d, p] = item as unknown[];
    const color = c === "" ? null : typeof c === "string" && COLOR.test(c) ? c : undefined;
    const width = int(wd, 1, 200);
    const at = int(t, 0, 86_400_000);
    const dur = int(d, 0, 3_600_000);
    if (color === undefined || width === null || at === null || dur === null || typeof p !== "string") return null;
    const pts = decodePoints(p, w, h);
    if (!pts || pts.length < 2) return null;
    total += pts.length / 2;
    if (total > MAX_TOTAL_POINTS) return null;
    strokes.push({ pts, color, width, t: at, d: dur });
  }
  return base ? { v: 1, w, h, bg, base, strokes } : { v: 1, w, h, bg, strokes };
}

// ---- 再生の時間割 ----

/** 再生の長さ（ミリ秒）の下限・上限 */
export const REPLAY_MIN_MS = 1500;
export const REPLAY_MAX_MS = 6000;

/** 線の長さ（紙の上） */
export function strokeLength(pts: number[]): number {
  let len = 0;
  for (let i = 2; i + 1 < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  return len;
}

/**
 * 描いた順に再生する時間割。実際にかかった時間のままではなく、数秒に縮める：
 * 1 本ごとの持ち時間は、描くのにかかった時間（わからなければ線の長さ）に合わせ、線と線のあいだの休みは短くそろえる。
 * 返すのは、線ごとの始まりと終わり（ミリ秒）と全体の長さ
 */
export function replayPlan(strokes: Stroke[]): { spans: { start: number; end: number }[]; total: number } {
  if (strokes.length === 0) return { spans: [], total: 0 };
  // 1 本の重み：描いた時間（80ms〜4 秒にならす）。時間がなければ長さから（紙の上の 1000 を 1 秒として）
  const weights = strokes.map((s) => Math.max(80, Math.min(4000, s.d && s.d > 0 ? s.d : strokeLength(s.pts))));
  const gap = 90;
  const raw = weights.reduce((a, b) => a + b, 0) + gap * (strokes.length - 1);
  const total = Math.max(REPLAY_MIN_MS, Math.min(REPLAY_MAX_MS, raw * 0.45));
  const scale = total / raw;
  const spans: { start: number; end: number }[] = [];
  let at = 0;
  for (const wgt of weights) {
    const start = at;
    const end = start + wgt * scale;
    spans.push({ start, end });
    at = end + gap * scale;
  }
  return { spans, total };
}

/** 再生の途中の線：時刻 ms のときに、線 i の点をどこまで出すか（0 なら出さない。点の数で返す） */
export function pointsShown(stroke: Stroke, span: { start: number; end: number }, ms: number): number {
  const n = stroke.pts.length >> 1;
  if (ms <= span.start) return 0;
  if (ms >= span.end) return n;
  return Math.max(1, Math.min(n, Math.ceil(((ms - span.start) / (span.end - span.start)) * n)));
}
