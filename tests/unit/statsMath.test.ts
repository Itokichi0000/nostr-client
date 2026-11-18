// 端末内の統計の計算（src/lib/statsMath.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { addToDay, cleanDays, countable, currentStreak, dayKey, emptyDay, FUTURE_SLACK_SEC, longestStreak, MAX_DAYS, MAX_SEEN, nextFloor, pruneSeen, SEEN_SLACK_SEC, seenKey, shiftDay, sumDays, type Days, type SeenEntry } from "../../src/lib/statsMath";

const posted = (...keys: string[]): Days => Object.fromEntries(keys.map((k) => [k, { ...emptyDay(), posts: 1 }]));

test("日にち：端末の時刻で区切る（日本は UTC+9）", () => {
  // 2026-11-16 15:00 UTC ＝ 日本の 11-17 0:00
  const t = Date.UTC(2026, 10, 16, 15, 0, 0) / 1000;
  assert.equal(dayKey(t, 540), "2026-11-17");
  assert.equal(dayKey(t - 1, 540), "2026-11-16");
  assert.equal(dayKey(t, 0), "2026-11-16");
  // ニューヨーク（UTC-5）
  assert.equal(dayKey(Date.UTC(2026, 0, 1, 4, 59, 59) / 1000, -300), "2025-12-31");
});

test("日にちをずらす：月・年・うるう年をまたぐ", () => {
  assert.equal(shiftDay("2026-11-01", -1), "2026-10-31");
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDay("2028-02-28", 1), "2028-02-29");
  assert.equal(shiftDay("2027-02-28", 1), "2027-03-01");
});

test("足す：もとの表は書き換えない。おかしな日・数は足さない", () => {
  const a: Days = {};
  const b = addToDay(a, "2026-11-17", "posts");
  const c = addToDay(b, "2026-11-17", "satsIn", 2100);
  assert.deepEqual(a, {});
  assert.equal(b["2026-11-17"].posts, 1);
  assert.equal(c["2026-11-17"].satsIn, 2100);
  assert.equal(c["2026-11-17"].posts, 1);
  assert.equal(addToDay(c, "きょう", "posts"), c);
  assert.equal(addToDay(c, "2026-11-17", "posts", -3), c);
  assert.equal(addToDay(c, "2026-11-17", "posts", Number.NaN), c);
});

test("足す：覚える日数に上限がある（古い日から落とす）", () => {
  let days: Days = {};
  let key = "2020-01-01";
  for (let i = 0; i < MAX_DAYS + 20; i++) {
    days = addToDay(days, key, "posts");
    key = shiftDay(key, 1);
  }
  assert.equal(Object.keys(days).length, MAX_DAYS);
  assert.equal(days["2020-01-01"], undefined);
});

test("連続投稿日数：今日まで続いている日数", () => {
  assert.deepEqual(currentStreak(posted("2026-11-15", "2026-11-16", "2026-11-17"), "2026-11-17"), { days: 3, atRisk: false });
  // 今日まだ投稿していない：きのうまでの日数のまま（今日のうちに投稿すれば続く）
  assert.deepEqual(currentStreak(posted("2026-11-15", "2026-11-16"), "2026-11-17"), { days: 2, atRisk: true });
  // きのう休んだら、とぎれる
  assert.deepEqual(currentStreak(posted("2026-11-14", "2026-11-15"), "2026-11-17"), { days: 0, atRisk: false });
  assert.deepEqual(currentStreak(posted("2026-11-14", "2026-11-17"), "2026-11-17"), { days: 1, atRisk: false });
  assert.deepEqual(currentStreak({}, "2026-11-17"), { days: 0, atRisk: false });
});

test("連続投稿日数：もらった反応だけの日は数えない", () => {
  const days: Days = { "2026-11-16": { ...emptyDay(), reactions: 5 }, "2026-11-17": { ...emptyDay(), posts: 1 } };
  assert.equal(currentStreak(days, "2026-11-17").days, 1);
});

test("いちばん長く続いた日数", () => {
  assert.equal(longestStreak(posted("2026-10-30", "2026-10-31", "2026-11-01", "2026-11-05", "2026-11-06")), 3);
  assert.equal(longestStreak({}), 0);
});

test("合計：期間を決めて足す", () => {
  let days: Days = {};
  days = addToDay(days, "2026-11-15", "posts", 2);
  days = addToDay(days, "2026-11-16", "posts", 3);
  days = addToDay(days, "2026-11-17", "satsIn", 21);
  assert.equal(sumDays(days).posts, 5);
  assert.equal(sumDays(days, "2026-11-16").posts, 3);
  assert.equal(sumDays(days, "2026-11-16", "2026-11-16").satsIn, 0);
  assert.equal(sumDays(days, undefined, "2026-11-15").posts, 2);
});

test("保存してあった値を確かめる：形の違う日・数は捨てる", () => {
  const cleaned = cleanDays({ "2026-11-17": { posts: 2, reactions: "x", satsIn: -5, zapsIn: 1.9 }, bad: { posts: 1 }, "2026-11-16": null, constructor: { posts: 1 } });
  assert.deepEqual(Object.keys(cleaned), ["2026-11-17"]);
  assert.deepEqual(cleaned["2026-11-17"], { ...emptyDay(), posts: 2, zapsIn: 1 });
  assert.deepEqual(cleanDays(null), {});
  assert.deepEqual(cleanDays([1]), {});
});

test("数えてよい時刻：記録を始める前・開いたときの下限より前・先すぎる時刻は数えない", () => {
  const now = 2_000_000_000;
  assert.equal(countable(now - 10, now - 100, now - 50, now), true);
  // 記録を始める前の昔の通知
  assert.equal(countable(now - 500, now - 100, 0, now), false);
  // 前の回までに数えたはずの古いもの
  assert.equal(countable(now - 80, now - 100, now - 50, now), false);
  // 時計が少し進んだ相手は数える、ずっと先を名乗るものは数えない
  assert.equal(countable(now + FUTURE_SLACK_SEC, 0, 0, now), true);
  assert.equal(countable(now + FUTURE_SLACK_SEC + 1, 0, 0, now), false);
  assert.equal(countable(Number.NaN, 0, 0, now), false);
});

test("端末に残す「数えたイベント」：次に開いたときの下限より新しいものだけ・上限まで・壊れた行は捨てる", () => {
  const until = 2_000_000_000;
  const kept = pruneSeen([["old", until - SEEN_SLACK_SEC - 1], ["edge", until - SEEN_SLACK_SEC], ["new", until], ["", until], ["x", Number.NaN], "bad" as unknown as SeenEntry], until);
  assert.deepEqual(kept.map((e) => e[0]), ["edge", "new"]);
  assert.equal(nextFloor(until), until - SEEN_SLACK_SEC);
  const many: SeenEntry[] = Array.from({ length: MAX_SEEN + 100 }, (_, i) => [`id${i}`, until - i]);
  const pruned = pruneSeen(many, until);
  assert.equal(pruned.length, MAX_SEEN);
  // 新しいほうを残す
  assert.equal(pruned[pruned.length - 1][0], "id0");
  assert.equal(seenKey("a".repeat(64)).length, 16);
});
