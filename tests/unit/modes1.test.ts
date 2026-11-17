// 表示モード（modes1）の計算（src/components/modes/modesMath.ts）
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  base64,
  chanDate,
  chanId,
  firstLine,
  hasMoreLines,
  hnOrder,
  hnPoints,
  hnRank,
  jstDateKey,
  jstYesterday,
  newspaperLayout,
  numberOldestFirst,
  parseTerminal,
  pasocomDate,
  pasocomNo,
  rpgPages,
  zapPoints,
} from "../../src/components/modes/modesMath";

const PK = "a".repeat(64);
const WD = ["日", "月", "火", "水", "木", "金", "土"];
// 2026-11-17 03:00:00 UTC = 2026-11-17 12:00:00 JST（火曜日）
const T = Date.UTC(2026, 10, 17, 3, 0, 0) / 1000;

test("日本時間の日付：UTC の 15 時で日が変わる", () => {
  assert.equal(jstDateKey(T), "2026-11-17");
  assert.equal(jstDateKey(Date.UTC(2026, 10, 16, 14, 59, 59) / 1000), "2026-11-16");
  assert.equal(jstDateKey(Date.UTC(2026, 10, 16, 15, 0, 0) / 1000), "2026-11-17");
});

test("きのう（日本時間）：始まりは前の日の 0 時、終わりは今日の 0 時", () => {
  const { start, end } = jstYesterday(T);
  assert.equal(end - start, 86400);
  assert.equal(jstDateKey(start), "2026-11-16");
  assert.equal(jstDateKey(end), "2026-11-17");
  assert.equal(jstDateKey(end - 1), "2026-11-16");
  // 0 時ちょうどでも同じ
  assert.deepEqual(jstYesterday(end), { start, end });
});

test("base64：Node の Buffer と同じ（パディングなし）", () => {
  for (const n of [0, 1, 2, 3, 4, 5, 32]) {
    const bytes = new Uint8Array(Array.from({ length: n }, (_v, i) => (i * 37 + 11) & 255));
    assert.equal(base64(bytes), Buffer.from(bytes).toString("base64").replace(/=+$/, ""), String(n));
  }
});

test("2 ちゃんねるの ID：公開鍵と日本時間の日付の SHA-256 の頭 8 文字。同じ日なら同じ、日が変われば変わる", () => {
  const id = chanId(PK, T);
  const expected = createHash("sha256").update(`noroshi-2ch:${PK}:2026-11-17`).digest("base64").slice(0, 8);
  assert.equal(id, expected);
  assert.equal(id.length, 8);
  // 同じ日の別の時刻（日本時間の 0:00〜23:59）
  assert.equal(chanId(PK, Date.UTC(2026, 10, 16, 15, 0, 0) / 1000), id);
  assert.equal(chanId(PK.toUpperCase(), T), id);
  // 次の日・別の人
  assert.notEqual(chanId(PK, T + 86400), id);
  assert.notEqual(chanId("b".repeat(64), T), id);
});

test("2 ちゃんねるの日付・パソコン通信の番号と日時（日本時間）", () => {
  assert.equal(chanDate(T, WD), "2026/11/17(火) 12:00:00");
  assert.equal(chanDate(T + 3661, ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]), "2026/11/17(Tue) 13:01:01");
  assert.equal(pasocomNo(1), "No.0001");
  assert.equal(pasocomNo(123), "No.0123");
  assert.equal(pasocomNo(12345), "No.12345");
  assert.equal(pasocomDate(T), "26/11/17 12:00");
});

test("本文の 1 行目：空の行を飛ばし、空白をつめ、長ければ「…」", () => {
  assert.equal(firstLine("\n\n  こんにちは   世界 \n2 行目"), "こんにちは 世界");
  assert.equal(firstLine(""), "");
  assert.equal(firstLine("\n \n"), "");
  assert.equal(firstLine("あ".repeat(10), 5), "あああああ…");
  assert.equal(firstLine("🔥".repeat(6), 5), "🔥🔥🔥🔥🔥…");
  assert.equal(hasMoreLines("1 行目\n\n2 行目"), true);
  assert.equal(hasMoreLines("1 行目\n\n"), false);
});

test("Hacker News の点：反応＋リポスト＋Zap（平方根）。壊れた値は 0", () => {
  assert.equal(zapPoints(0), 0);
  assert.equal(zapPoints(21), 1);
  assert.equal(zapPoints(2100), 15);
  assert.equal(zapPoints(-5), 0);
  assert.equal(zapPoints(Number.NaN), 0);
  assert.equal(hnPoints({ likes: 3, reposts: 2, zapSats: 2100 }), 20);
  assert.equal(hnPoints(undefined), 0);
  assert.equal(hnPoints({ likes: -1, reposts: Number.NaN, zapSats: 0 }), 0);
});

test("Hacker News の並び：点が多いほど上、同じ点なら新しいほど上、古いものは下がる", () => {
  assert.ok(hnRank(10, 3600) > hnRank(10, 7200));
  assert.ok(hnRank(10, 3600) > hnRank(1, 3600));
  const now = T;
  const order = hnOrder(
    [
      { id: "old-hot", points: 30, createdAt: now - 20 * 3600 },
      { id: "new-quiet", points: 0, createdAt: now - 60 },
      { id: "mid", points: 5, createdAt: now - 3600 },
      { id: "new-quiet-older", points: 0, createdAt: now - 120 },
    ],
    now,
  );
  assert.deepEqual(order, ["mid", "new-quiet", "new-quiet-older", "old-hot"]);
  // 同じ強さ・同じ時刻なら id の順（だれが見ても同じ並び）
  assert.deepEqual(hnOrder([{ id: "b", points: 1, createdAt: now }, { id: "a", points: 1, createdAt: now }], now), ["a", "b"]);
});

test("朝刊：一面は点のいちばん多いもの（同じ点なら早いもの）、残りは点の多い順", () => {
  const items = [
    { id: "a", points: 3, createdAt: 100 },
    { id: "b", points: 9, createdAt: 300 },
    { id: "c", points: 9, createdAt: 200 },
    { id: "d", points: 0, createdAt: 400 },
  ];
  const { front, rest } = newspaperLayout(items);
  assert.equal(front?.id, "c");
  assert.deepEqual(rest.map((r) => r.id), ["b", "a", "d"]);
  assert.deepEqual(newspaperLayout([]), { front: null, rest: [] });
});

test("番号は古いものから 1", () => {
  const m = numberOldestFirst(["newest", "mid", "oldest"]);
  assert.equal(m.get("oldest"), 1);
  assert.equal(m.get("newest"), 3);
});

test("ターミナルのコマンド：post・like・open・help・clear。Zap や知らないものは使い方を出す", () => {
  assert.deepEqual(parseTerminal("post こんにちは 世界"), { cmd: "post", text: "こんにちは 世界" });
  assert.deepEqual(parseTerminal("$ post hi"), { cmd: "post", text: "hi" });
  assert.deepEqual(parseTerminal("post"), { cmd: "bad", name: "post", usage: "post <text>" });
  assert.deepEqual(parseTerminal("like 3"), { cmd: "like", n: 3 });
  assert.deepEqual(parseTerminal("LIKE #12"), { cmd: "like", n: 12 });
  assert.deepEqual(parseTerminal("open 0"), { cmd: "bad", name: "open", usage: "open <n>" });
  assert.deepEqual(parseTerminal("open x"), { cmd: "bad", name: "open", usage: "open <n>" });
  assert.deepEqual(parseTerminal("open 1234567"), { cmd: "bad", name: "open", usage: "open <n>" });
  assert.deepEqual(parseTerminal("help"), { cmd: "help" });
  assert.deepEqual(parseTerminal("  "), { cmd: "empty" });
  assert.deepEqual(parseTerminal("clear"), { cmd: "clear" });
  assert.deepEqual(parseTerminal("zap 1 21"), { cmd: "bad", name: "zap" });
  assert.equal((parseTerminal("x".repeat(100)) as { name: string }).name.length, 20);
});

test("RPG のページ：入る長さごとに、句読点のあとで切る", () => {
  assert.deepEqual(rpgPages(""), [""]);
  assert.deepEqual(rpgPages("みじかい"), ["みじかい"]);
  const long = "あ".repeat(40) + "。" + "い".repeat(60);
  const pages = rpgPages(long, 70);
  assert.equal(pages[0], "あ".repeat(40) + "。");
  assert.equal(pages.join(""), long);
  for (const p of rpgPages("x".repeat(500), 70)) assert.ok([...p].length <= 70);
});
