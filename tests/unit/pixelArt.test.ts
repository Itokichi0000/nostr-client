// ドット絵の中身（src/components/draw/pixel/pixelArt.ts）：塗る・バケツ・マス目の数・書き出し・描きかけ
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";

import {
  cellPaths,
  decodePixelDraft,
  emptyCells,
  encodePixelDraft,
  floodFill,
  isBlank,
  paintLine,
  PIXEL_COLORS,
  pixelPalette,
  pixelPng,
  resizeCells,
  scaleUp,
} from "../../src/components/draw/pixel/pixelArt";

/** PNG（色の表つき）を開いて、点の番号を返す */
function pixelsOf(png: Uint8Array): { width: number; height: number; at: (x: number, y: number) => number; plte: Buffer; trns?: Buffer } {
  const buf = Buffer.from(png);
  let at = 8;
  const chunks = new Map<string, Buffer>();
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    chunks.set(buf.subarray(at + 4, at + 8).toString("latin1"), buf.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const width = chunks.get("IHDR")!.readUInt32BE(0);
  const height = chunks.get("IHDR")!.readUInt32BE(4);
  const raw = zlib.inflateSync(chunks.get("IDAT")!);
  return { width, height, at: (x, y) => raw[y * (width + 1) + 1 + x], plte: chunks.get("PLTE")!, trns: chunks.get("tRNS") };
}

test("塗る：なぞった 2 点のあいだは、とぎれずに塗る。マス目の外は塗らない", () => {
  const cells = emptyCells(16);
  assert.equal(paintLine(cells, 16, 2, 3, 2, 3, 4), true);
  assert.equal(cells[3 * 16 + 2], 4);
  // 同じ色をもう一度塗っても、変わらない
  assert.equal(paintLine(cells, 16, 2, 3, 2, 3, 4), false);
  // 斜めに離れた 2 点：あいだのマスが全部つながる（となりのマスと、縦・横・斜めのどれかで接している）
  const line = emptyCells(16);
  paintLine(line, 16, 0, 0, 15, 6, 1);
  const painted = [...line].flatMap((c, i) => (c ? [[i % 16, Math.floor(i / 16)]] : []));
  assert.equal(painted.length, 16);
  for (let x = 0; x < 16; x++) assert.ok(painted.some(([px]) => px === x), `x=${x} の列が抜けている`);
  // 外から中へ：中のところだけ塗る
  const edge = emptyCells(16);
  assert.equal(paintLine(edge, 16, -5, 8, 3, 8, 2), true);
  assert.deepEqual([...edge.subarray(8 * 16, 8 * 16 + 5)], [2, 2, 2, 2, 0]);
  // うんと遠い点を渡されても、止まる
  paintLine(emptyCells(16), 16, 0, 0, 1e7, 1e7, 1);
});

test("バケツ：つながっている同じ色だけを塗る（斜めにはつながらない）", () => {
  const cells = emptyCells(16);
  // 真ん中に、墨の四角い枠
  for (let i = 4; i <= 9; i++) {
    cells[4 * 16 + i] = 1;
    cells[9 * 16 + i] = 1;
    cells[i * 16 + 4] = 1;
    cells[i * 16 + 9] = 1;
  }
  assert.equal(floodFill(cells, 16, 6, 6, 4), true);
  // 枠の中（4×4）だけが赤
  assert.equal([...cells].filter((c) => c === 4).length, 16);
  assert.equal(cells[0], 0);
  // 外を塗ると、枠と中は残る
  floodFill(cells, 16, 0, 0, 10);
  assert.equal([...cells].filter((c) => c === 10).length, 256 - 36);
  assert.equal([...cells].filter((c) => c === 1).length, 20);
  // 同じ色・マス目の外は何もしない
  assert.equal(floodFill(cells, 16, 0, 0, 10), false);
  assert.equal(floodFill(cells, 16, 16, 0, 3), false);
});

test("マス目の数：16 → 32 は絵が変わらず、32 → 16 → は 2×2 の左上を残す", () => {
  const small = emptyCells(16);
  small[0] = 4;
  small[16 * 15 + 15] = 7;
  const big = resizeCells(small, 16, 32);
  assert.equal(big.length, 1024);
  assert.deepEqual([big[0], big[1], big[32], big[33], big[2]], [4, 4, 4, 4, 0]);
  assert.equal(big[31 * 32 + 31], 7);
  assert.deepEqual([...resizeCells(big, 32, 16)], [...small]);
  // 同じ数なら写し（もとを書き換えない）
  const same = resizeCells(small, 16, 16);
  same[5] = 9;
  assert.equal(small[5], 0);
});

test("書き出し：16 も 32 も 512px 四方。1 マスが整数倍のべた塗りになる（ぼやけない）", () => {
  for (const size of [16, 32] as const) {
    const cells = emptyCells(size);
    cells[0] = 4;
    cells[size + 1] = 10;
    cells[size * size - 1] = 1;
    const { bytes, width, height } = pixelPng(cells, size, "white");
    assert.equal(width, 512);
    assert.equal(height, 512);
    const png = pixelsOf(bytes);
    assert.equal(png.width, 512);
    const k = 512 / size;
    // マスの中は、どの点も同じ番号
    for (const [cx, cy, want] of [
      [0, 0, 4],
      [1, 1, 10],
      [size - 1, size - 1, 1],
      [2, 0, 0],
    ] as const)
      for (const [dx, dy] of [
        [0, 0],
        [k - 1, 0],
        [0, k - 1],
        [k - 1, k - 1],
        [k >> 1, k >> 1],
      ])
        assert.equal(png.at(cx * k + dx, cy * k + dy), want, `(${cx},${cy}) の ${dx},${dy}`);
    assert.ok(bytes.length < 20_000, `大きすぎる（${bytes.length} バイト）`);
  }
  // 大きさの合わないマス目は投げる
  assert.throws(() => pixelPng(emptyCells(16), 32, "white"));
});

test("書き出しの色：地は選んだ色（透明なら tRNS）、番号は色の表の順", () => {
  const white = pixelPalette("white");
  assert.equal(white.length, PIXEL_COLORS.length + 1);
  assert.deepEqual(white[0], [255, 255, 255, 255]);
  assert.deepEqual(white[4], [0xe0, 0x45, 0x2f, 255]);
  assert.deepEqual(pixelPalette("night")[0], [0x17, 0x15, 0x1c, 255]);
  assert.deepEqual(pixelPalette("clear")[0], [0, 0, 0, 0]);
  const cells = emptyCells(16);
  cells[5] = 2;
  assert.equal(pixelsOf(pixelPng(cells, 16, "white").bytes).trns, undefined);
  assert.deepEqual([...pixelsOf(pixelPng(cells, 16, "clear").bytes).trns!], [0]);
});

test("広げる：1 マスが scale × scale になる", () => {
  const out = scaleUp(Uint8Array.from([1, 2, 3, 4]), 2, 3);
  assert.deepEqual(
    [...out],
    [1, 1, 1, 2, 2, 2, 1, 1, 1, 2, 2, 2, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 3, 3, 3, 4, 4, 4, 3, 3, 3, 4, 4, 4],
  );
});

test("画面に描く形：色ごとに 1 本、横の続きは 1 つの四角にまとめる", () => {
  const cells = emptyCells(16);
  cells[0] = 3;
  cells[1] = 3;
  cells[2] = 3;
  cells[5] = 1;
  cells[16] = 3;
  assert.deepEqual(cellPaths(cells, 16), [
    { color: 1, d: "M5 0h1v1h-1z" },
    { color: 3, d: "M0 0h3v1h-3zM0 1h1v1h-1z" },
  ]);
  assert.deepEqual(cellPaths(emptyCells(16), 16), []);
});

test("描きかけ：文字にして、もとに戻る。おかしな形・空の絵は読まない", () => {
  const cells = emptyCells(32);
  cells[3] = 15;
  cells[1023] = 1;
  const text = encodePixelDraft({ size: 32, ground: "clear", cells });
  const back = decodePixelDraft(text)!;
  assert.equal(back.size, 32);
  assert.equal(back.ground, "clear");
  assert.deepEqual([...back.cells], [...cells]);
  assert.equal(isBlank(back.cells), false);
  assert.equal(decodePixelDraft(null), null);
  assert.equal(decodePixelDraft("{"), null);
  assert.equal(decodePixelDraft(JSON.stringify({ v: 1, n: 16, bg: "white", c: "0".repeat(256) })), null, "空の絵");
  assert.equal(decodePixelDraft(JSON.stringify({ v: 1, n: 16, bg: "white", c: "1".repeat(255) })), null, "長さが合わない");
  assert.equal(decodePixelDraft(JSON.stringify({ v: 1, n: 24, bg: "white", c: "1".repeat(576) })), null, "知らないマス目の数");
  assert.equal(decodePixelDraft(JSON.stringify({ v: 1, n: 16, bg: "pink", c: "1".repeat(256) })), null, "知らない地");
  assert.equal(decodePixelDraft(JSON.stringify({ v: 1, n: 16, bg: "white", c: "g".repeat(256) })), null, "16 進数でない");
  assert.equal(decodePixelDraft(JSON.stringify({ v: 2, n: 16, bg: "white", c: "1".repeat(256) })), null, "知らない版");
  assert.equal(decodePixelDraft("x".repeat(5000)), null);
});
