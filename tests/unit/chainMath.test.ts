// 外部データの計算（src/lib/chainMath.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { blockSubsidySats, halvingCountdown, hasAnchorNear, heightAtTime, mergeAnchors, nextHalvingHeight, parseBlockAtTime, parseBlocks, parseHistoricalPrice, parsePrices, priceChangePct } from "../../src/lib/chainMath";

test("次の半減期：210,000 ブロックごと。ちょうどの高さでは、その次", () => {
  assert.equal(nextHalvingHeight(0), 210_000);
  assert.equal(nextHalvingHeight(839_999), 840_000);
  assert.equal(nextHalvingHeight(840_000), 1_050_000);
  assert.equal(nextHalvingHeight(976_295), 1_050_000);
});

test("半減期までのカウントダウン：残りのブロック数と、10 分に 1 ブロックの目安", () => {
  const c = halvingCountdown(1_049_990, 2_000_000_000);
  assert.deepEqual(c, { at: 1_050_000, blocksLeft: 10, eta: 2_000_000_000 + 6000 });
  assert.equal(halvingCountdown(Number.NaN, 1), null);
  assert.equal(halvingCountdown(-1, 1), null);
});

test("ブロック報酬：半減期ごとに半分", () => {
  assert.equal(blockSubsidySats(0), 5_000_000_000);
  assert.equal(blockSubsidySats(209_999), 5_000_000_000);
  assert.equal(blockSubsidySats(210_000), 2_500_000_000);
  assert.equal(blockSubsidySats(840_000), 312_500_000);
  assert.equal(blockSubsidySats(210_000 * 64), 0);
});

test("価格の返事：本物の形を読む。形が違えば null", () => {
  assert.deepEqual(parsePrices({ time: 1794929404, USD: 64947, EUR: 59063, JPY: 10349687 }), { time: 1794929404, usd: 64947, jpy: 10349687 });
  assert.deepEqual(parsePrices({ USD: 1 }), { time: 0, usd: 1, jpy: null });
  for (const bad of [null, "x", 3, [], {}, { USD: "64947" }, { USD: -1 }, { JPY: Number.NaN }, { USD: Infinity }]) assert.equal(parsePrices(bad), null);
});

test("前の価格の返事：はじめの 1 つを読む", () => {
  assert.deepEqual(parseHistoricalPrice({ prices: [{ time: 1763298000, JPY: 14778400, USD: 95655 }], exchangeRates: {} }), { time: 1763298000, usd: 95655, jpy: 14778400 });
  for (const bad of [null, {}, { prices: [] }, { prices: "x" }, { prices: [{}] }]) assert.equal(parseHistoricalPrice(bad), null);
});

test("価格の変わり方（%）", () => {
  assert.equal(priceChangePct(110, 100), 10);
  assert.equal(priceChangePct(90, 100), -10);
  for (const [a, b] of [[1, 0], [1, null], [null, 1], [1, -5], [Number.NaN, 1]] as const) assert.equal(priceChangePct(a, b), null);
});

test("ブロックの一覧の返事：高さと時刻だけを読む。おかしな行は捨てる", () => {
  const got = parseBlocks([{ id: "00", height: 976295, timestamp: 1794929508, extras: {} }, { height: "x", timestamp: 1 }, null, { height: 976294, timestamp: 1794928900 }, { height: 5, timestamp: 12 }]);
  assert.deepEqual(got, [{ height: 976295, time: 1794929508 }, { height: 976294, time: 1794928900 }]);
  assert.deepEqual(parseBlocks({ not: "array" }), []);
  assert.equal(parseBlocks(Array.from({ length: 500 }, (_, i) => ({ height: i, timestamp: 1_700_000_000 + i }))).length, 40);
});

test("時刻で探したブロックの返事：時刻は ISO の文字列", () => {
  assert.deepEqual(parseBlockAtTime({ height: 816785, hash: "00", timestamp: "2023-11-14T21:51:06.000Z" }), { height: 816785, time: 1699998666 });
  for (const bad of [null, {}, { height: 1, timestamp: "きのう" }, { height: -1, timestamp: "2023-11-14T21:51:06.000Z" }]) assert.equal(parseBlockAtTime(bad), null);
});

test("対応表に足す：高さごとに 1 つ、高さの順、上限まで", () => {
  const merged = mergeAnchors([{ height: 10, time: 1_700_000_000 }, { height: 12, time: 1_700_001_200 }], [{ height: 11, time: 1_700_000_600 }, { height: 10, time: 1_700_000_001 }]);
  assert.deepEqual(merged.map((a) => a.height), [10, 11, 12]);
  assert.equal(merged[0].time, 1_700_000_001);
  const many = mergeAnchors([], Array.from({ length: 300 }, (_, i) => ({ height: i, time: 1_700_000_000 + i * 600 })), 240);
  assert.equal(many.length, 240);
  assert.equal(many[0].height, 60);
});

const TABLE = [
  { height: 100, time: 1_700_000_000 },
  { height: 101, time: 1_700_000_700 },
  { height: 102, time: 1_700_001_100 },
];

test("時刻 → ブロック高：表の中は、その時刻より前でいちばん新しいブロック", () => {
  assert.deepEqual(heightAtTime(1_700_000_000, TABLE), { height: 100, approx: false });
  assert.deepEqual(heightAtTime(1_700_000_699, TABLE), { height: 100, approx: false });
  assert.deepEqual(heightAtTime(1_700_000_700, TABLE), { height: 101, approx: false });
  assert.deepEqual(heightAtTime(1_700_001_000, TABLE), { height: 101, approx: false });
});

test("時刻 → ブロック高：表の外は 10 分に 1 ブロックで推しはかり、離れていれば「約」", () => {
  // いちばん新しいブロックのすぐあと：まだ次が掘られていない
  assert.deepEqual(heightAtTime(1_700_001_400, TABLE), { height: 102, approx: false });
  // 1 時間あと：約 6 ブロック先
  assert.deepEqual(heightAtTime(1_700_001_100 + 3600, TABLE), { height: 108, approx: true });
  // 1 時間前：約 6 ブロック前
  assert.deepEqual(heightAtTime(1_700_000_000 - 3600, TABLE), { height: 94, approx: true });
  // 0 より前にはならない
  assert.equal(heightAtTime(1_300_000_000, TABLE)?.height, 0);
  assert.equal(heightAtTime(1_700_000_000, []), null);
  assert.equal(heightAtTime(Number.NaN, TABLE), null);
});

test("時刻 → ブロック高：表のあいだが抜けているときは、時刻で按分する", () => {
  const gap = [{ height: 100, time: 1_700_000_000 }, { height: 200, time: 1_700_060_000 }];
  assert.deepEqual(heightAtTime(1_700_030_000, gap), { height: 150, approx: true });
  assert.deepEqual(heightAtTime(1_700_000_300, gap), { height: 100, approx: false });
});

test("対応表に近くの対応があるか", () => {
  assert.equal(hasAnchorNear(1_700_000_000 + 3600, TABLE), true);
  assert.equal(hasAnchorNear(1_700_000_000 - 86400, TABLE), false);
});
