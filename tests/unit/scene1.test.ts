// タイムラインの景色の計算（src/lib/sceneMath.ts と、chainMath.ts の priceWeather）
import assert from "node:assert/strict";
import { test } from "node:test";

import { priceWeather, type Anchor } from "../../src/lib/chainMath";
import { blockLinesFor, blockStampCode, btcText, dayChangePct, daysUntil, halvingProgress, lineKey, mergeLines, pctText, readBlockStamp, readLineKey, recentRun, sameLines, MAX_GUESS_SEC } from "../../src/lib/sceneMath";

const T0 = 1_794_900_000;
/** 高さ 969,830 から 10 分ごとに n 個（続いたブロック） */
const chain = (n: number, from = 969_830, t0 = T0): Anchor[] => Array.from({ length: n }, (_, i) => ({ height: from + i, time: t0 + i * 600 }));

test("価格の天気：24 時間の変わり方から決める（境目は ±1%・±5%）。わからなければ null", () => {
  assert.equal(priceWeather(12), "clear");
  assert.equal(priceWeather(5), "clear");
  assert.equal(priceWeather(4.9), "sunny");
  assert.equal(priceWeather(1), "sunny");
  assert.equal(priceWeather(0.9), "cloudy");
  assert.equal(priceWeather(0), "cloudy");
  assert.equal(priceWeather(-0.9), "cloudy");
  assert.equal(priceWeather(-1), "rain");
  assert.equal(priceWeather(-4.9), "rain");
  assert.equal(priceWeather(-5), "storm");
  assert.equal(priceWeather(-40), "storm");
  for (const bad of [null, undefined, Number.NaN, Infinity, -Infinity]) assert.equal(priceWeather(bad), null);
});

test("24 時間の変わり方：同じ通貨どうしで比べる（ドルがなければ円）。比べられなければ null", () => {
  assert.equal(dayChangePct({ time: 1, usd: 110, jpy: 1 }, { time: 0, usd: 100, jpy: 2 }), 10);
  assert.equal(dayChangePct({ time: 1, usd: null, jpy: 95 }, { time: 0, usd: 100, jpy: 100 }), -5);
  assert.equal(dayChangePct({ time: 1, usd: 110, jpy: null }, { time: 0, usd: null, jpy: 100 }), null);
  assert.equal(dayChangePct(null, { time: 0, usd: 1, jpy: 1 }), null);
  assert.equal(dayChangePct({ time: 0, usd: 1, jpy: 1 }, null), null);
});

test("変わり方の文字：符号つき・小数 1 けた", () => {
  assert.equal(pctText(2.14), "+2.1%");
  assert.equal(pctText(-0.44), "-0.4%");
  assert.equal(pctText(0.04), "±0.0%");
  assert.equal(pctText(-0.04), "±0.0%");
  assert.equal(pctText(12), "+12.0%");
});

test("ブロック高の札：対応表の中はその高さ、表の外は推しはかり（約）。わからない・おかしな時刻は -1", () => {
  const anchors = chain(6);
  const now = T0 + 6 * 600;
  // 表の中：その時刻より前でいちばん新しいブロック
  assert.deepEqual(readBlockStamp(blockStampCode(T0 + 600 * 2 + 30, anchors, now)), { height: 969_832, approx: false });
  assert.deepEqual(readBlockStamp(blockStampCode(T0, anchors, now)), { height: 969_830, approx: false });
  // 表より前：10 分に 1 ブロックで推しはかる（約）
  assert.deepEqual(readBlockStamp(blockStampCode(T0 - 6000, anchors, now)), { height: 969_820, approx: true });
  // いちばん新しいブロックのすぐあと：その高さ（約なし）
  assert.deepEqual(readBlockStamp(blockStampCode(T0 + 5 * 600 + 120, anchors, now)), { height: 969_835, approx: false });
  // 対応表がない・時刻がない・ビットコインより前・ずっと先の時刻
  assert.equal(blockStampCode(T0, [], now), -1);
  assert.equal(blockStampCode(undefined, anchors, now), -1);
  assert.equal(blockStampCode(Number.NaN, anchors, now), -1);
  assert.equal(blockStampCode(1_000_000_000, anchors, now), -1);
  assert.equal(blockStampCode(now + 86400, anchors, now), -1);
  assert.equal(readBlockStamp(-1), null);
  // 表のはしから 7 日までは推しはかる（約）、それより離れたら -1（大きくずれた高さを出さない）
  assert.equal(readBlockStamp(blockStampCode(T0 - MAX_GUESS_SEC, anchors, now))?.approx, true);
  assert.equal(blockStampCode(T0 - MAX_GUESS_SEC - 1, anchors, now), -1);
  // 端末に覚えた古い表しかないとき：最近の投稿は -1
  const later = T0 + 5 * 600 + MAX_GUESS_SEC + 60;
  assert.equal(blockStampCode(later, anchors, later + 60), -1);
});

test("最近の続いたブロック：いちばん新しいものから、高さが続いている分だけ（抜けの先・重なりは入れない）", () => {
  const anchors = [...chain(4), { height: 969_700, time: T0 - 80_000 }, { height: 969_829, time: T0 - 500 }];
  assert.deepEqual(recentRun(anchors).map((a) => a.height), [969_833, 969_832, 969_831, 969_830, 969_829]);
  assert.deepEqual(recentRun([...chain(3), ...chain(3)]).map((a) => a.height), [969_832, 969_831, 969_830]);
  assert.equal(recentRun(chain(50)).length, 36);
  assert.equal(recentRun(chain(50), 5).length, 5);
  assert.deepEqual(recentRun([]), []);
});

test("区切り線の位置：ブロックの時刻より前に書かれた、いちばん新しい行の上。続いたブロックは 1 本にまとめる", () => {
  // 行は新しい順。a はブロック 832 のあと、b は 831 と 832 のあいだ、c は 830 より前
  const rows = [
    { id: "a", at: T0 + 600 * 2 + 100 },
    { id: "b", at: T0 + 600 + 100 },
    { id: "c", at: T0 - 100 },
  ];
  const lines = blockLinesFor(rows, recentRun(chain(3)));
  // 832（a より前・b よりあと）→ b の上。831・830（b より前・c よりあと）→ c の上に 1 本
  assert.deepEqual([...lines.entries()], [["b", { from: 969_832, to: 969_832 }], ["c", { from: 969_830, to: 969_831 }]]);
});

test("区切り線の位置：どの行よりも新しいブロックは、いちばん上の行の上。どの行よりも古いブロックには引かない", () => {
  const rows = [
    { id: "a", at: T0 + 100 },
    { id: "b", at: T0 + 50 },
  ];
  // 830（T0）は、どの行よりも古い → 引かない。831・832 は、どの行よりも新しい → a の上
  assert.deepEqual([...blockLinesFor(rows, chain(3)).entries()], [["a", { from: 969_831, to: 969_832 }]]);
  assert.equal(blockLinesFor([], chain(3)).size, 0);
  assert.equal(blockLinesFor(rows, []).size, 0);
});

test("線の文字：行き来しても同じ。壊れた文字は読まない", () => {
  assert.deepEqual(readLineKey(lineKey({ from: 5, to: 9 })), { from: 5, to: 9 });
  for (const bad of [undefined, "", "x", "9:5", "1", "-1:2", "1:x"]) assert.equal(readLineKey(bad), null);
});

test("読んでいるあいだの決め直し：見えている行とその上は前のまま、その下だけ新しい線にする", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const prev = { b: "1:1", gone: "9:9" };
  const next = new Map([
    ["a", { from: 3, to: 3 }],
    ["c", { from: 2, to: 2 }],
    ["d", { from: 1, to: 1 }],
  ]);
  // 先頭にいる（-1）：全部を新しい線に（いまない行の線は忘れる）
  assert.deepEqual(mergeLines(rows, prev, next, -1), { a: "3:3", c: "2:2", d: "1:1" });
  // b まで見えている（1）：a・b は前のまま（a に線を足さない・b の線を消さない）、c・d は新しい線
  assert.deepEqual(mergeLines(rows, prev, next, 1), { b: "1:1", c: "2:2", d: "1:1" });
  // 全部が見えている：何も変えない
  assert.deepEqual(mergeLines(rows, prev, next, 3), { b: "1:1" });
  assert.equal(sameLines({ a: "1:1" }, { a: "1:1" }), true);
  assert.equal(sameLines({ a: "1:1" }, { a: "1:2" }), false);
  assert.equal(sameLines({ a: "1:1" }, { a: "1:1", b: "2:2" }), false);
  assert.equal(sameLines({}, {}), true);
});

test("半減期の区間の進みぐあい・残りの日数・報酬の文字", () => {
  assert.deepEqual(halvingProgress(840_000), { done: 0, ratio: 0, era: 4 });
  assert.deepEqual(halvingProgress(945_000), { done: 105_000, ratio: 0.5, era: 4 });
  assert.equal(halvingProgress(-1), null);
  assert.equal(halvingProgress(1.5), null);
  assert.equal(daysUntil(1000 + 86400 * 3, 1000), 3);
  assert.equal(daysUntil(1000 + 86400 * 3 + 1, 1000), 4);
  assert.equal(daysUntil(1000 + 60, 1000), 1);
  assert.equal(daysUntil(0, 1000), 1);
  assert.equal(btcText(312_500_000), "3.125");
  assert.equal(btcText(156_250_000), "1.5625");
  assert.equal(btcText(5_000_000_000), "50");
  assert.equal(btcText(0), "0");
});
