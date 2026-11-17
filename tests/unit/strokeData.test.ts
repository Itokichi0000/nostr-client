// 描く過程の再生の、線のデータ（src/components/draw/strokeData.ts）
import assert from "node:assert/strict";
import { test } from "node:test";
import zlib from "node:zlib";

import { crc32, decodeStrokes, embedPngText, encodeStrokes, MAX_STROKES_TEXT, readPngText, replayDuration, replayFrame, STROKES_KEY, strokesFromPng, withStrokes } from "../../src/components/draw/strokeData";

type Stroke = { pts: number[]; color: string | null; width: number };

const line = (n: number, color: string | null = "#2a2723", width = 14): Stroke => ({ color, width, pts: Array.from({ length: n * 2 }, (_, i) => (i * 7) % 1001) });

/** 確かめ用の小さな PNG（1×1。本物の形：IHDR・IDAT・IEND） */
function tinyPng(): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  const idat = zlib.deflateSync(Buffer.from([0, 255, 0, 0, 255]));
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]));
}

test("線のデータ：文字にして読み戻すと、同じ線（位置は整数に丸める）", () => {
  const strokes: Stroke[] = [{ color: "#E0452F", width: 6, pts: [0, 0, 500.4, 499.6, 1000, 1000] }, line(40, null, 24)];
  const text = encodeStrokes(strokes, "#FBF6EA");
  assert.ok(text);
  const back = decodeStrokes(text);
  assert.ok(back);
  assert.equal(back.paper, "#fbf6ea");
  assert.equal(back.strokes.length, 2);
  assert.deepEqual(back.strokes[0], { color: "#e0452f", width: 6, pts: [0, 0, 500, 500, 1000, 1000] });
  assert.equal(back.strokes[1].color, null);
  assert.deepEqual(back.strokes[1].pts, strokes[1].pts);
  // 文字は ASCII だけ（PNG の tEXt に入れられる）
  assert.match(text, /^[\x20-\x7e]+$/);
});

test("線のデータ：大きすぎるときは点を間引く（はじめと終わりの点は残す）。それでも入らなければ null", () => {
  const big = Array.from({ length: 30 }, () => line(3000));
  const text = encodeStrokes(big, "#ffffff");
  assert.ok(text && text.length <= MAX_STROKES_TEXT);
  const back = decodeStrokes(text);
  assert.ok(back);
  assert.ok(back.strokes[0].pts.length < big[0].pts.length);
  assert.deepEqual(back.strokes[0].pts.slice(0, 2), big[0].pts.slice(0, 2));
  assert.deepEqual(back.strokes[0].pts.slice(-2), big[0].pts.slice(-2));
  assert.equal(encodeStrokes(big, "#ffffff", 1000), null);
  assert.equal(encodeStrokes([], "#ffffff"), null);
  assert.equal(encodeStrokes([line(3)], "red"), null);
});

test("線のデータ：ほかの人が作ったおかしなデータは読まない", () => {
  const good = JSON.parse(encodeStrokes([line(3)], "#ffffff")!);
  const bad = (change: (j: { v: unknown; paper: unknown; s: unknown[][] }) => void) => {
    const j = JSON.parse(JSON.stringify(good));
    change(j);
    return decodeStrokes(JSON.stringify(j));
  };
  assert.ok(decodeStrokes(JSON.stringify(good)));
  assert.equal(decodeStrokes("こんにちは"), null);
  assert.equal(decodeStrokes(""), null);
  assert.equal(decodeStrokes("x".repeat(500_000)), null);
  assert.equal(bad((j) => (j.v = 2)), null);
  assert.equal(bad((j) => (j.paper = "url(javascript:1)")), null);
  assert.equal(bad((j) => (j.s = [])), null);
  assert.equal(bad((j) => (j.s[0][0] = "red")), null);
  assert.equal(bad((j) => (j.s[0][1] = 9999)), null);
  assert.equal(bad((j) => (j.s[0][1] = "14")), null);
  assert.equal(bad((j) => (j.s[0][2] = "zzzz")), null);
  assert.equal(bad((j) => (j.s[0][2] = "000")), null);
  assert.equal(bad((j) => (j.s[0] = ["#ffffff", 14])), null);
  assert.equal(bad((j) => (j.s = Array.from({ length: 700 }, () => j.s[0]))), null);
  // 点が多すぎる（全部の線の合計）
  const many = JSON.stringify({ v: 1, paper: "#ffffff", s: Array.from({ length: 30 }, () => ["#000000", 6, "0000".repeat(3900)]) });
  assert.equal(decodeStrokes(many), null);
});

test("CRC-32：Node の zlib と同じ値", () => {
  for (const s of ["", "IEND", "tEXtnoroshi-strokes\0{}", "のろし"]) {
    const bytes = new Uint8Array(Buffer.from(s));
    assert.equal(crc32(bytes), zlib.crc32(Buffer.from(s)) >>> 0);
  }
});

test("PNG に文字を入れて読み戻す。入れたあとも正しい PNG（かたまりの確かめの数が合う・終わりの印が最後）", () => {
  const png = tinyPng();
  const out = embedPngText(png, STROKES_KEY, '{"v":1}');
  assert.ok(out);
  assert.equal(out.length, png.length + 12 + STROKES_KEY.length + 1 + 7);
  assert.equal(readPngText(out, STROKES_KEY), '{"v":1}');
  assert.equal(readPngText(png, STROKES_KEY), null);
  assert.equal(readPngText(out, "other-key"), null);
  // 全部のかたまりを Node で確かめる
  let at = 8;
  const types: string[] = [];
  while (at < out.length) {
    const len = Buffer.from(out).readUInt32BE(at);
    const body = Buffer.from(out).subarray(at + 4, at + 8 + len);
    assert.equal(Buffer.from(out).readUInt32BE(at + 8 + len), zlib.crc32(body) >>> 0);
    types.push(body.subarray(0, 4).toString("latin1"));
    at += 12 + len;
  }
  assert.deepEqual(types, ["IHDR", "IDAT", "tEXt", "IEND"]);
  // 絵の中身（IDAT）は変えていない
  assert.deepEqual(Buffer.from(out).subarray(0, png.length - 12), Buffer.from(png).subarray(0, png.length - 12));
});

test("PNG でない・こわれたファイル・ASCII でない文字では、入れない・読まない（落ちない）", () => {
  const png = tinyPng();
  assert.equal(embedPngText(new Uint8Array([1, 2, 3]), STROKES_KEY, "x"), null);
  assert.equal(embedPngText(png.subarray(0, png.length - 12), STROKES_KEY, "x"), null);
  assert.equal(embedPngText(png, STROKES_KEY, "のろし"), null);
  assert.equal(embedPngText(png, "", "x"), null);
  assert.equal(readPngText(new Uint8Array(0), STROKES_KEY), null);
  // 長さがうその（ファイルより大きい）かたまり
  const lying = new Uint8Array(png);
  lying[8] = 0xff;
  assert.equal(readPngText(lying, STROKES_KEY), null);
  // 中身を書き換えた（確かめの数が合わない）かたまりは読まない
  const out = embedPngText(png, STROKES_KEY, '{"v":1}')!;
  const tampered = new Uint8Array(out);
  tampered[out.length - 12 - 5] ^= 1;
  assert.equal(readPngText(tampered, STROKES_KEY), null);
  // 大きすぎる文字は読まない
  assert.equal(readPngText(embedPngText(png, STROKES_KEY, "a".repeat(5000))!, STROKES_KEY, 100), null);
});

test("描いた絵に線を入れて、画像から読み戻す", () => {
  const strokes = [line(50), line(20, "#e0452f", 30)];
  const { bytes, embedded } = withStrokes(tinyPng(), strokes, "#fbf6ea");
  assert.equal(embedded, true);
  const back = strokesFromPng(bytes);
  assert.ok(back);
  assert.equal(back.strokes.length, 2);
  assert.deepEqual(back.strokes[1].pts, strokes[1].pts);
  // 入れられないとき（PNG でない）は、もとのまま
  const raw = new Uint8Array([1, 2, 3]);
  assert.deepEqual(withStrokes(raw, strokes, "#fbf6ea"), { bytes: raw, embedded: false });
  assert.equal(strokesFromPng(tinyPng()), null);
});

test("再生：進みに合わせて、描いた順に線が増える。終わりは全部", () => {
  const strokes = [line(100), line(50), line(10)];
  assert.deepEqual(replayFrame(strokes, 0), { done: 0, partial: 0 });
  assert.deepEqual(replayFrame(strokes, 1), { done: 3, partial: 0 });
  assert.deepEqual(replayFrame(strokes, 2), { done: 3, partial: 0 });
  let last = -1;
  for (let i = 1; i < 100; i++) {
    const f = replayFrame(strokes, i / 100);
    const drawn = strokes.slice(0, f.done).reduce((n, s) => n + s.pts.length / 2, 0) + f.partial;
    assert.ok(drawn >= last, "進んだのに、描けた点が減った");
    assert.ok(f.done <= strokes.length && f.partial <= (strokes[f.done]?.pts.length ?? 0) / 2);
    last = drawn;
  }
  // はじめのほうは 1 本目の途中
  const early = replayFrame(strokes, 0.2);
  assert.equal(early.done, 0);
  assert.ok(early.partial > 0 && early.partial < 100);
});

test("再生の長さ：短い絵でも 1.5 秒、長い絵でも 12 秒まで", () => {
  assert.equal(replayDuration([line(2)]), 1500);
  assert.equal(replayDuration(Array.from({ length: 100 }, () => line(2000))), 12_000);
  const mid = replayDuration([line(300), line(300)]);
  assert.ok(mid > 1500 && mid < 12_000);
});
