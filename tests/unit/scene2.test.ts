// 遊び機能「タイムラインの景色・投稿」の 2（scene2）の計算（src/lib/play/scene2Math.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { dayKey, onThisDayWindows, radioText, sameSlots, seasonOfMonth, vanishAtSec, vanishDelayMs, windSlots, yearsAgoOf, VANISH_LEAD_MS } from "../../src/lib/play/scene2Math";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h, 0, 0).getTime();

test("去年の今日：1 年前から 5 年前までの同じ日の、0 時から 23:59:59 まで（端末の時刻）", () => {
  const w = onThisDayWindows(at(2026, 10, 17, 15));
  assert.equal(w.length, 5);
  assert.deepEqual(
    w.map((x) => x.yearsAgo),
    [1, 2, 3, 4, 5],
  );
  assert.equal(w[0].since, new Date(2025, 10, 17).getTime() / 1000);
  assert.equal(w[0].until, new Date(2025, 10, 18).getTime() / 1000 - 1);
  assert.equal(w[4].since, new Date(2021, 10, 17).getTime() / 1000);
  // 年の数を決められる
  assert.equal(onThisDayWindows(at(2026, 10, 17), 2).length, 2);
});

test("去年の今日：2 月 29 日は、うるう年でない年は 2 月 28 日。12 月 31 日の終わりは次の年の 1 月 1 日の前", () => {
  const w = onThisDayWindows(at(2028, 1, 29));
  assert.equal(w[0].since, new Date(2027, 1, 28).getTime() / 1000);
  assert.equal(w[3].since, new Date(2024, 1, 29).getTime() / 1000); // 2024 年はうるう年
  const dec = onThisDayWindows(at(2026, 11, 31));
  assert.equal(dec[0].until, new Date(2026, 0, 1).getTime() / 1000 - 1);
});

test("去年の今日：投稿が何年前のものか。日付の名前は 1 日 1 回の印", () => {
  const w = onThisDayWindows(at(2026, 10, 17));
  assert.equal(yearsAgoOf(new Date(2025, 10, 17, 8).getTime() / 1000, w), 1);
  assert.equal(yearsAgoOf(new Date(2023, 10, 17, 23, 59).getTime() / 1000, w), 3);
  assert.equal(yearsAgoOf(new Date(2025, 10, 18, 0, 0, 1).getTime() / 1000, w), null);
  assert.equal(yearsAgoOf(new Date(2026, 10, 17).getTime() / 1000, w), null);
  assert.equal(dayKey(at(2026, 0, 5)), "2026-01-05");
  assert.equal(dayKey(at(2026, 10, 17, 23)), "2026-11-17");
});

const rows = (n: number, prefix = "r") => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }));

test("風の便り：はじめは 4 行目、そのあとは 20 行ごとに 1 件。風の便りが足りなければ足りるだけ", () => {
  const slots = windSlots(rows(60), {}, ["w1", "w2", "w3", "w4"], -1);
  assert.deepEqual(slots, { r4: "w1", r24: "w2", r44: "w3" });
  assert.deepEqual(windSlots(rows(60), {}, ["w1"], -1), { r4: "w1" });
  assert.deepEqual(windSlots(rows(60), {}, [], -1), {});
  // 行が少なければ出さない
  assert.deepEqual(windSlots(rows(3), {}, ["w1"], -1), {});
});

test("風の便り：新着が上に足されても、前に決めた行はそのまま。上に 20 行たまるまで新しく足さない", () => {
  const first = windSlots(rows(40), {}, ["w1", "w2", "w3"], -1);
  assert.deepEqual(first, { r4: "w1", r24: "w2" });
  // 上に 5 件届いた
  const more = [...rows(5, "n"), ...rows(40)];
  const second = windSlots(more, first, ["w1", "w2", "w3"], -1);
  assert.equal(second.r4, "w1");
  assert.equal(second.r24, "w2");
  assert.equal(Object.keys(second).length, 2, "上に 5 行足しただけで、新しい差し込みを足した");
  // 上に 25 件届いた：r4 が 29 行目になり、上の 4 行目に足せる
  const many = [...rows(25, "m"), ...rows(40)];
  const third = windSlots(many, first, ["w1", "w2", "w3"], -1);
  assert.equal(third.m4, "w3");
  assert.equal(third.r4, "w1");
});

test("風の便り：読んでいるあいだの行には足さず、前のものは出してよくなくなっても残す。読んでいないところでは外す", () => {
  const first = windSlots(rows(50), {}, ["w1", "w2"], -1);
  // w1 をミュートした：読んでいる位置（30 行目まで）より上なので残す
  assert.equal(windSlots(rows(50), first, ["w2"], 30).r4, "w1");
  // 先頭に戻れば外し、外した行に代わりは入れない（同じ行に w2 を移さず、w2 は前の行のまま）
  const after = windSlots(rows(50), first, ["w2"], -1);
  assert.equal(after.r4, undefined);
  assert.equal(after.r24, "w2");
  // 読んでいるあいだは、新しく足さない
  assert.deepEqual(windSlots(rows(50), {}, ["w1"], 49), {});
  assert.ok(sameSlots({ a: "1" }, { a: "1" }));
  assert.ok(!sameSlots({ a: "1" }, { a: "2" }));
});

test("ラジオ：URL・nostr: の参照・絵文字の名前は読まない。長い投稿は頭だけ", () => {
  assert.equal(radioText("こんにちは https://example.com/a?b=c です"), "こんにちは です");
  assert.equal(radioText("見て nostr:nevent1qqsabcdefghij0123456789 これ :noroshi_iine:"), "見て これ");
  assert.equal(radioText("npub1abcdefghijklmnop"), "");
  assert.equal(radioText("  改行\n\nあり  "), "改行 あり");
  const long = radioText("あ".repeat(500));
  assert.equal(long.length, 281);
  assert.ok(long.endsWith("…"));
  // 意地悪な入力でも止まらない
  const t0 = Date.now();
  radioText(`${"https://".repeat(3000)}${":a".repeat(5000)}`);
  assert.ok(Date.now() - t0 < 500);
});

test("季節フレーム：3〜5 月は春、6〜8 月は夏、9〜11 月は秋、12〜2 月は冬", () => {
  assert.deepEqual(
    Array.from({ length: 12 }, (_, m) => seasonOfMonth(m)),
    ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "winter"],
  );
  assert.equal(seasonOfMonth(13), "winter");
  assert.equal(seasonOfMonth(-1), "winter");
});

test("消える投稿の煙：一覧から消えるのは期限のあとの分の境目。その少し前に出す。遠いもの・とうに過ぎたものは見張らない", () => {
  assert.equal(vanishAtSec(1_800_000_030), 1_800_000_060);
  assert.equal(vanishAtSec(1_800_000_060), 1_800_000_060);
  const now = 1_800_000_000_000;
  assert.equal(vanishDelayMs(1_800_000_030, now), 60_000 - VANISH_LEAD_MS);
  assert.equal(vanishDelayMs(1_800_000_000 + 7 * 3600, now), null);
  assert.equal(vanishDelayMs(1_800_000_000 - 3600, now), null);
  assert.equal(vanishDelayMs(1_800_000_000 - 10, now), 0);
});
