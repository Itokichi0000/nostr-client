// ダブルタップの見分け（src/lib/tapGesture.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { createTapGate, DOUBLE_TAP_MS } from "../../src/lib/tapGesture";

/** 押す（触れる → 離す）。触れたときに 2 回目と決まったか、離したときの答えを返す */
function tap(gate: ReturnType<typeof createTapGate>, downAt: number, holdMs: number) {
  const second = gate.pressIn(downAt);
  return { second, result: gate.press(downAt + holdMs) };
}

test("ふつうの速さのダブルタップ（押す 110ms・間 160ms）は 2 回目と決まる（離すから離すまでは 270ms で、前は 1 回の押し 2 つだった）", () => {
  const gate = createTapGate(DOUBLE_TAP_MS);
  assert.equal(tap(gate, 0, 110).result, "single");
  const second = tap(gate, 110 + 160, 110);
  assert.equal(second.second, true);
  assert.equal(second.result, "double");
});

test("間があいたら（離してから 260ms をこえて触れた）1 回の押し", () => {
  const gate = createTapGate(DOUBLE_TAP_MS);
  assert.equal(tap(gate, 0, 100).result, "single");
  const later = tap(gate, 100 + DOUBLE_TAP_MS + 1, 100);
  assert.equal(later.second, false);
  assert.equal(later.result, "single");
});

test("1 回目の待ちが終わったあと（onSingle を呼んだ）の押しは、窓の中でも 1 回目", () => {
  const gate = createTapGate(DOUBLE_TAP_MS);
  tap(gate, 0, 100);
  gate.settle();
  assert.equal(tap(gate, 200, 100).result, "single");
});

test("3 回続けて押すと、2 回目がダブルタップで、3 回目は新しい 1 回目", () => {
  const gate = createTapGate(DOUBLE_TAP_MS);
  assert.equal(tap(gate, 0, 80).result, "single");
  assert.equal(tap(gate, 200, 80).result, "double");
  assert.equal(tap(gate, 400, 80).result, "single");
});

test("2 回目がスクロールなどで取り消された（離さなかった）ら、次の押しは 1 回目から", () => {
  const gate = createTapGate(DOUBLE_TAP_MS);
  tap(gate, 0, 80);
  assert.equal(gate.pressIn(150), true);
  // press が来ないまま、ずっとあとに次の押し
  assert.equal(tap(gate, 2000, 80).result, "single");
});
