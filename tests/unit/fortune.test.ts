// サイコロ投稿・おみくじ投稿：結果を投稿の id から決める（src/lib/play/fortune.ts）
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { DICE_KINDS, diceOf, diceRoll, diceSides, diceTag, hasOmikuji, isDiceKind, OMIKUJI_RANKS, OMIKUJI_WORDS, omikujiFromId, omikujiTag, rollFromId } from "../../src/lib/play/fortune";

/** ためしの id（本物と同じ、SHA-256 の 16 進数） */
const idOf = (n: number) => createHash("sha256").update(`noroshi-fortune-${n}`).digest("hex");
/** 4 バイトずつ 8 つの数から id を作る */
const idFrom = (...words: number[]) => Array.from({ length: 8 }, (_x, i) => (words[i] ?? 0).toString(16).padStart(8, "0")).join("");

test("サイコロのタグ：d6・d20・d100 だけ。知らない値は捨てる", () => {
  assert.deepEqual([...DICE_KINDS], ["d6", "d20", "d100"]);
  assert.deepEqual(diceTag("d20"), ["noroshi-dice", "d20"]);
  assert.equal(diceOf([diceTag("d100")]), "d100");
  for (const bad of ["d4", "D6", "6", "", "d1000000", "constructor"]) {
    assert.equal(isDiceKind(bad), false, bad);
    assert.equal(diceOf([["noroshi-dice", bad]]), null, bad);
  }
  assert.equal(diceOf([["noroshi-dice"]]), null);
  assert.equal(diceOf([]), null);
  assert.equal(diceOf([["noroshi-dice", "d7"], ["noroshi-dice", "d6"]]), "d6");
  assert.deepEqual(DICE_KINDS.map(diceSides), [6, 20, 100]);
});

test("id から振る：先頭の 4 バイトの数を面の数で割ったあまり + 1（決まった id には決まった目）", () => {
  // 先頭の 4 バイトが 0 → 1、5 → 6、6 → 1
  assert.equal(rollFromId(idFrom(0), 6), 1);
  assert.equal(rollFromId(idFrom(5), 6), 6);
  assert.equal(rollFromId(idFrom(6), 6), 1);
  assert.equal(rollFromId(idFrom(0x0000_0063), 100), 100);
  assert.equal(rollFromId(idFrom(0x0000_0064), 100), 1);
  // 同じ id は、いつも同じ目
  const id = idOf(1);
  assert.equal(diceRoll(id, "d20"), diceRoll(id, "d20"));
  assert.equal(diceRoll(id, "d6"), (parseInt(id.slice(0, 8), 16) % 6) + 1);
});

test("id から振る：かたよりの出る端の数は使わず、次の 4 バイトを使う", () => {
  // 6 面：floor(2^32 / 6) * 6 = 4294967292。それ以上（0xfffffffc〜）は、はずれ
  assert.equal(rollFromId(idFrom(0xffff_fffb), 6), (0xffff_fffb % 6) + 1);
  assert.equal(rollFromId(idFrom(0xffff_fffc, 2), 6), 3);
  assert.equal(rollFromId(idFrom(0xffff_ffff, 0xffff_ffff, 4), 6), 5);
  // 8 つとも、はずれ（まず起きない）：はじめの数で決める
  assert.equal(rollFromId("f".repeat(64), 6), (0xffff_ffff % 6) + 1);
  // from：使いはじめる番
  assert.equal(rollFromId(idFrom(0, 0, 7), 100, 2), 8);
});

test("id から振る：おかしな id・面の数では、結果を出さない", () => {
  const id = idOf(2);
  for (const bad of ["", "abc", id.slice(1), `${id}0`, id.toUpperCase(), `${id.slice(0, 63)}g`]) assert.equal(rollFromId(bad, 6), null, bad);
  assert.equal(rollFromId(undefined as unknown as string, 6), null);
  for (const sides of [0, 1, -6, 2.5, Number.NaN, 1e9]) assert.equal(rollFromId(id, sides), null, String(sides));
  for (const from of [-1, 8, 1.5]) assert.equal(rollFromId(id, 6, from), null, String(from));
  assert.equal(diceRoll("x", "d6"), null);
});

test("サイコロ：目はいつも 1〜面の数。たくさん振ると、どの目もだいたい同じだけ出る", () => {
  const counts = Array.from({ length: 6 }, () => 0);
  const N = 12_000;
  for (let i = 0; i < N; i++) {
    const roll = diceRoll(idOf(i), "d6")!;
    assert.ok(Number.isInteger(roll) && roll >= 1 && roll <= 6);
    counts[roll - 1]++;
    const d100 = diceRoll(idOf(i), "d100")!;
    assert.ok(d100 >= 1 && d100 <= 100);
    const d20 = diceRoll(idOf(i), "d20")!;
    assert.ok(d20 >= 1 && d20 <= 20);
  }
  // 1 つの目は 2000 回ほど。大きくはずれない（±12%）
  for (const c of counts) assert.ok(Math.abs(c - N / 6) < (N / 6) * 0.12, `かたより：${counts.join(",")}`);
});

test("おみくじの表：重みは合わせて 100、ひとことは調子ごとに 6 つ（数を変えると、前の投稿の結果が変わる）", () => {
  assert.equal(OMIKUJI_RANKS.reduce((a, r) => a + r.weight, 0), 100);
  assert.equal(new Set(OMIKUJI_RANKS.map((r) => r.id)).size, OMIKUJI_RANKS.length);
  assert.deepEqual(OMIKUJI_RANKS.map((r) => r.label), ["大吉", "中吉", "小吉", "吉", "末吉", "凶", "大凶"]);
  for (const tone of ["good", "mid", "bad"] as const) {
    assert.equal(OMIKUJI_WORDS[tone].length, 6);
    assert.equal(new Set(OMIKUJI_WORDS[tone]).size, 6);
  }
});

test("おみくじ：運勢は 2 番の 4 バイト、ひとことは 4 番の 4 バイトから（決まった id には決まった結果）", () => {
  assert.deepEqual(omikujiTag(), ["noroshi-omikuji", "1"]);
  assert.equal(hasOmikuji([omikujiTag()]), true);
  assert.equal(hasOmikuji([["noroshi-omikuji", "2"]]), false);
  // 2 番が 0 → 1（大吉は 1〜16）。4 番が 0 → ひとことの 1 つ目
  const top = omikujiFromId(idFrom(9, 9, 0, 9, 0))!;
  assert.equal(top.rank.id, "daikichi");
  assert.equal(top.word, OMIKUJI_WORDS.good[0]);
  // 境目：16 → 大吉、17 → 中吉、36 → 中吉、37 → 小吉、98 → 凶、99・100 → 大凶
  const rankAt = (pick: number) => omikujiFromId(idFrom(0, 0, pick - 1, 0, 0))!.rank.id;
  assert.deepEqual([16, 17, 36, 37, 56, 57, 78, 79, 90, 91, 98, 99, 100].map(rankAt), ["daikichi", "chukichi", "chukichi", "shokichi", "shokichi", "kichi", "kichi", "suekichi", "suekichi", "kyo", "kyo", "daikyo", "daikyo"]);
  // ひとことは、運勢の調子の表から
  const bad = omikujiFromId(idFrom(0, 0, 98, 0, 5))!;
  assert.equal(bad.rank.tone, "bad");
  assert.equal(bad.word, OMIKUJI_WORDS.bad[5]);
  // サイコロ（0 番）を変えても、おみくじは変わらない
  assert.deepEqual(omikujiFromId(idFrom(1, 2, 40, 3, 2)), omikujiFromId(idFrom(7, 2, 40, 3, 2)));
  assert.equal(omikujiFromId("xyz"), null);
});

test("おみくじ：たくさん引くと、重みのとおりに出る", () => {
  const counts: Record<string, number> = {};
  const N = 20_000;
  for (let i = 0; i < N; i++) {
    const r = omikujiFromId(idOf(i))!;
    counts[r.rank.id] = (counts[r.rank.id] ?? 0) + 1;
    assert.ok(OMIKUJI_WORDS[r.rank.tone].includes(r.word));
  }
  for (const rank of OMIKUJI_RANKS) {
    const want = (N * rank.weight) / 100;
    // 少ない運勢（大凶は 400 回ほど）も入れて、±25% まで
    assert.ok(Math.abs((counts[rank.id] ?? 0) - want) < want * 0.25, `${rank.label}：${counts[rank.id]}（めやす ${want}）`);
  }
});
