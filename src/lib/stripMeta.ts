// 写真・動画を送る前に、中に入っている情報（撮った場所＝GPS・機種・日時・コメントなど）を、バイトのまま取り除く。
// 描き直し（canvas・expo-image-manipulator）ができなかったとき（ブラウザが HEIC を開けない、小さな写真は描き直さない、など）でも、
// 撮った場所が公開のサーバーに出ないようにする最後の守り。取り除き方がわからない形・壊れたファイルは、送らずに断る（MetadataStripError）。
// 画面の部品を持たない（Node のテストからも読む）
//   ・JPEG：APP1（EXIF・XMP）・APP3〜APP13（APP13 は IPTC）・APP15・コメントを捨てる。APP2 は色（ICC）だけ、APP0・APP14 は残す。
//     EXIF の向き（Orientation）だけは、向きの情報だけの小さな EXIF に作り直して残す（消すと写真が横を向く）。
//     画像の終わり（EOI）のあとに付いたもの（iPhone の 2 枚目の画像など）も捨てる
//   ・PNG：絵に要るかたまりだけ残す（eXIf・tEXt・iTXt・zTXt・tIME などは捨てる）
//   ・GIF：コメントと、くり返し（NETSCAPE2.0 など）以外のアプリの拡張（XMP など）を捨てる
//   ・WebP：EXIF・XMP のかたまりを捨てる
//   ・MP4・MOV：udta・meta の箱（撮った場所 ©xyz・機種など）を、大きさを変えずに free の箱にして中を 0 で埋める
//     （大きさを変えると、動画の中の位置の表を直さなければならないので、変えない）
//   ・HEIC・HEIF・AVIF：バイトのままでは取り除けないので断る（描き直せたときは、ここに来る前に JPEG になっている）

export class MetadataStripError extends Error {
  /** unsupported：取り除き方がわからない形。broken：ファイルが壊れていて読めない */
  readonly kind: "unsupported" | "broken";
  constructor(kind: "unsupported" | "broken") {
    super(kind);
    this.kind = kind;
  }
}

const broken = () => new MetadataStripError("broken");

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const u32le = (b: Uint8Array, at: number) => b[at] + (b[at + 1] << 8) + (b[at + 2] << 16) + ((b[at + 3] << 24) >>> 0);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** 中身の頭のバイトから、ファイルの形を見分ける（拡張子・種類の名前はうそのこともある） */
export function sniffFormat(b: Uint8Array): "jpeg" | "png" | "gif" | "webp" | "isobmff" | "webm" | "bmp" | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG" && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length >= 6 && (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a")) return "gif";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (b.length >= 12 && ascii(b, 4, 4) === "ftyp") return "isobmff";
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return "bmp";
  return null;
}

/** 写真（HEIF の仲間）の印。これが ftyp に書いてあるものは動画ではない */
const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1", "avif", "avis", "avio", "miaf"]);

/**
 * 送る前に、中の情報を取り除いたバイト列を返す（変えるところがなければ、もとの配列をそのまま返す）。
 * 写真・動画でないもの（種類が image/・video/ でなく、形も見分けられないもの）は、そのまま返す。
 * 取り除けない形・壊れたファイルは MetadataStripError（送らない）
 */
export function stripMetadata(bytes: Uint8Array, mime: string): Uint8Array {
  const kind = sniffFormat(bytes);
  const m = mime.toLowerCase();
  switch (kind) {
    case "jpeg":
      return stripJpeg(bytes);
    case "png":
      return stripPng(bytes);
    case "gif":
      return stripGif(bytes);
    case "webp":
      return stripWebp(bytes);
    case "isobmff": {
      if (m.startsWith("image/") || HEIF_BRANDS.has(ascii(bytes, 8, 4))) throw new MetadataStripError("unsupported");
      return stripIsoBmff(bytes);
    }
    // WebM（Matroska）は撮った場所を書かない。BMP は情報を持てない
    case "webm":
    case "bmp":
      return bytes;
  }
  // SVG は文字の絵（カメラの情報は入らない）
  if (m === "image/svg+xml") return bytes;
  if (m.startsWith("image/") || m.startsWith("video/")) throw new MetadataStripError("unsupported");
  return bytes;
}

// ─── JPEG ───

/** EXIF（APP1 の中身）から向き（Orientation、1〜8）を読む。なければ 0 */
function exifOrientation(seg: Uint8Array): number {
  if (seg.length < 14 || ascii(seg, 0, 6) !== "Exif\0\0") return 0;
  const tiff = 6;
  const le = seg[tiff] === 0x49 && seg[tiff + 1] === 0x49;
  if (!le && !(seg[tiff] === 0x4d && seg[tiff + 1] === 0x4d)) return 0;
  const r16 = (at: number) => (at + 2 <= seg.length ? (le ? seg[at] | (seg[at + 1] << 8) : u16be(seg, at)) : -1);
  const r32 = (at: number) => (at + 4 <= seg.length ? (le ? u32le(seg, at) : u32be(seg, at)) : -1);
  const ifd = r32(tiff + 4);
  if (ifd < 8) return 0;
  const count = r16(tiff + ifd);
  for (let i = 0; i < count && i < 512; i++) {
    const e = tiff + ifd + 2 + i * 12;
    if (e + 12 > seg.length) return 0;
    if (r16(e) === 0x0112 && r16(e + 2) === 3) {
      const v = r16(e + 8);
      return v >= 1 && v <= 8 ? v : 0;
    }
  }
  return 0;
}

/** 向きだけを持つ APP1（EXIF）の区切り（マーカーから） */
function orientationOnlyApp1(orientation: number): Uint8Array {
  // "Exif\0\0"・ビッグエンディアンの TIFF（IFD0 は 8 から）・項目 1 つ（Orientation、SHORT が 1 つ）・次の IFD はない
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const len = body.length + 2;
  return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...body]);
}

function stripJpeg(b: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [b.subarray(0, 2)];
  let at = 2;
  let orientationDone = false;
  for (;;) {
    if (at >= b.length || b[at] !== 0xff) throw broken();
    // 区切りの前の詰め物（0xFF が続く）は飛ばす
    let mk = at + 1;
    while (mk < b.length && b[mk] === 0xff) mk++;
    if (mk >= b.length) throw broken();
    const marker = b[mk];
    const start = mk - 1;
    if (marker === 0xd9) {
      // 画像の終わり。そのあとに付いたもの（2 枚目の画像・ほかのアプリの情報）は捨てる
      out.push(b.subarray(start, mk + 1));
      return concat(out);
    }
    // 長さを持たない区切り（RST・TEM）
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.push(b.subarray(start, mk + 1));
      at = mk + 1;
      continue;
    }
    if (marker === 0x00 || marker === 0xd8 || mk + 3 > b.length) throw broken();
    const len = u16be(b, mk + 1);
    const end = mk + 1 + len;
    if (len < 2 || end > b.length) throw broken();
    const payload = b.subarray(mk + 3, end);
    const seg = b.subarray(start, end);
    if (marker === 0xda) {
      // 画像のデータ（SOS）。次の区切り（0xFF のあとが 0・RST・0xFF でないもの）まで、そのまま写す
      let p = end;
      while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0 && b[p + 1] !== 0xff && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p++;
      if (p + 1 >= b.length) throw broken();
      out.push(b.subarray(start, p));
      at = p;
      continue;
    }
    if (marker === 0xe1) {
      // EXIF・XMP は捨てる。向きだけは残す（最初の EXIF だけ）
      if (!orientationDone) {
        const o = exifOrientation(payload);
        if (o > 1) {
          out.push(orientationOnlyApp1(o));
          orientationDone = true;
        }
      }
    } else if (marker === 0xe2) {
      // APP2 は色の情報（ICC_PROFILE）だけ残す（MPF などの 2 枚目の画像の目次は捨てる）
      if (payload.length >= 12 && ascii(payload, 0, 12) === "ICC_PROFILE\0") out.push(seg);
    } else if (!((marker >= 0xe3 && marker <= 0xed) || marker === 0xef || marker === 0xfe)) {
      // APP3〜APP13（IPTC など）・APP15・コメントは捨て、ほかは残す
      out.push(seg);
    }
    at = end;
  }
}

// ─── PNG ───

/** 残す PNG のかたまり（絵を出すのに要るもの。大文字で始まるもの＝欠かせないものは、知らなくても残す） */
const PNG_KEEP = new Set(["tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "pHYs", "hIST", "sPLT", "acTL", "fcTL", "fdAT", "cICP", "mDCv", "cLLi"]);

function stripPng(b: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [b.subarray(0, 8)];
  let at = 8;
  let changed = false;
  for (;;) {
    if (at + 12 > b.length) throw broken();
    const len = u32be(b, at);
    const type = ascii(b, at + 4, 4);
    const end = at + 12 + len;
    if (end > b.length || !/^[A-Za-z]{4}$/.test(type)) throw broken();
    const critical = type[0] >= "A" && type[0] <= "Z";
    if (critical || PNG_KEEP.has(type)) out.push(b.subarray(at, end));
    else changed = true;
    at = end;
    if (type === "IEND") {
      if (at < b.length) changed = true;
      return changed ? concat(out) : b;
    }
  }
}

// ─── GIF ───

function stripGif(b: Uint8Array): Uint8Array {
  if (b.length < 13) throw broken();
  const flags = b[10];
  let at = 13 + (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
  if (at > b.length) throw broken();
  const out: Uint8Array[] = [b.subarray(0, at)];
  let changed = false;
  /** p から続く小さなかたまり（長さ・中身。長さ 0 で終わり）の終わり */
  const subBlocksEnd = (p: number) => {
    for (;;) {
      if (p >= b.length) throw broken();
      const n = b[p];
      p += 1 + n;
      if (n === 0) return p;
    }
  };
  for (;;) {
    if (at >= b.length) throw broken();
    const kind = b[at];
    if (kind === 0x3b) {
      out.push(b.subarray(at, at + 1));
      if (at + 1 < b.length) changed = true;
      return changed ? concat(out) : b;
    }
    if (kind === 0x2c) {
      if (at + 10 > b.length) throw broken();
      const f = b[at + 9];
      // 色の表のあと、LZW の最小の符号の長さ（1 バイト）、そのあとが絵のデータ
      const p = subBlocksEnd(at + 10 + (f & 0x80 ? 3 * (1 << ((f & 7) + 1)) : 0) + 1);
      out.push(b.subarray(at, p));
      at = p;
      continue;
    }
    if (kind !== 0x21 || at + 2 > b.length) throw broken();
    const label = b[at + 1];
    const end = subBlocksEnd(at + 2);
    // 絵の動きの情報・文字の絵は残す。アプリの拡張は、くり返しの回数（NETSCAPE2.0 など）だけ残す（XMP などは捨てる）
    let keep = label === 0xf9 || label === 0x01;
    if (label === 0xff && b[at + 2] === 11 && at + 14 <= b.length) {
      const id = ascii(b, at + 3, 11);
      keep = id === "NETSCAPE2.0" || id === "ANIMEXTS1.0";
    }
    if (keep) out.push(b.subarray(at, end));
    else changed = true;
    at = end;
  }
}

// ─── WebP ───

const WEBP_KEEP = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);

function stripWebp(b: Uint8Array): Uint8Array {
  const total = 8 + u32le(b, 4);
  if (total > b.length || total < 12) throw broken();
  const out: Uint8Array[] = [];
  let at = 12;
  let changed = total < b.length;
  while (at < total) {
    if (at + 8 > total) throw broken();
    const type = ascii(b, at, 4);
    const len = u32le(b, at + 4);
    if (at + 8 + len > total) throw broken();
    const end = Math.min(total, at + 8 + len + (len & 1));
    if (WEBP_KEEP.has(type)) {
      let chunk = b.subarray(at, end);
      if (type === "VP8X" && len >= 1 && chunk[8] & 0x0c) {
        // EXIF（0x08）・XMP（0x04）があるという印を消す
        chunk = chunk.slice();
        chunk[8] &= ~0x0c;
        changed = true;
      }
      out.push(chunk);
    } else {
      changed = true;
    }
    at = end;
  }
  if (!changed) return b;
  const body = concat(out);
  const size = body.length + 4;
  const head = new Uint8Array(12);
  head.set(b.subarray(0, 4), 0);
  head.set([size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff], 4);
  head.set(b.subarray(8, 12), 8);
  return concat([head, body]);
}

// ─── MP4・MOV（ISO BMFF） ───

// 消すもの：udta・meta（moov・trak・moof・traf の中も）、uuid の箱（XMP・カメラの会社ごとの情報。どこにあっても）。
// 映像（vide）・音（soun）でない track（GoPro の GPS の gpmd、iPhone の場所の mdta・mebx など、時刻ごとの情報の track）は、
// 中身（mdat の中のサンプル）が場所そのものなので、箱を消すだけでは取り除けない。そういう track のあるファイルは送らない
// （unsupported。2026-11-27 の点検。前は udta・meta と XMP の uuid だけを消し、場所の track はそのまま送っていた）。
// 分けて書いた形（fragmented MP4。moof）も、moof・traf の中の udta・meta・uuid を消す（track の種類は moov で見る）

/** 中身を残してよい track の種類（hdlr の handler_type） */
const KEEP_HANDLERS = new Set(["vide", "soun"]);

function stripIsoBmff(b: Uint8Array): Uint8Array {
  /** free にする箱（箱の名前の位置と、中身の始まり・終わり） */
  const wipe: { type: number; from: number; to: number }[] = [];
  /** 箱の並び（from〜to）から、名前が type の最初の箱の中身の範囲 */
  const child = (from: number, to: number, type: string): { from: number; to: number } | null => {
    let at = from;
    while (at + 8 <= to) {
      let size = u32be(b, at);
      let header = 8;
      if (size === 1) {
        if (at + 16 > to) throw broken();
        size = u32be(b, at + 8) * 2 ** 32 + u32be(b, at + 12);
        header = 16;
      } else if (size === 0) {
        size = to - at;
      }
      if (size < header || at + size > to) throw broken();
      if (ascii(b, at + 4, 4) === type) return { from: at + header, to: at + size };
      at += size;
    }
    return null;
  };
  /** track の種類（trak → mdia → hdlr の handler_type）。読めなければ null */
  const handlerOf = (from: number, to: number): string | null => {
    const mdia = child(from, to, "mdia");
    const hdlr = mdia && child(mdia.from, mdia.to, "hdlr");
    // hdlr：version・flags（4）、pre_defined（4）、handler_type（4）
    return hdlr && hdlr.to - hdlr.from >= 12 ? ascii(b, hdlr.from + 8, 4) : null;
  };
  /** 中を見る箱（親の名前 → 子の名前） */
  const DIVE: Record<string, string> = { "": "moov moof", moov: "trak", moof: "traf" };
  const walk = (from: number, to: number, depth: number, parent = "") => {
    let at = from;
    while (at < to) {
      if (at + 8 > to) throw broken();
      let size = u32be(b, at);
      const type = ascii(b, at + 4, 4);
      let header = 8;
      if (size === 1) {
        if (at + 16 > to) throw broken();
        size = u32be(b, at + 8) * 2 ** 32 + u32be(b, at + 12);
        header = 16;
      } else if (size === 0) {
        size = to - at;
      }
      if (size < header || at + size > to) throw broken();
      const end = at + size;
      if (type === "udta" || type === "meta" || type === "uuid") {
        // uuid：XMP（be7acfcb…）・カメラの会社ごとの情報。どれも映像・音を読むのには要らない
        wipe.push({ type: at + 4, from: at + header, to: end });
      } else if (depth <= 1 && (DIVE[parent] ?? "").split(" ").includes(type)) {
        if (type === "trak") {
          const handler = handlerOf(at + header, end);
          if (!handler || !KEEP_HANDLERS.has(handler)) throw new MetadataStripError("unsupported");
        }
        walk(at + header, end, depth + 1, type);
      }
      at = end;
    }
  };
  walk(0, b.length, 0);
  if (wipe.length === 0) return b;
  const out = b.slice();
  for (const w of wipe) {
    out.set([0x66, 0x72, 0x65, 0x65], w.type); // "free"
    out.fill(0, w.from, w.to);
  }
  return out;
}
