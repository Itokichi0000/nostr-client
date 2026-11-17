// 反応と通知の演出（src/lib/play/reactMath.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addRainGlyph,
  burnLevel,
  cleanChimes,
  fireHeat,
  fireScore,
  goalOpen,
  goalTags,
  jarFill,
  legacyHot,
  nextDailyAt,
  parseChimes,
  parseGoal,
  rainGlyph,
  rainStrength,
  rapidCount,
  rapidTag,
  splitSats,
  sumGoalZaps,
  zapTier,
  RAPID_TAG,
} from "../../src/lib/play/reactMath";
import { CUSTOM_TAGS } from "../../src/nostr/customEvents";

const H = 3600;

test("燃える投稿：反応の数で 4 段階。小さな火は 3 時間、大きな火は 24 時間まで", () => {
  assert.equal(burnLevel(0, 60), 0);
  assert.equal(burnLevel(4, 60), 0);
  assert.equal(burnLevel(5, 60), 1);
  assert.equal(burnLevel(9, 60), 1);
  assert.equal(burnLevel(10, 60), 2);
  assert.equal(burnLevel(29, 60), 2);
  assert.equal(burnLevel(30, 60), 3);
  assert.equal(burnLevel(99, 60), 3);
  assert.equal(burnLevel(100, 60), 4);
  assert.equal(burnLevel(5000, 60), 4);
  // 3 時間をこえると、小さな火は消える。大きな火は残る
  assert.equal(burnLevel(20, 3 * H + 1), 0);
  assert.equal(burnLevel(30, 10 * H), 3);
  assert.equal(burnLevel(150, 23 * H), 4);
  // 24 時間をこえると、どれも消える
  assert.equal(burnLevel(500, 24 * H + 1), 0);
  // 時計のずれで少し先の投稿も燃える
  assert.equal(burnLevel(12, -30), 2);
  // おかしな値で落ちない
  assert.equal(burnLevel(Number.NaN, 60), 0);
  assert.equal(burnLevel(50, Number.NaN), 3);
});

test("燃える投稿がオフのとき：前からの「のろし中」（3 時間で 10 件から）だけ", () => {
  assert.equal(legacyHot(9, 60), 0);
  assert.equal(legacyHot(10, 60), 2);
  assert.equal(legacyHot(500, 3 * H + 1), 0);
});

test("Zap の着信の段階：1,000 sats 未満・1 万 sats 未満・それより上", () => {
  assert.equal(zapTier(21), 1);
  assert.equal(zapTier(999), 1);
  assert.equal(zapTier(1000), 2);
  assert.equal(zapTier(9999), 2);
  assert.equal(zapTier(10_000), 3);
  assert.equal(zapTier(Number.NaN), 1);
});

test("連打リアクション：noroshi-count は 1〜100 の数だけ読む", () => {
  assert.equal(rapidCount([["e", "x"], ["noroshi-count", "37"]]), 37);
  assert.equal(rapidCount([["noroshi-count", "1"]]), 1);
  assert.equal(rapidCount([["noroshi-count", "100"]]), 100);
  assert.equal(rapidCount([["noroshi-count", "101"]]), null);
  assert.equal(rapidCount([["noroshi-count", "0"]]), null);
  assert.equal(rapidCount([["noroshi-count", "-3"]]), null);
  assert.equal(rapidCount([["noroshi-count", "1e2"]]), null);
  assert.equal(rapidCount([["noroshi-count", "9999"]]), null);
  assert.equal(rapidCount([["noroshi-count"]]), null);
  assert.equal(rapidCount([["e", "x"]]), null);
  assert.equal(rapidCount("x"), null);
  assert.deepEqual(rapidTag(37), ["noroshi-count", "37"]);
  assert.deepEqual(rapidTag(500), ["noroshi-count", "100"]);
  assert.deepEqual(rapidTag(0), ["noroshi-count", "1"]);
  assert.deepEqual(rapidTag(Number.NaN), ["noroshi-count", "1"]);
  // 独自タグの名前は、customEvents.ts（docs/custom-events.md）と同じ
  assert.equal(RAPID_TAG, CUSTOM_TAGS.rapidCount);
  // 作ったタグは読める
  for (const n of [1, 2, 50, 100]) assert.equal(rapidCount([rapidTag(n)]), n);
});

test("合いの手：空・長すぎ・重なり・記号・カスタム絵文字の形を捨てて 12 個まで", () => {
  assert.deepEqual(cleanChimes([" わかる ", "わかる", "", "+", "-", ":wave:", "あ".repeat(13), "それな", 3]), ["わかる", "それな"]);
  assert.equal(cleanChimes(Array.from({ length: 30 }, (_, i) => `w${i}`)).length, 12);
  assert.deepEqual(cleanChimes("x"), []);
  // 見えない文字は取る
  assert.deepEqual(cleanChimes(["え​らい"]), ["えらい"]);
  assert.deepEqual(parseChimes("わかる、それな,草\nえらい"), ["わかる", "それな", "草", "えらい"]);
  // 絵文字は 1 文字と数える
  assert.deepEqual(cleanChimes(["👏".repeat(12)]), ["👏".repeat(12)]);
});

test("リアクションの雨：+ はハート、- とカスタム絵文字は降らせない。たまる絵文字は重ならず 6 つまで", () => {
  assert.equal(rainGlyph("+"), "❤️");
  assert.equal(rainGlyph(""), "❤️");
  assert.equal(rainGlyph("🔥"), "🔥");
  assert.equal(rainGlyph("-"), null);
  assert.equal(rainGlyph(":noroshi_iine:"), null);
  assert.equal(rainGlyph("ながいながいながい文字"), null);
  assert.equal(rainGlyph(undefined), null);
  let list: string[] = [];
  for (const g of ["🔥", "🔥", "👏", null, "1", "2", "3", "4", "5"]) list = addRainGlyph(list, g);
  assert.deepEqual(list, ["🔥", "👏", "1", "2", "3", "4"]);
  assert.equal(rainStrength(1), 1);
  assert.equal(rainStrength(3), 2);
  assert.equal(rainStrength(9), 3);
});

test("割り勘 Zap：重みで分け、足すと必ず合計になる。だれも 0 にならない", () => {
  assert.deepEqual(splitSats(100, [1, 1]), [50, 50]);
  assert.deepEqual(splitSats(101, [1, 1]), [51, 50]);
  assert.deepEqual(splitSats(21, [1, 1, 1]), [7, 7, 7]);
  assert.deepEqual(splitSats(3, [5, 1, 1]), [1, 1, 1]);
  for (const [total, weights] of [
    [1000, [3, 1, 2]],
    [7, [5, 5, 1, 1, 1]],
    [2100, [1, 2, 3, 4, 5]],
    [5, [1, 1, 1, 1, 1]],
  ] as [number, number[]][]) {
    const out = splitSats(total, weights);
    assert.ok(out, `${total} を分けられない`);
    assert.equal(out.reduce((a, b) => a + b, 0), total);
    assert.ok(out.every((x) => x >= 1));
  }
  // 重みが大きい人ほど多い
  const s = splitSats(1000, [1, 3])!;
  assert.ok(s[1] > s[0]);
  // 分けられないとき
  assert.equal(splitSats(2, [1, 1, 1]), null);
  assert.equal(splitSats(100, []), null);
  assert.equal(splitSats(100, [1, 1, 1, 1, 1, 1]), null);
  assert.equal(splitSats(100, [0, 1]), null);
  assert.equal(splitSats(100, [6, 1]), null);
});

test("今日の焚き火：1 日の数から火の大きさ", () => {
  const day = (p: Partial<{ posts: number; reactions: number; replies: number; zapsIn: number; zapsOut: number }>) => ({ posts: 0, reactions: 0, replies: 0, zapsIn: 0, satsIn: 0, zapsOut: 0, satsOut: 0, ...p });
  assert.equal(fireHeat(null), 0);
  assert.equal(fireHeat(day({})), 0);
  assert.equal(fireHeat(day({ reactions: 1 })), 1);
  assert.equal(fireHeat(day({ posts: 4 })), 2);
  assert.equal(fireScore(day({ posts: 2, replies: 1, reactions: 3, zapsIn: 1, zapsOut: 1 })), 4 + 2 + 3 + 3 + 2);
  assert.equal(fireHeat(day({ posts: 5, reactions: 15 })), 3);
  assert.equal(fireHeat(day({ posts: 10, reactions: 40 })), 4);
});

test("今日の焚き火：次に知らせる時刻（その日の何時。過ぎていたら次の日）", () => {
  // 2026-11-17 12:00 JST = 03:00 UTC
  const noonJst = Date.UTC(2026, 10, 17, 3, 0, 0) / 1000;
  assert.equal(nextDailyAt(noonJst, 21, 540), Date.UTC(2026, 10, 17, 12, 0, 0) / 1000);
  // 22 時（JST）には、次の日の 21 時
  const lateJst = Date.UTC(2026, 10, 17, 13, 0, 0) / 1000;
  assert.equal(nextDailyAt(lateJst, 21, 540), Date.UTC(2026, 10, 18, 12, 0, 0) / 1000);
  // ちょうどその時なら次の日
  assert.equal(nextDailyAt(Date.UTC(2026, 10, 17, 12, 0, 0) / 1000, 21, 540), Date.UTC(2026, 10, 18, 12, 0, 0) / 1000);
  // UTC の端末
  assert.equal(nextDailyAt(Date.UTC(2026, 10, 17, 3, 0, 0) / 1000, 9, 0), Date.UTC(2026, 10, 17, 9, 0, 0) / 1000);
  // おかしな時は 0〜23 に収める
  assert.equal(nextDailyAt(noonJst, 99, 540), Date.UTC(2026, 10, 17, 14, 0, 0) / 1000);
});

const goalEvent = (over: Record<string, unknown> = {}) => ({
  id: "a".repeat(64),
  pubkey: "b".repeat(64),
  kind: 9041,
  created_at: 1700000000,
  content: "新しいマイク",
  tags: [["relays", "wss://relay.example.com", "wss://two.example.com"], ["amount", "21000000"], ["closed_at", "1800000000"], ["summary", "配信のため"]],
  ...over,
});

test("投げ銭の瓶：Zap ゴール（kind 9041）を読む", () => {
  const g = parseGoal(goalEvent());
  assert.ok(g);
  assert.equal(g.sats, 21000);
  assert.equal(g.title, "新しいマイク");
  assert.equal(g.closedAt, 1800000000);
  assert.equal(g.summary, "配信のため");
  assert.deepEqual(g.relays, ["wss://relay.example.com", "wss://two.example.com"]);
  assert.equal(goalOpen(g, 1799999999), true);
  assert.equal(goalOpen(g, 1800000000), false);
  // 形の違うもの
  assert.equal(parseGoal(goalEvent({ kind: 1 })), null);
  assert.equal(parseGoal(goalEvent({ content: "  " })), null);
  assert.equal(parseGoal(goalEvent({ tags: [["amount", "abc"]] })), null);
  assert.equal(parseGoal(goalEvent({ tags: [["amount", "999"]] })), null);
  assert.equal(parseGoal(goalEvent({ tags: [] })), null);
  assert.equal(parseGoal(goalEvent({ id: "x" })), null);
  assert.equal(parseGoal(null), null);
  // 長い題は切る
  assert.equal(parseGoal(goalEvent({ content: "あ".repeat(500) }))!.title.length, 120);
});

test("投げ銭の瓶：作ったタグは読める・たまり具合・同じリクエストは 1 回だけ数える", () => {
  const tags = goalTags({ sats: 5000, relays: ["wss://relay.example.com"], closedAt: 1800000000, summary: "ひとこと" });
  const g = parseGoal(goalEvent({ tags, content: "瓶" }));
  assert.ok(g);
  assert.equal(g.sats, 5000);
  assert.equal(g.closedAt, 1800000000);
  assert.equal(g.summary, "ひとこと");
  assert.equal(jarFill(500, 1000), 0.5);
  assert.equal(jarFill(5000, 1000), 1);
  assert.equal(jarFill(10, 0), 0);
  const id = "a".repeat(64);
  const sum = sumGoalZaps(
    [
      { requestId: "r1", sats: 100, eventId: id },
      { requestId: "r1", sats: 100, eventId: id },
      { requestId: "r2", sats: 50, eventId: id },
      { requestId: "r3", sats: 999, eventId: "c".repeat(64) },
      { requestId: "r4", sats: -5, eventId: id },
    ],
    id,
  );
  assert.deepEqual(sum, { sats: 150, count: 2 });
});
