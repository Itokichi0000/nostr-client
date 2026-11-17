// 酔っ払いガード（src/lib/play/drunkGuard.ts）：時間帯の判定と、計算問題
import assert from "node:assert/strict";
import { test } from "node:test";

import { GUARD_FROM, GUARD_TO, inGuardHours, makeQuiz } from "../../src/lib/play/drunkGuard";

/** 種から決まる乱数（mulberry32） */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("はじめの時間帯は 23 時〜5 時（日をまたぐ）", () => {
  assert.equal(GUARD_FROM, 23);
  assert.equal(GUARD_TO, 5);
  const on = (h: number) => inGuardHours(GUARD_FROM, GUARD_TO, h);
  assert.equal(on(22), false);
  assert.equal(on(23), true);
  assert.equal(on(0), true);
  assert.equal(on(4), true);
  // おわりの時は入らない（5 時ちょうどから出さない）
  assert.equal(on(5), false);
  assert.equal(on(12), false);
});

test("日をまたがない時間帯（1 時〜4 時）", () => {
  assert.equal(inGuardHours(1, 4, 0), false);
  assert.equal(inGuardHours(1, 4, 1), true);
  assert.equal(inGuardHours(1, 4, 3), true);
  assert.equal(inGuardHours(1, 4, 4), false);
  assert.equal(inGuardHours(1, 4, 23), false);
});

test("はじまりとおわりが同じなら、出さない", () => {
  for (let h = 0; h < 24; h++) assert.equal(inGuardHours(7, 7, h), false);
});

test("おかしな値：設定は、はじめの時間帯で見る。いまの時がおかしければ出さない", () => {
  assert.equal(inGuardHours(99, -1, 0), true);
  assert.equal(inGuardHours(Number.NaN, 5, 23), true);
  assert.equal(inGuardHours(1.5, 5, 12), false);
  assert.equal(inGuardHours("23" as unknown as number, 5, 2), true);
  assert.equal(inGuardHours(23, 5, 24), false);
  assert.equal(inGuardHours(23, 5, Number.NaN), false);
});

test("計算問題：2 けたの足し算。選択肢は 4 つで、正しい答えが 1 つだけ、重なりなし", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const q = makeQuiz(seeded(seed));
    assert.ok(q.a >= 10 && q.a <= 99 && q.b >= 10 && q.b <= 99, `2 けたでない（${q.a}＋${q.b}）`);
    assert.equal(q.answer, q.a + q.b);
    assert.equal(q.choices.length, 4);
    assert.equal(new Set(q.choices).size, 4);
    assert.equal(q.choices.filter((c) => c === q.answer).length, 1);
    for (const c of q.choices) assert.ok(Number.isInteger(c) && c > 0);
  }
});

test("計算問題：同じ乱数なら同じ問題。正しい答えの場所は、いつも同じではない", () => {
  assert.deepEqual(makeQuiz(seeded(42)), makeQuiz(seeded(42)));
  const places = new Set<number>();
  for (let seed = 1; seed <= 60; seed++) {
    const q = makeQuiz(seeded(seed));
    places.add(q.choices.indexOf(q.answer));
  }
  assert.equal(places.size, 4);
});

test("計算問題：乱数が端の値（0・1 に近い値）でも壊れない", () => {
  for (const r of [0, 0.999999999, 1, -1, Number.NaN]) {
    const q = makeQuiz(() => r);
    assert.equal(q.answer, q.a + q.b);
    assert.equal(new Set(q.choices).size, 4);
    assert.ok(q.choices.includes(q.answer));
  }
});
