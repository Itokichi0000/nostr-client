// みんなで遊ぶ（まとまり live8）：一斉投稿の時刻・深夜・焚き火部屋・乾杯・じゃんけん・返信のつながり・チェックイン
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { test } from "node:test";

import { CUSTOM_KINDS, CUSTOM_TAGS, LIVE_KINDS } from "../../src/nostr/customEvents";
import { commitTag, HANDS, jankenCommit, jankenResults, judge, moveTag, newSalt, readCommit, readMove, readReveal, revealMatches, revealTag } from "../../src/lib/play/janken";
import {
  bigBangAt,
  bigBangToday,
  BIGBANG_WINDOW,
  campfireRoomOf,
  campfireTags,
  cleanRoom,
  findNaddr,
  freshEnough,
  inBigBang,
  isMidnight,
  jstDay,
  jstMidnight,
  kanpaiPartners,
  midnightOpensIn,
  midnightStart,
  nextMorning,
  notePresence,
  presentNow,
  PRESENCE_TTL,
  seatAngles,
  upcomingBigBangs,
  withMorningExpiry,
} from "../../src/lib/play/liveMath";
import { readChain } from "../../src/lib/play/replyChain";

const names = { commit: CUSTOM_TAGS.janken, move: CUSTOM_TAGS.jankenMove, reveal: CUSTOM_TAGS.jankenReveal };

test("一斉投稿：その日の時刻は sha256 から決まり、日本時間の 9:00〜21:59 に入る（だれが計算しても同じ）", () => {
  // アプリのコードとは別に、node:crypto で同じ決め方をなぞる
  const ref = (day: string) => {
    const h = createHash("sha256").update(`noroshi-bigbang:${day}`).digest();
    return Date.parse(`${day}T00:00:00Z`) / 1000 - 9 * 3600 + (9 * 60 + (h.readUInt32BE(0) % 780)) * 60;
  };
  for (const day of ["2026-11-17", "2026-01-01", "2027-02-28", "2028-02-29"]) {
    const at = bigBangAt(day);
    assert.equal(at, ref(day));
    const jst = new Date((at + 9 * 3600) * 1000);
    const minutes = jst.getUTCHours() * 60 + jst.getUTCMinutes();
    assert.ok(minutes >= 9 * 60 && minutes < 22 * 60, `${day} は ${minutes} 分`);
    assert.equal(jstDay(at), day);
    assert.equal(at % 60, 0);
  }
  // 形の違う日付
  assert.ok(Number.isNaN(bigBangAt("2026/11/17")));
  assert.ok(Number.isNaN(jstMidnight("x")));
  // 日がちがえば、たいてい時刻もちがう
  const times = new Set(Array.from({ length: 10 }, (_x, i) => bigBangAt(jstDay(1_800_000_000 + i * 86400)) % 86400));
  assert.ok(times.size >= 8);
});

test("一斉投稿：前後 5 分の中か・これからの時刻", () => {
  const b = bigBangToday(1_800_000_000);
  assert.equal(b.to - b.from, BIGBANG_WINDOW * 2);
  assert.equal(inBigBang(b.at), true);
  assert.equal(inBigBang(b.at - BIGBANG_WINDOW), true);
  assert.equal(inBigBang(b.at + BIGBANG_WINDOW + 1), false);
  const before = upcomingBigBangs(b.at - 60, 3);
  assert.equal(before.length, 3);
  assert.equal(before[0].at, b.at);
  const after = upcomingBigBangs(b.at + 1, 2);
  assert.equal(after[0].day, jstDay(b.at + 86400));
  assert.ok(after.every((x) => x.at > b.at));
});

test("深夜：0〜4 時だけ。始まり・朝 5 時・開くまでの時間（端末の時刻）", () => {
  const at = (h: number, m = 0) => new Date(2026, 10, 17, h, m, 0);
  assert.equal(isMidnight(at(0)), true);
  assert.equal(isMidnight(at(4, 59)), true);
  assert.equal(isMidnight(at(5)), false);
  assert.equal(isMidnight(at(23, 59)), false);
  assert.equal(midnightStart(at(2, 30)), at(0).getTime() / 1000);
  assert.equal(nextMorning(at(2, 30)), at(5).getTime() / 1000);
  assert.equal(nextMorning(at(22)), new Date(2026, 10, 18, 5, 0, 0).getTime() / 1000);
  assert.equal(midnightOpensIn(at(1)), 0);
  assert.equal(midnightOpensIn(at(23)), 3600);
  // 期限：前からあれば早いほう
  const morning = at(5).getTime() / 1000;
  assert.deepEqual(withMorningExpiry([["t", "x"]], morning), [["t", "x"], ["expiration", String(morning)]]);
  assert.deepEqual(withMorningExpiry([["expiration", String(morning - 100)]], morning), [["expiration", String(morning - 100)]]);
  assert.deepEqual(withMorningExpiry([["expiration", String(morning + 100)]], morning), [["expiration", String(morning)]]);
});

test("焚き火部屋：部屋の名前・タグ・「いる」の記録と 2 分で消える・席", () => {
  assert.equal(cleanRoom("  ひろば "), "ひろば");
  assert.equal(cleanRoom(""), null);
  assert.equal(cleanRoom("a".repeat(25)), null);
  assert.equal(cleanRoom("あ".repeat(24)), "あ".repeat(24));
  assert.equal(cleanRoom("a\nb"), null);
  assert.equal(cleanRoom("a​b"), null);
  assert.equal(cleanRoom(3), null);
  const tags = campfireTags("ひろば", CUSTOM_TAGS.campfire, CUSTOM_TAGS.campfireRoom);
  assert.deepEqual(tags, [["t", "noroshi-campfire"], ["noroshi-room", "ひろば"]]);
  assert.equal(campfireRoomOf(tags, CUSTOM_TAGS.campfire, CUSTOM_TAGS.campfireRoom), "ひろば");
  assert.equal(campfireRoomOf([["noroshi-room", "ひろば"]], CUSTOM_TAGS.campfire, CUSTOM_TAGS.campfireRoom), null);
  assert.equal(freshEnough(1000, 1200), true);
  assert.equal(freshEnough(1000, 1000 + 301), false);
  assert.equal(freshEnough(undefined, 1000), false);

  let p = notePresence({}, "a", 1000);
  p = notePresence(p, "b", 1030);
  p = notePresence(p, "a", 1010);
  assert.deepEqual(presentNow(p, 1040), ["b", "a"]);
  assert.deepEqual(presentNow(p, 1010 + PRESENCE_TTL + 1), ["b"]);
  // 古いものは、次に届いたときに消える
  p = notePresence(p, "c", 1000 + PRESENCE_TTL + 40);
  assert.deepEqual(Object.keys(p).sort(), ["c"]);
  assert.equal(seatAngles(0).length, 0);
  assert.equal(seatAngles(4).length, 4);
  assert.ok(Math.abs(seatAngles(4)[0] + Math.PI / 2) < 1e-9);
});

test("乾杯：前後 10 秒に押したほかの人だけ（1 人 1 回）", () => {
  const cheers = [
    { pubkey: "me", at: 100 },
    { pubkey: "a", at: 95 },
    { pubkey: "a", at: 101 },
    { pubkey: "b", at: 111 },
    { pubkey: "c", at: 89 },
  ];
  assert.deepEqual(kanpaiPartners(cheers, 100, "me"), ["a"]);
  assert.deepEqual(kanpaiPartners(cheers, 105, "me"), ["a", "b"]);
});

test("じゃんけん：コミットと明かした手の確かめ・勝ち負け・タグの読み書き", () => {
  const salt = newSalt();
  assert.match(salt, /^[0-9a-f]{32}$/);
  const c = jankenCommit("rock", salt);
  assert.match(c, /^[0-9a-f]{64}$/);
  assert.equal(c, createHash("sha256").update(`noroshi-janken:v1:rock:${salt}`).digest("hex"));
  assert.equal(revealMatches(c, { hand: "rock", salt }), true);
  assert.equal(revealMatches(c, { hand: "paper", salt }), false);

  assert.deepEqual(commitTag(names, c), ["noroshi-janken", "v1", c]);
  assert.equal(readCommit([commitTag(names, c)], names), c);
  assert.equal(readCommit([["noroshi-janken", "v2", c]], names), null);
  assert.equal(readCommit([["noroshi-janken", "v1", "zz"]], names), null);
  assert.equal(readMove([moveTag(names, "paper")], names), "paper");
  assert.equal(readMove([["noroshi-janken-move", "gun"]], names), null);
  assert.deepEqual(readReveal([revealTag(names, "rock", salt)], names), { hand: "rock", salt });
  assert.equal(readReveal([["noroshi-janken-reveal", "rock", "short"]], names), null);

  // 勝ち負けの表
  assert.equal(judge("rock", "scissors"), 1);
  assert.equal(judge("scissors", "paper"), 1);
  assert.equal(judge("paper", "rock"), 1);
  assert.equal(judge("rock", "paper"), -1);
  for (const h of HANDS) assert.equal(judge(h, h), 0);

  const moves = [
    { pubkey: "b", hand: "scissors" as const, at: 10 },
    { pubkey: "b", hand: "paper" as const, at: 11 },
    { pubkey: "author", hand: "paper" as const, at: 12 },
    { pubkey: "c", hand: "rock" as const, at: 13 },
    { pubkey: "late", hand: "paper" as const, at: 30 },
  ];
  const r = jankenResults(c, "author", { hand: "rock", salt, at: 20 }, moves);
  assert.deepEqual(r, {
    hand: "rock",
    outcomes: [
      { pubkey: "b", hand: "scissors", result: 1 },
      { pubkey: "c", hand: "rock", result: 0 },
    ],
  });
  // ハッシュが合わない・明かしていないときは出さない
  assert.equal(jankenResults(c, "author", { hand: "paper", salt, at: 20 }, moves), null);
  assert.equal(jankenResults(c, "author", null, moves), null);
});

test("返信のつながり：いちばん長い 1 本が本筋、同じ長さは早いほう、分かれたものはほかの続き", () => {
  const n = (id: string, parent: string | null, at: number) => ({ id, parent, at });
  //   root ─ a ─ b ─ c
  //            └ d          （a から分かれた d）
  //        ─ e ─ f          （根から分かれた e。短い）
  //   x は親がわからない → 根に付ける
  const chain = readChain("root", [n("a", "root", 1), n("b", "a", 2), n("c", "b", 3), n("d", "a", 4), n("e", "root", 2), n("f", "e", 3), n("x", "zzz", 9)]);
  assert.deepEqual(chain.main, ["root", "a", "b", "c"]);
  assert.deepEqual(chain.branches, [
    { from: 0, parent: "root", id: "e" },
    { from: 0, parent: "root", id: "x" },
    { from: 1, parent: "a", id: "d" },
  ]);
  // 分かれた続きから読み直す：根から d までは通り、その先は長いほう
  const nodes = [n("a", "root", 1), n("b", "a", 2), n("c", "b", 3), n("d", "a", 4), n("g", "d", 5)];
  assert.deepEqual(readChain("root", nodes, "d").main, ["root", "a", "d", "g"]);
  assert.deepEqual(readChain("root", nodes, "d").branches, [{ from: 1, parent: "a", id: "b" }]);
  assert.deepEqual(readChain("root", nodes, "nope").main, ["root", "a", "b", "c"]);
  // 同じ長さなら早く書かれたほう
  assert.deepEqual(readChain("r", [n("p", "r", 5), n("q", "r", 3)]).main, ["r", "q"]);
  // 返信がない・輪になっている（根からたどれない）
  assert.deepEqual(readChain("r", []).main, ["r"]);
  assert.deepEqual(readChain("r", [n("u", "v", 1), n("v", "u", 2)]).main, ["r"]);
});

test("チェックイン：本文の中の naddr を読む", () => {
  const naddr = "naddr1qqxnzdesxqmnxvpexqunzvpcqyt8wumn8ghj7un9d3shjtnwdaehgu3wvfskueqzypve7elhmamff3sr5mgxxms4a0rppkmhmn7504h96pfcdkpplvl2jqcyqqq8vgqhjp8q5";
  assert.equal(findNaddr(`チェックインしました：会場\nnostr:${naddr}`), naddr);
  assert.equal(findNaddr(`nostr:${naddr}。おまけ`), naddr);
  assert.equal(findNaddr("naddr はない"), null);
  assert.equal(findNaddr("nostr:naddr1abc"), null);
  // 長い本文でも先頭から 1 回だけ
  assert.equal(findNaddr("x".repeat(100_000)), null);
});

test("独自の一時イベント：kind 20000〜29999 で、ほかの独自の kind と重ならず、仕様書にある", () => {
  const doc = fs.readFileSync(new URL("../../docs/custom-events.md", import.meta.url), "utf8");
  const others = new Set<number>(Object.values(CUSTOM_KINDS));
  for (const k of Object.values(LIVE_KINDS)) {
    assert.ok(k >= 20000 && k < 30000, `kind ${k} が一時イベントの範囲でない`);
    assert.ok(!others.has(k));
    assert.ok(doc.includes(String(k)), `kind ${k} が仕様書にない`);
  }
  assert.equal(new Set(Object.values(LIVE_KINDS)).size, Object.values(LIVE_KINDS).length);
});
