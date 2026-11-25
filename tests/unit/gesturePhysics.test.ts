// はらう・引く動きの手ざわりの計算（src/lib/gesturePhysics.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { armedAt, claims, commits, exitDuration, projected, resist, rubberBand, springVelocity } from "../../src/lib/gesturePhysics";

test("引き取るのは、12px 動いて、その向きがもう片方の 2 倍のときだけ", () => {
  assert.equal(claims(11, 0), false);
  assert.equal(claims(12, 6), true);
  assert.equal(claims(20, 11), false);
  assert.equal(claims(-30, 10), true);
});

test("ゴムの伸びは、はじめは c の重さで、どれだけ引いても上限をこえない・向きを保つ", () => {
  assert.ok(Math.abs(rubberBand(1, 100) - 0.55) < 0.01);
  assert.ok(rubberBand(100000, 40) < 40);
  assert.ok(rubberBand(-200, 40) < 0);
  // 引くほど伸びる（止まらない）
  assert.ok(rubberBand(300, 40) > rubberBand(200, 40));
  assert.equal(rubberBand(50, 0), 0);
});

test("resist は境目までは指どおり、その先はゴム（ぴたっと止めない）", () => {
  assert.equal(resist(50, 72, 48), 50);
  assert.equal(resist(-72, 72, 48), -72);
  const a = resist(100, 72, 48);
  const b = resist(200, 72, 48);
  assert.ok(a > 72 && a < 100);
  assert.ok(b > a && b < 72 + 48);
});

test("短く速くはじいても決まり、ゆっくりでは境目まで引かないと決まらない", () => {
  assert.equal(commits(30, 1.0, 72), true);
  assert.equal(commits(30, 0.1, 72), false);
  assert.equal(commits(80, 0, 72), true);
  // ほとんど動いていない指のはじきは数えない
  assert.equal(commits(10, 3, 72), false);
});

test("境目を越えていても、逆へはじき戻したら戻す（途中で止めて戻せる）", () => {
  assert.equal(commits(100, -0.6, 72), false);
  assert.equal(commits(-100, 0.6, 72), false);
  // 少しだけ戻した（ゆっくり）なら、止まるはずの位置で決める
  assert.equal(commits(100, -0.1, 72), true);
});

test("投げた先は速さに比例し、ばねに渡す速さは px/s で上限つき", () => {
  assert.equal(projected(0, 0), 0);
  assert.ok(Math.abs(projected(10, 1) - 109) < 0.5);
  assert.equal(springVelocity(0.5), 500);
  assert.equal(springVelocity(-20), -6000);
  assert.equal(springVelocity(1, 0.5), 500);
});

test("抜けていく長さは、速いほど短く、上限と下限のあいだ", () => {
  assert.ok(exitDuration(400, 3) < exitDuration(400, 1));
  assert.equal(exitDuration(10, 5), 140);
  assert.equal(exitDuration(2000, 0), 300);
});

test("境目の触覚は 1 回だけ：境目の上でふるえても、少し手前まで戻るまで外れない", () => {
  let armed = false;
  armed = armedAt(armed, 73, 72);
  assert.equal(armed, true);
  armed = armedAt(armed, 69, 72);
  assert.equal(armed, true);
  armed = armedAt(armed, 61, 72);
  assert.equal(armed, false);
  assert.equal(armedAt(false, 71, 72), false);
});
