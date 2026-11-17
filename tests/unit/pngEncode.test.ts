// 色の表つきの PNG の組み立て（src/lib/pngEncode.ts）。Node の zlib で開いて、もとの点に戻ることを確かめる
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";

import { adler32, bytesToBase64, crc32, deflateFixed, encodeIndexedPng, zlibFixed, type Rgba } from "../../src/lib/pngEncode";

/** PNG をかたまりに分ける（署名と、かたまりごとの CRC も確かめる） */
function chunksOf(png: Uint8Array): { type: string; data: Buffer }[] {
  const buf = Buffer.from(png);
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const out: { type: string; data: Buffer }[] = [];
  let at = 8;
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.subarray(at + 4, at + 8).toString("latin1");
    const data = buf.subarray(at + 8, at + 8 + len);
    assert.equal(buf.readUInt32BE(at + 8 + len), zlib.crc32(buf.subarray(at + 4, at + 8 + len)), `${type} の CRC`);
    out.push({ type, data });
    at += 12 + len;
  }
  assert.equal(at, buf.length);
  return out;
}

/** PNG を開いて、点（色の表の番号）と色の表を返す */
function decode(png: Uint8Array) {
  const chunks = chunksOf(png);
  assert.deepEqual(chunks.map((c) => c.type).filter((t) => t !== "tRNS"), ["IHDR", "PLTE", "IDAT", "IEND"]);
  const ihdr = chunks[0].data;
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  assert.deepEqual([...ihdr.subarray(8)], [8, 3, 0, 0, 0]);
  const raw = zlib.inflateSync(chunks.find((c) => c.type === "IDAT")!.data);
  assert.equal(raw.length, (width + 1) * height);
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (width + 1)], 0, "フィルタは「なし」");
    pixels.set(raw.subarray(y * (width + 1) + 1, (y + 1) * (width + 1)), y * width);
  }
  return { width, height, pixels, plte: [...chunks.find((c) => c.type === "PLTE")!.data], trns: chunks.find((c) => c.type === "tRNS")?.data };
}

/** 決まった種から、いつも同じ並びを作る */
function noise(n: number, mod: number, seed = 7): Uint8Array {
  const out = new Uint8Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = (s >> 8) % mod;
  }
  return out;
}

test("CRC-32 と Adler-32 は、Node の zlib と同じ値になる", () => {
  for (const text of ["", "a", "IEND", "Noroshi のドット絵", "x".repeat(70_000)]) {
    const bytes = new TextEncoder().encode(text);
    assert.equal(crc32(bytes), zlib.crc32(Buffer.from(bytes)));
  }
  assert.equal(adler32(new TextEncoder().encode("Wikipedia")), 0x11e60398);
  assert.equal(adler32(new Uint8Array(0)), 1);
});

test("deflate（決まった符号）：どんなバイト列も、zlib で開くともとに戻る", () => {
  const cases: [Uint8Array, number[]][] = [
    [new Uint8Array(0), [1]],
    [Uint8Array.from([0]), [1]],
    [Uint8Array.from([1, 2]), [1]],
    // 0〜255 の全部（8 ビットと 9 ビットの符号の両方を通る）
    [Uint8Array.from({ length: 256 }, (_, i) => i), [1]],
    // 同じバイトの長い続き（長さ 258 をいくつも・余りのビットのある長さ）
    [new Uint8Array(1000).fill(200), [1]],
    [new Uint8Array(3 + 258 + 37).fill(9), [1]],
    // ばらばらの並び（ほとんど圧縮できない）
    [noise(5000, 256), [1, 33]],
    // 行のくり返し（1 行ぶん前と同じ。距離の余りのビットを通る）
    [Uint8Array.from({ length: 513 * 40 }, (_, i) => noise(513, 16, 3)[i % 513]), [1, 513]],
    [Uint8Array.from({ length: 4000 }, (_, i) => noise(700, 5, 11)[i % 700]), [1, 700, 5, 2]],
    // 探す距離を渡さない（符号に置き換えるだけ）
    [noise(300, 4), []],
  ];
  for (const [data, dists] of cases) {
    assert.deepEqual([...zlib.inflateRawSync(deflateFixed(data, dists))], [...data]);
    assert.deepEqual([...zlib.inflateSync(zlibFixed(data, dists))], [...data]);
  }
  // 探せない距離（0・窓より遠い・整数でない）は使わない
  const data = noise(2000, 3);
  assert.deepEqual([...zlib.inflateRawSync(deflateFixed(data, [0, -1, 40000, 1.5, 1]))], [...data]);
});

test("PNG：点と色の表が、そのまま入る（透明な色は tRNS に）", () => {
  const palette: Rgba[] = [
    [0, 0, 0, 0],
    [224, 69, 47, 255],
    [255, 255, 255, 255],
    [47, 111, 224, 128],
  ];
  const pixels = noise(24 * 10, 4);
  const png = encodeIndexedPng(24, 10, pixels, palette);
  const got = decode(png);
  assert.equal(got.width, 24);
  assert.equal(got.height, 10);
  assert.deepEqual([...got.pixels], [...pixels]);
  assert.deepEqual(got.plte, [0, 0, 0, 224, 69, 47, 255, 255, 255, 47, 111, 224]);
  // 透けている色のある最後の番号（3）まで
  assert.deepEqual([...got.trns!], [0, 255, 255, 128]);
  // 透明な色がなければ、tRNS を付けない
  const solid = decode(encodeIndexedPng(2, 2, Uint8Array.from([0, 1, 1, 0]), [palette[1], palette[2]]));
  assert.equal(solid.trns, undefined);
  assert.deepEqual([...solid.pixels], [0, 1, 1, 0]);
});

test("PNG：拡大したドット絵（同じ行・同じ色の続き）は、小さくなる", () => {
  // 16×16 のばらばらの絵を、1 マス 32px に広げた 512×512
  const cells = noise(256, 16);
  const big = new Uint8Array(512 * 512);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) big[y * 512 + x] = cells[(y >> 5) * 16 + (x >> 5)];
  const palette = Array.from({ length: 16 }, (_, i): Rgba => [i * 16, 255 - i * 16, i, 255]);
  const png = encodeIndexedPng(512, 512, big, palette);
  assert.ok(png.length < 12_000, `大きすぎる（${png.length} バイト）`);
  assert.deepEqual([...decode(png).pixels], [...big]);
});

test("PNG：形のおかしいものは投げる", () => {
  const p: Rgba[] = [[0, 0, 0, 255]];
  assert.throws(() => encodeIndexedPng(0, 1, new Uint8Array(0), p));
  assert.throws(() => encodeIndexedPng(2, 2, new Uint8Array(3), p));
  assert.throws(() => encodeIndexedPng(1, 1, Uint8Array.from([1]), p), /palette/);
  assert.throws(() => encodeIndexedPng(1, 1, Uint8Array.from([0]), []));
  assert.throws(() => encodeIndexedPng(5000, 1, new Uint8Array(5000), p));
  assert.throws(() => encodeIndexedPng(1.5, 1, new Uint8Array(1), p));
});

test("base64：Node と同じ文字になる（余りが 0・1・2 バイトのどれでも）", () => {
  for (let n = 0; n < 40; n++) {
    const bytes = noise(n, 256, n + 1);
    assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString("base64"));
  }
});
