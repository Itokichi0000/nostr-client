// 送る前に写真・動画の中の情報（撮った場所など）を取り除く（src/lib/stripMeta.ts）と、Blossom の認可の server タグ（src/lib/nostrTags.ts）。
// 小さな作りもののファイル（GPS の入った EXIF・eXIf のかたまりなど）で、取り除けることを確かめる
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";

import { blossomServerTags } from "../../src/lib/nostrTags";
import { MetadataStripError, sniffFormat, stripMetadata } from "../../src/lib/stripMeta";

const SECRET = "GPS-35.6812N-139.7671E";
const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(Buffer.from(s, "latin1"));
const u16 = (n: number) => [n >> 8, n & 0xff];
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
const str = (s: string) => [...Buffer.from(s, "latin1")];
const seg = (marker: number, payload: number[]) => [0xff, marker, ...u16(payload.length + 2), ...payload];

/** 向き（Orientation=6）と GPS の IFD を持つ EXIF（ビッグエンディアン） */
function exifPayload(): number[] {
  // IFD0：Orientation と GPS の IFD への印（2 項目）。GPS の IFD は 8 + 2 + 24 + 4 = 38 から
  const ifd0 = [0, 2, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0x88, 0x25, 0, 4, 0, 0, 0, 1, ...u32(38), 0, 0, 0, 0];
  // GPS の IFD：緯度の文字（ASCII）を 1 項目。中身は 38 + 2 + 12 + 4 = 56 から
  const text = [...str(SECRET), 0];
  const gps = [0, 1, 0, 2, 0, 2, ...u32(text.length), ...u32(56), 0, 0, 0, 0, ...text];
  return [...str("Exif\0\0"), ...str("MM"), 0, 0x2a, ...u32(8), ...ifd0, ...gps];
}

function jpegFixture(): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    ...seg(0xe0, [...str("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...seg(0xe1, exifPayload()),
    ...seg(0xe1, [...str("http://ns.adobe.com/xap/1.0/\0"), ...str("<x:xmpmeta>" + SECRET + "</x:xmpmeta>")]),
    ...seg(0xe2, [...str("ICC_PROFILE\0"), 1, 1, 9, 9]),
    ...seg(0xe2, [...str("MPF\0"), ...str(SECRET)]),
    ...seg(0xed, [...str("Photoshop 3.0\0"), ...str(SECRET)]),
    ...seg(0xfe, str("comment " + SECRET)),
    ...seg(0xdb, [0, ...Array(64).fill(1)]),
    ...seg(0xda, [1, 1, 0, 0, 0x3f, 0]),
    // 画像のデータ（0xFF 0x00 の詰め物と RST を含む）
    0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56,
    0xff, 0xd9,
    // 終わりのあとに付いた 2 枚目の画像
    0xff, 0xd8, ...seg(0xe1, [...str("Exif\0\0"), ...str(SECRET)]), 0xff, 0xd9,
  ]);
}

test("JPEG：EXIF の GPS・XMP・IPTC・コメント・MPF・終わりのあとを捨て、向きと色と画像のデータは残す", () => {
  const src = jpegFixture();
  assert.ok(has(src, SECRET));
  const out = stripMetadata(src, "image/jpeg");
  assert.ok(!has(out, SECRET), "撮った場所が残っていない");
  assert.ok(!has(out, "Photoshop") && !has(out, "MPF") && !has(out, "xmpmeta"));
  assert.ok(has(out, "JFIF") && has(out, "ICC_PROFILE"));
  // 画像のデータはそのまま
  assert.ok(Buffer.from(out).includes(Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd9])));
  assert.deepEqual([...out.subarray(-2)], [0xff, 0xd9]);
  assert.ok(!Buffer.from(out.subarray(2)).includes(Buffer.from([0xff, 0xd8])), "2 枚目の画像はない");
  // 向き（6）だけの EXIF が 1 つある
  const at = Buffer.from(out).indexOf(Buffer.from([0xff, 0xe1]));
  assert.ok(at > 0);
  const app1 = out.subarray(at + 4, at + 2 + ((out[at + 2] << 8) | out[at + 3]));
  assert.equal(Buffer.from(app1.subarray(0, 6)).toString("latin1"), "Exif\0\0");
  assert.deepEqual([...app1.subarray(16, 26)], [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]);
  assert.equal(Buffer.from(out).indexOf(Buffer.from([0xff, 0xe1]), at + 2), -1);
});

test("JPEG：向きのない写真には EXIF を作らない。壊れたものは断る", () => {
  const plain = new Uint8Array([0xff, 0xd8, ...seg(0xe1, [...str("Exif\0\0"), ...str("MM"), 0, 0x2a, ...u32(8), 0, 0, 0, 0, 0, 0]), ...seg(0xda, [0]), 1, 2, 0xff, 0xd9]);
  const out = stripMetadata(plain, "image/jpeg");
  assert.deepEqual([...out], [0xff, 0xd8, 0xff, 0xda, 0, 3, 0, 1, 2, 0xff, 0xd9]);
  const cut = jpegFixture().subarray(0, 40);
  assert.throws(() => stripMetadata(cut, "image/jpeg"), (e: unknown) => e instanceof MetadataStripError && e.kind === "broken");
});

function chunk(type: string, data: number[]): number[] {
  const body = Buffer.from([...str(type), ...data]);
  return [...u32(data.length), ...body, ...u32(zlib.crc32(body))];
}
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = chunk("IHDR", [...u32(1), ...u32(1), 8, 6, 0, 0, 0]);
const IDAT = chunk("IDAT", [...zlib.deflateSync(Buffer.from([0, 0, 0, 0, 0]))]);
const IEND = chunk("IEND", []);

function pngTypes(png: Uint8Array): string[] {
  const b = Buffer.from(png);
  const out: string[] = [];
  for (let at = 8; at < b.length; at += 12 + b.readUInt32BE(at)) out.push(b.subarray(at + 4, at + 8).toString("latin1"));
  return out;
}

test("PNG：eXIf・tEXt・iTXt・zTXt・tIME を捨て、絵のかたまりは残す（小さな PNG でも）", () => {
  const src = new Uint8Array([
    ...PNG_SIG,
    ...IHDR,
    ...chunk("eXIf", exifPayload().slice(6)),
    ...chunk("tEXt", str("Comment\0" + SECRET)),
    ...chunk("iTXt", str("XML:com.adobe.xmp\0\0\0\0\0" + SECRET)),
    ...chunk("zTXt", [...str("Raw profile\0\0"), ...zlib.deflateSync(Buffer.from(SECRET))]),
    ...chunk("tIME", [0x07, 0xea, 11, 27, 0, 15, 0]),
    ...chunk("pHYs", [0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1]),
    ...IDAT,
    ...IEND,
  ]);
  assert.ok(has(src, SECRET));
  const out = stripMetadata(src, "image/png");
  assert.ok(!has(out, SECRET));
  assert.deepEqual(pngTypes(out), ["IHDR", "pHYs", "IDAT", "IEND"]);
  // 変えるところのない PNG は、そのまま
  const clean = new Uint8Array([...PNG_SIG, ...IHDR, ...IDAT, ...IEND]);
  assert.equal(stripMetadata(clean, "image/png"), clean);
  // 種類の名前がうそ（JPEG と書いてある PNG）でも、中身で見分ける
  assert.equal(sniffFormat(src), "png");
  assert.ok(!has(stripMetadata(src, "image/jpeg"), SECRET));
});

test("GIF：コメント・XMP の拡張を捨て、くり返し（NETSCAPE2.0）と絵の動きは残す", () => {
  const sub = (bytes: number[]) => [bytes.length, ...bytes, 0];
  const src = new Uint8Array([
    ...str("GIF89a"), 1, 0, 1, 0, 0x80, 0, 0, // 色の表 2 色
    0, 0, 0, 255, 255, 255,
    0x21, 0xff, 11, ...str("NETSCAPE2.0"), 3, 1, 0, 0, 0,
    0x21, 0xfe, ...sub(str(SECRET)),
    0x21, 0xff, 11, ...str("XMP DataXMP"), ...sub(str(SECRET)),
    0x21, 0xf9, 4, 0, 10, 0, 0, 0,
    0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0,
    0x3b,
  ]);
  const out = stripMetadata(src, "image/gif");
  assert.ok(!has(out, SECRET) && !has(out, "XMP DataXMP"));
  assert.ok(has(out, "NETSCAPE2.0"));
  assert.ok(Buffer.from(out).includes(Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c])));
  assert.equal(out[out.length - 1], 0x3b);
  assert.equal(out.length, src.length - (3 + SECRET.length + 1) - (14 + SECRET.length + 2));
});

test("WebP：EXIF・XMP のかたまりを捨て、VP8X の印と RIFF の大きさを直す", () => {
  const ck = (type: string, data: number[]) => [...str(type), ...le32(data.length), ...data, ...(data.length & 1 ? [0] : [])];
  const body = [...str("WEBP"), ...ck("VP8X", [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...ck("VP8L", [0x2f, 0, 0, 0, 0]), ...ck("EXIF", str(SECRET)), ...ck("XMP ", str(SECRET + "!"))];
  const src = new Uint8Array([...str("RIFF"), ...le32(body.length), ...body]);
  const out = stripMetadata(src, "image/webp");
  assert.ok(!has(out, SECRET));
  const b = Buffer.from(out);
  assert.equal(b.readUInt32LE(4), b.length - 8);
  assert.equal(b[20] & 0x0c, 0);
  assert.ok(has(out, "VP8L"));
});

/** ISO BMFF の箱 */
const box = (type: string, payload: number[]) => [...u32(payload.length + 8), ...str(type), ...payload];
/** mdia の中の hdlr（track の種類） */
const hdlr = (handler: string) => box("hdlr", [0, 0, 0, 0, ...str("mhlr"), ...str(handler), ...Array(12).fill(0), 0]);
const trak = (handler: string) => box("trak", [...box("tkhd", Array(12).fill(0)), ...box("mdia", [...box("mdhd", Array(24).fill(0)), ...hdlr(handler)])]);
const ftypMp4 = () => box("ftyp", [...str("isom"), 0, 0, 2, 0, ...str("isomiso2mp41")]);

test("MP4・MOV：映像・音でない track（GoPro の GPS・iPhone の場所の track）のあるものは送らない", () => {
  for (const handler of ["meta", "gpmd", "text", "sbtl", "tmcd"]) {
    const src = new Uint8Array([...ftypMp4(), ...box("moov", [...box("mvhd", Array(20).fill(0)), ...trak("vide"), ...trak(handler)]), ...box("mdat", str(SECRET))]);
    assert.throws(() => stripMetadata(src, "video/mp4"), (e: unknown) => e instanceof MetadataStripError && e.kind === "unsupported", handler);
  }
  // 種類の読めない track も送らない
  const noHdlr = new Uint8Array([...ftypMp4(), ...box("moov", [...box("trak", [...box("tkhd", Array(12).fill(0))])])]);
  assert.throws(() => stripMetadata(noHdlr, "video/mp4"), (e: unknown) => e instanceof MetadataStripError && e.kind === "unsupported");
  // 映像と音だけなら送る
  const ok = new Uint8Array([...ftypMp4(), ...box("moov", [...trak("vide"), ...trak("soun")]), ...box("mdat", str("DATA"))]);
  assert.equal(stripMetadata(ok, "video/mp4"), ok);
});

test("MP4：どこの uuid の箱（カメラの会社ごとの情報）も、分けて書いた形（moof・traf）の udta・meta も消す", () => {
  const vendorUuid = box("uuid", [...Array(16).fill(0x11), ...str(SECRET)]);
  const src = new Uint8Array([
    ...ftypMp4(),
    ...vendorUuid,
    ...box("moov", [...box("mvhd", Array(20).fill(0)), ...box("uuid", [...Array(16).fill(0x22), ...str("MOOV-" + SECRET)]), ...trak("vide")]),
    ...box("moof", [...box("mfhd", Array(8).fill(0)), ...box("meta", str("MOOF-" + SECRET)), ...box("traf", [...box("tfhd", Array(8).fill(0)), ...box("udta", str("TRAF-" + SECRET))])]),
    ...box("mdat", str("FRAG-DATA")),
  ]);
  const out = stripMetadata(src, "video/mp4");
  assert.equal(out.length, src.length);
  assert.ok(!has(out, SECRET), "SECRET が残っている");
  assert.ok(!has(out, "uuid") && !has(out, "udta") && !has(out, "meta"));
  assert.ok(has(out, "mfhd") && has(out, "tfhd") && has(out, "FRAG-DATA") && has(out, "hdlr"));
});

test("MP4・MOV：udta（©xyz）・meta を大きさを変えずに free にし、動画のデータは動かさない", () => {
  const xyz = box("\xa9xyz", [0, 12, 0x15, 0xc7, ...str("+35.6812+139.7671/")]);
  const mdatData = [...str("MDAT-PAYLOAD"), 1, 2, 3];
  const src = new Uint8Array([
    ...box("ftyp", [...str("qt  "), 0, 0, 2, 0, ...str("qt  ")]),
    ...box("moov", [
      ...box("mvhd", Array(20).fill(0)),
      ...box("udta", xyz),
      ...box("meta", [...box("keys", str("com.apple.quicktime.location.ISO6709")), ...box("ilst", str(SECRET))]),
      ...box("trak", [...box("tkhd", Array(12).fill(0)), ...box("mdia", hdlr("vide")), ...box("udta", str(SECRET))]),
    ]),
    ...box("mdat", mdatData),
  ]);
  const out = stripMetadata(src, "video/quicktime");
  assert.equal(out.length, src.length);
  assert.ok(!has(out, SECRET) && !has(out, "+35.6812") && !has(out, "ISO6709"));
  assert.ok(!has(out, "udta") && !has(out, "meta"));
  assert.ok(has(out, "free") && has(out, "mvhd") && has(out, "tkhd"));
  // mdat の位置と中身は同じ
  const at = Buffer.from(src).indexOf(Buffer.from("MDAT-PAYLOAD"));
  assert.equal(Buffer.from(out).indexOf(Buffer.from("MDAT-PAYLOAD")), at);
  // もとの配列は変えない
  assert.ok(has(src, SECRET));
  // 壊れた箱（大きさがファイルを超える）は断る
  const bad = new Uint8Array([...box("ftyp", str("isom")), ...u32(9999), ...str("moov")]);
  assert.throws(() => stripMetadata(bad, "video/mp4"), (e: unknown) => e instanceof MetadataStripError && e.kind === "broken");
});

test("HEIC・AVIF・読めない写真は断り、写真・動画でないものはそのまま", () => {
  const heic = new Uint8Array(box("ftyp", [...str("heic"), 0, 0, 0, 0, ...str("mif1heic")]));
  assert.throws(() => stripMetadata(heic, "image/heic"), (e: unknown) => e instanceof MetadataStripError && e.kind === "unsupported");
  const avifAsVideo = new Uint8Array(box("ftyp", [...str("avif"), 0, 0, 0, 0]));
  assert.throws(() => stripMetadata(avifAsVideo, "video/mp4"), MetadataStripError);
  assert.throws(() => stripMetadata(new Uint8Array([1, 2, 3, 4]), "image/heic"), MetadataStripError);
  assert.throws(() => stripMetadata(new Uint8Array([1, 2, 3, 4]), "video/x-msvideo"), MetadataStripError);
  const pdf = new Uint8Array(str("%PDF-1.7"));
  assert.equal(stripMetadata(pdf, "application/pdf"), pdf);
  const svg = new Uint8Array(str("<svg/>"));
  assert.equal(stripMetadata(svg, "image/svg+xml"), svg);
});

test("Blossom の認可の server タグ：ドメイン名だけ（小文字・ポートなし・同じものは 1 つ）", () => {
  assert.deepEqual(blossomServerTags(["https://Blossom.Primal.net/", "https://blossom.primal.net", "http://localhost:3000", "https://cdn.example.com/path", "not a url", "ftp://x.example"]), [
    ["server", "blossom.primal.net"],
    ["server", "localhost"],
    ["server", "cdn.example.com"],
  ]);
  assert.deepEqual(blossomServerTags([]), []);
});
