import { test } from "node:test";
import assert from "node:assert/strict";

import { MOTION, flingMs, pressHoldLeft, rubberBand } from "../../src/components/motionTokens.ts";

test("rubberBand：引くほど伸びにくくなり、dimension より先へは行かない", () => {
  assert.equal(rubberBand(0, 60), 0);
  const a = rubberBand(-50, 60);
  const b = rubberBand(-100, 60);
  const c = rubberBand(-10000, 60);
  assert.ok(a < 0 && b < a && c < b, "向きは保ち、引くほど遠くへ");
  assert.ok(Math.abs(b) - Math.abs(a) < 50, "引いた分ほどは伸びない");
  assert.ok(Math.abs(c) < 60, "上限を越えない");
  assert.equal(rubberBand(40, 60), -rubberBand(-40, 60));
  assert.equal(rubberBand(Number.NaN, 60), 0);
  assert.equal(rubberBand(10, 0), 0);
});

test("flingMs：速くはじけば短く、ゆっくりなら長く、範囲の中", () => {
  assert.equal(flingMs(500, 5), 110);
  assert.equal(flingMs(500, 0.01), 260);
  assert.equal(flingMs(200, 1), 200);
  assert.equal(flingMs(200, -1), 200);
  assert.equal(flingMs(0, 1), 110);
  assert.equal(flingMs(300, Number.NaN), 260);
  assert.equal(flingMs(300, 2, 100, 220), 150);
});

test("pressHoldLeft：すばやく離したときだけ残りを返す", () => {
  assert.equal(pressHoldLeft(0), MOTION.minPressMs);
  assert.equal(pressHoldLeft(40, 90), 50);
  assert.equal(pressHoldLeft(500), 0);
  assert.equal(pressHoldLeft(-5), MOTION.minPressMs);
  assert.equal(pressHoldLeft(Number.NaN, 90), 90);
});
