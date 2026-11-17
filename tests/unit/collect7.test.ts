// 「集める・育てる・続ける」（まとまり collect7）の計算（src/lib/play/collectMath.ts・dailyTopics.ts・yearCard.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ACHIEVEMENTS,
  addToDex,
  canHello,
  cleanDex,
  cleanHelloLog,
  cleanUnlocked,
  compatScore,
  dailyIndex,
  DEX_MAX,
  emojiTagsOf,
  EMPTY_HELLO,
  fireLevel,
  fireScore,
  FIRE_STEPS,
  fnv1a,
  hashtagsOf,
  HELLO_DAILY_MAX,
  jstDay,
  milestoneToCelebrate,
  newlyUnlocked,
  nextMilestone,
  omikujiPick,
  progressOf,
  recordHello,
  toNextLevel,
  topicIndex,
  totalsOf,
  yearSummary,
} from "../../src/lib/play/collectMath";
import { DAILY_TOPICS } from "../../src/lib/play/dailyTopics";
import { clipText, layoutYearCard, yearCardFileName } from "../../src/lib/play/yearCard";
import { addToDay, currentStreak, emptyDay, shiftDay, type Days } from "../../src/lib/statsMath";

const https = (u: string) => u.startsWith("https://");
const pk = (n: number) => n.toString(16).padStart(64, "0");

function daysWith(entries: [string, Partial<ReturnType<typeof emptyDay>>][]): Days {
  const out: Days = {};
  for (const [k, v] of entries) out[k] = { ...emptyDay(), ...v };
  return out;
}

test("実績：id は重ならず、合計から解ける。新しく解いたものだけを返し、知らない id は捨てる", () => {
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length);
  assert.ok(ACHIEVEMENTS.length >= 10 && ACHIEVEMENTS.length <= 15);
  const empty = totalsOf({});
  assert.deepEqual(newlyUnlocked(empty, {}), []);
  const days = daysWith([
    ["2026-11-10", { posts: 2, reactions: 3 }],
    ["2026-11-11", { posts: 1, replies: 1 }],
    ["2026-11-12", { posts: 1, zapsIn: 1, satsIn: 21 }],
    ["2026-11-20", { posts: 1 }],
  ]);
  const t = totalsOf(days);
  assert.equal(t.posts, 5);
  assert.equal(t.longest, 3);
  assert.equal(t.activeDays, 4);
  assert.deepEqual(newlyUnlocked(t, {}), ["post1", "streak3", "react1", "reply1", "zapIn1"]);
  assert.deepEqual(newlyUnlocked(t, { post1: 1, react1: 2 }), ["streak3", "reply1", "zapIn1"]);
  const post10 = ACHIEVEMENTS.find((a) => a.id === "post10")!;
  assert.equal(progressOf(post10, t), 0.5);
  assert.deepEqual(cleanUnlocked({ post1: 1700000000, nope: 1, react1: "x", zapIn1: -3, constructor: 5 }), { post1: 1700000000 });
  assert.deepEqual(cleanUnlocked(null), {});
  assert.deepEqual(cleanUnlocked([1, 2]), {});
});

test("育つ焚き火：新しい日ほど重く、放っておくと小さくなる。1 日の点には上限がある", () => {
  const today = "2026-11-17";
  assert.equal(fireScore({}, today), 0);
  assert.equal(fireLevel(0), 0);
  // 今日 1 投稿 = 3 点 → くすぶり
  const one = daysWith([[today, { posts: 1 }]]);
  assert.equal(fireScore(one, today), 3);
  assert.equal(fireLevel(fireScore(one, today)), 1);
  // 同じ投稿でも 6 日前なら 1/7 の重み
  const old = daysWith([[shiftDay(today, -6), { posts: 1 }]]);
  assert.equal(fireScore(old, today), 0.4);
  // 7 日より前は数えない
  assert.equal(fireScore(daysWith([[shiftDay(today, -7), { posts: 50 }]]), today), 0);
  // 1 日の点は 30 まで
  assert.equal(fireScore(daysWith([[today, { posts: 100 }]]), today), 30);
  // 毎日よく投稿・交流していれば大焚き火
  const busy = daysWith(Array.from({ length: 7 }, (_x, i) => [shiftDay(today, -i), { posts: 3, replies: 2, reactions: 5 }] as [string, object]));
  assert.equal(fireLevel(fireScore(busy, today)), 4);
  assert.equal(toNextLevel(fireScore(busy, today)), null);
  assert.equal(toNextLevel(3), FIRE_STEPS[2] - 3);
  for (let i = 0; i < FIRE_STEPS.length; i++) assert.equal(fireLevel(FIRE_STEPS[i]), i);
});

test("gm ストリーク：今日投稿して節目に届いたら、そのひと続きで 1 回だけ祝う", () => {
  const today = "2026-11-17";
  let days: Days = {};
  for (let i = 0; i < 7; i++) days = addToDay(days, shiftDay(today, -i), "posts", 1);
  const s = currentStreak(days, today);
  assert.deepEqual(s, { days: 7, atRisk: false });
  const c = milestoneToCelebrate(s, today, []);
  assert.deepEqual(c, { milestone: 7, key: `7:${shiftDay(today, -6)}` });
  assert.equal(milestoneToCelebrate(s, today, [c!.key]), null);
  // 次の日、まだ投稿していない（atRisk）なら祝わない
  assert.equal(milestoneToCelebrate(currentStreak(days, shiftDay(today, 1)), shiftDay(today, 1), []), null);
  // 6 日では祝わない・いくつも越えていたらいちばん大きい節目
  assert.equal(milestoneToCelebrate({ days: 6, atRisk: false }, today, []), null);
  assert.equal(milestoneToCelebrate({ days: 45, atRisk: false }, today, [])?.milestone, 30);
  assert.equal(nextMilestone(8), 30);
  assert.equal(nextMilestone(100), null);
});

test("日付で決める：日本時間の日付・FNV-1a・今日のお題とフォローおみくじは同じ入力なら同じ", () => {
  assert.equal(fnv1a(""), 0x811c9dc5);
  assert.equal(fnv1a("a"), 0xe40c292c);
  assert.equal(fnv1a("foobar"), 0xbf9cf968);
  // UTC 2026-11-16 15:00 は日本時間で 11-17 の 0 時
  assert.equal(jstDay(Date.UTC(2026, 10, 16, 15, 0) / 1000), "2026-11-17");
  assert.equal(jstDay(Date.UTC(2026, 10, 16, 14, 59) / 1000), "2026-11-16");
  assert.equal(dailyIndex("x", 0), -1);
  const i = topicIndex("2026-11-17", DAILY_TOPICS.length);
  assert.equal(i, fnv1a("noroshi-topic:2026-11-17") % DAILY_TOPICS.length);
  assert.equal(topicIndex("2026-11-17", DAILY_TOPICS.length), i);
  // 1 か月で、いくつかのお題に散らばる
  const seen = new Set(Array.from({ length: 30 }, (_x, d) => topicIndex(shiftDay("2026-11-01", d), DAILY_TOPICS.length)));
  assert.ok(seen.size >= 15, `${seen.size}`);
  for (const [ja, en] of DAILY_TOPICS) assert.ok(ja.length > 0 && en.length > 0 && ja.length <= 40);
  // おみくじは候補の並びによらない
  const c = [pk(3), pk(1), pk(2), pk(1)];
  const a = omikujiPick(c, "2026-11-17", pk(9));
  assert.equal(a, omikujiPick([pk(2), pk(1), pk(3)], "2026-11-17", pk(9)));
  assert.ok(a && [pk(1), pk(2), pk(3)].includes(a));
  assert.equal(omikujiPick([], "2026-11-17", pk(9)), null);
});

test("相性チェック：共通のフォロー・タグ・やりとりで 0〜100", () => {
  const zero = compatScore({ myFollows: [], theirFollows: [], myTags: [], theirTags: [], interactions: 0 });
  assert.equal(zero.score, 0);
  const full = compatScore({
    myFollows: Array.from({ length: 10 }, (_x, i) => pk(i)),
    theirFollows: Array.from({ length: 10 }, (_x, i) => pk(i)),
    myTags: ["Bitcoin", "nostr", "art", "music", "coffee"],
    theirTags: ["bitcoin", "NOSTR", "art", "music", "coffee", "cats"],
    interactions: 20,
  });
  assert.equal(full.score, 100);
  assert.equal(full.commonFollows, 10);
  assert.deepEqual(full.commonTags, ["art", "bitcoin", "coffee", "music", "nostr"]);
  const some = compatScore({ myFollows: [pk(1), pk(2)], theirFollows: [pk(2), pk(3)], myTags: ["a"], theirTags: ["a"], interactions: 5 });
  // フォロー 1/5×40=8・タグ 1/5×30=6・やりとり 5/10×30=15
  assert.equal(some.score, 29);
  assert.deepEqual(some.parts, { follows: 8, tags: 6, talk: 15 });
  assert.equal(compatScore({ myFollows: [], theirFollows: [], myTags: [], theirTags: [], interactions: Number.NaN }).score, 0);
  assert.deepEqual(hashtagsOf([[["t", "Nostr"], ["p", "x"], ["t", ""]], [["t", "nostr"], ["t", "x".repeat(41)], ["t", "art"]]]), ["nostr", "art"]);
});

test("絵文字図鑑：NIP-30 の emoji タグから、名前の形と URL を確かめて拾う。同じ画像は 1 つ・上限 500", () => {
  const tags = [
    ["emoji", "noroshi", "https://example.com/a.png"],
    ["emoji", "bad name", "https://example.com/b.png"],
    ["emoji", "http", "http://example.com/c.png"],
    ["emoji", "space", "https://example.com/d e.png"],
    ["emoji", "ok_2", "https://example.com/e.png"],
    ["p", "x"],
  ];
  const found = emojiTagsOf(tags, https);
  assert.deepEqual(found, [
    { code: "noroshi", url: "https://example.com/a.png" },
    { code: "ok_2", url: "https://example.com/e.png" },
  ]);
  const first = addToDex([], found, 100);
  assert.equal(first.added, 2);
  const again = addToDex(first.list, [{ code: "other", url: "https://example.com/a.png" }], 200);
  assert.equal(again.added, 0);
  assert.equal(again.list, first.list);
  const full = Array.from({ length: DEX_MAX }, (_x, i) => ({ code: `e${i}`, url: `https://x.test/${i}.png`, at: 1 }));
  assert.equal(addToDex(full, [{ code: "new", url: "https://x.test/new.png" }], 2).added, 0);
  assert.deepEqual(cleanDex([{ code: "a", url: "https://x/a.png", at: 1 }, { code: "a", url: "https://x/a.png", at: 2 }, { code: "b c", url: "https://x/b.png", at: 1 }, null, "x"], https), [{ code: "a", url: "https://x/a.png", at: 1 }]);
  assert.deepEqual(cleanDex({}, https), []);
});

test("はじめましてボタン：同じ人には 1 回だけ・1 日 10 回まで。日が変わると数え直す", () => {
  const today = "2026-11-17";
  let log = EMPTY_HELLO;
  assert.equal(canHello(log, pk(1), today), "ok");
  log = recordHello(log, pk(1), today);
  assert.equal(canHello(log, pk(1), today), "already");
  for (let i = 2; i <= HELLO_DAILY_MAX; i++) log = recordHello(log, pk(i), today);
  assert.equal(log.count, HELLO_DAILY_MAX);
  assert.equal(canHello(log, pk(99), today), "limit");
  assert.equal(canHello(log, pk(99), shiftDay(today, 1)), "ok");
  assert.equal(recordHello(log, pk(99), shiftDay(today, 1)).count, 1);
  assert.deepEqual(cleanHelloLog({ greeted: [pk(1), "zz", 3], day: "2026-11-17", count: 4 }), { greeted: [pk(1)], day: "2026-11-17", count: 4 });
  assert.deepEqual(cleanHelloLog("x"), { greeted: [], day: "", count: 0 });
});

test("年間まとめ：その年の日付だけを数え、いちばんの月・曜日・連続日数を出す", () => {
  const counts: [string, number][] = [
    ["2026-01-05", 2], // 月曜
    ["2026-01-06", 1],
    ["2026-01-07", 1],
    ["2026-03-02", 5], // 月曜
    ["2025-12-31", 9],
    ["bad", 3],
  ];
  const s = yearSummary(counts, 2026);
  assert.equal(s.total, 9);
  assert.equal(s.activeDays, 4);
  assert.equal(s.bestMonth, 2);
  assert.equal(s.monthly[0], 4);
  assert.equal(s.bestWeekday, 0);
  assert.equal(s.weekdays[0], 7);
  assert.equal(s.longest, 3);
  const none = yearSummary([], 2026);
  assert.equal(none.bestMonth, null);
  assert.equal(none.bestWeekday, null);
});

test("年間まとめのカード：白い地・行は 6 つまで・長い文は切る", () => {
  const card = layoutYearCard({
    title: "2026 年の Noroshi",
    name: "あ".repeat(40),
    big: "1,234",
    bigLabel: "投稿",
    rows: Array.from({ length: 9 }, (_x, i) => ({ label: `行 ${i}`, value: String(i) })),
    monthly: [1, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 12],
    monthNames: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"],
    tint: "#ffd84d",
  });
  assert.deepEqual(card.sheet, { w: 1000, h: 1250 });
  const texts = card.items.filter((i) => i.k === "text").map((i) => (i.k === "text" ? i.text : ""));
  assert.ok(texts.includes("行 5") && !texts.includes("行 6"));
  assert.ok(texts.some((x) => x.endsWith("…") && x.startsWith("あ")));
  assert.equal(clipText("abc", 10), "abc");
  assert.equal(clipText("あいうえお", 3), "あいう…");
  assert.equal(yearCardFileName(2026), "noroshi-2026.png");
});
