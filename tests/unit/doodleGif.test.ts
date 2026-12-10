// 落書きの描いていく様子の GIF（src/lib/doodleGif.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DoodleDoc } from "../../src/lib/doodleCodec";
import { encodeDoodleGif, flattenStroke, GIF_HOLD_MS, GIF_LEAD_MS, GIF_PLAY_MS, strokeTimeline } from "../../src/lib/doodleGif";

/** GIF のかたまりを順に読み、コマごとの delay・dispose・透明の有無を返す（LZW は開かない） */
function readGif(bytes: Uint8Array) {
  const text = (a: number, b: number) => String.fromCharCode(...bytes.subarray(a, b));
  assert.equal(text(0, 6), "GIF89a");
  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);
  let p = 13;
  if (bytes[10] & 0x80) p += 3 * (1 << ((bytes[10] & 7) + 1));
  const frames: { delay: number; dispose: number; transparent: boolean }[] = [];
  let loop = false;
  let gce = { delay: 0, dispose: 0, transparent: false };
  const skipSubBlocks = () => {
    while (bytes[p] !== 0) p += bytes[p] + 1;
    p += 1;
  };
  for (;;) {
    const b = bytes[p++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = bytes[p++];
      if (label === 0xf9) {
        const flags = bytes[p + 1];
        gce = { delay: (bytes[p + 2] | (bytes[p + 3] << 8)) * 10, dispose: (flags >> 2) & 7, transparent: (flags & 1) === 1 };
        p += bytes[p] + 1;
        skipSubBlocks();
      } else {
        if (label === 0xff && text(p + 1, p + 12) === "NETSCAPE2.0") loop = true;
        skipSubBlocks();
      }
    } else if (b === 0x2c) {
      const packed = bytes[p + 8];
      p += 9;
      if (packed & 0x80) p += 3 * (1 << ((packed & 7) + 1));
      p += 1; // LZW の最小の符号の長さ
      skipSubBlocks();
      frames.push(gce);
    } else throw new Error(`知らないかたまり ${b} @${p - 1}`);
  }
  return { width, height, frames, loop };
}

const line = (pts: number[], t: number, color: string | null = "#2a2723", width = 14) => ({ pts, color, width, t, d: 400 });

test("紙に描いた落書きは、くり返す動く GIF になる（最初は白紙、あとは変わったところだけ透明の上に重ねる）", async () => {
  const doc: DoodleDoc = {
    v: 1,
    w: 1000,
    h: 500,
    bg: "#fbf6ea",
    strokes: [line([100, 100, 300, 200, 500, 100, 700, 300], 0), line([100, 400, 900, 400], 600, "#e0452f", 30), line([400, 50, 400, 450], 1200, null, 30)],
  };
  const out = await encodeDoodleGif(doc);
  assert.ok(out);
  const gif = readGif(out.bytes);
  assert.equal(gif.width, 720);
  assert.equal(gif.height, 360);
  assert.equal(gif.loop, true);
  assert.equal(gif.frames.length, out.frames);
  assert.ok(gif.frames.length >= 5, "描いていく途中のコマがある");
  assert.equal(gif.frames[0].transparent, false);
  assert.equal(gif.frames[0].delay, GIF_LEAD_MS);
  for (const f of gif.frames) assert.equal(f.dispose, 1, "前のコマを残して重ねる");
  for (const f of gif.frames.slice(1)) assert.equal(f.transparent, true);
  assert.ok(gif.frames[gif.frames.length - 1].delay >= GIF_HOLD_MS, "できあがった絵をしばらく見せる");
});

test("透明な紙（スタンプ）・下に画像を敷いた返信・線のない絵では作らない", async () => {
  const strokes = [line([0, 0, 100, 100], 0)];
  assert.equal(await encodeDoodleGif({ v: 1, w: 1000, h: 1000, bg: null, strokes }), null);
  assert.equal(await encodeDoodleGif({ v: 1, w: 1000, h: 1000, bg: null, base: { t: "image", url: "https://example.com/a.png" }, strokes }), null);
  assert.equal(await encodeDoodleGif({ v: 1, w: 1000, h: 1000, bg: "#ffffff", strokes: [] }), null);
  assert.equal(await encodeDoodleGif({ v: 1, w: 1000, h: 1000, bg: "red", strokes }), null);
});

test("手を止めていた時間は縮め、長く描いた絵は早送りで収める", () => {
  const short = strokeTimeline([line([0, 0, 1, 1], 0), line([0, 0, 1, 1], 10_400)]);
  assert.equal(short[0].start, 0);
  assert.ok(short[1].start <= 400 + 500 + 1, "10 秒の休みが 0.5 秒に縮む");
  const long = strokeTimeline(Array.from({ length: 40 }, (_, i) => ({ ...line([0, 0, 1, 1], i * 900), d: 800 })));
  const end = long.reduce((m, x) => Math.max(m, x.start + x.dur), 0);
  assert.ok(end <= GIF_PLAY_MS + 1, `全体が ${GIF_PLAY_MS}ms に収まる（${Math.round(end)}）`);
  // 時刻のない線（前の版の描き順）は順番に並べる
  const old = strokeTimeline([{ pts: [0, 0], color: "#000000", width: 6 }, { pts: [0, 0], color: "#000000", width: 6 }]);
  assert.ok(old[1].start > old[0].start);
});

test("線の形は画面と同じで、始まりと終わりの点を通る", () => {
  const flat = flattenStroke([0, 0, 100, 0, 100, 100, 0, 100], 5);
  assert.deepEqual(flat.slice(0, 2), [0, 0]);
  assert.deepEqual(flat.slice(-2), [0, 100]);
  assert.ok(flat.length > 8, "曲線は細かく分ける");
  assert.deepEqual(flattenStroke([5, 5], 5), [5, 5]);
});
