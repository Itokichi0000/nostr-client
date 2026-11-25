// Kemuri を作る画面の計算（src/components/story/create/storyEditMath.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applyGesture,
  centerOf,
  clampFactor,
  endsAtAfter,
  inTrash,
  isTap,
  nextSpot,
  normalizeAngle,
  pinchOf,
  previewSize,
  touchAngle,
  touchDistance,
  trashZone,
  videoFits,
} from "../../src/components/story/create/storyEditMath";

test("角度は -180〜180 にそろう", () => {
  assert.equal(normalizeAngle(190), -170);
  assert.equal(normalizeAngle(-190), 170);
  assert.equal(normalizeAngle(720), 0);
  assert.equal(normalizeAngle(-180), 180);
  assert.equal(normalizeAngle(Number.NaN), 0);
});

test("2 本指の長さと向き・倍率と回した角度", () => {
  assert.equal(touchDistance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.equal(touchAngle({ x: 0, y: 0 }, { x: 0, y: 10 }), 90);
  assert.deepEqual(pinchOf({ dist: 100, angle: 10 }, { dist: 200, angle: 40 }), { factor: 2, turn: 30 });
  // 指が重なっていたら、大きさを変えない
  assert.equal(pinchOf({ dist: 1, angle: 0 }, { dist: 200, angle: 0 }).factor, 1);
  // 向きが -180 をまたいでも、回した角度は小さいまま
  assert.equal(pinchOf({ dist: 50, angle: 170 }, { dist: 50, angle: -170 }).turn, 20);
});

test("手の動きを新しい位置・大きさ・回転にする（範囲の外へ出さない）", () => {
  const area = { w: 390, h: 693 };
  const p = { x: 500, y: 500, scale: 100, rotate: 0 };
  const moved = applyGesture(p, { dx: 39, dy: -69.3, factor: 1, turn: 0 }, area);
  assert.deepEqual(moved, { x: 600, y: 400, scale: 100, rotate: 0 });
  // 画面の外へは出ない
  const out = applyGesture(p, { dx: 10_000, dy: -10_000, factor: 1, turn: 0 }, area);
  assert.equal(out.x, 1000);
  assert.equal(out.y, 0);
  // 大きさは 50〜300
  assert.equal(applyGesture(p, { dx: 0, dy: 0, factor: 10, turn: 0 }, area).scale, 300);
  assert.equal(applyGesture(p, { dx: 0, dy: 0, factor: 0.1, turn: 0 }, area).scale, 50);
  // 回転：ステッカーは回さない
  assert.equal(applyGesture({ ...p, rotate: 170 }, { dx: 0, dy: 0, factor: 1, turn: 30 }, area).rotate, -160);
  assert.equal(applyGesture({ ...p, rotate: 0 }, { dx: 0, dy: 0, factor: 1, turn: 30 }, area, false).rotate, 0);
  // 見本の大きさがまだ 0 でも、投げない
  assert.ok(Number.isFinite(applyGesture(p, { dx: 5, dy: 5, factor: 1, turn: 0 }, { w: 0, h: 0 }).x));
});

test("大きさの倍率は、範囲に収まる倍率に切る", () => {
  assert.equal(clampFactor(100, 2), 2);
  assert.equal(clampFactor(200, 2), 1.5);
  assert.equal(clampFactor(60, 0.5), 50 / 60);
  assert.equal(clampFactor(0, 2), 1);
});

test("ゴミ箱は見本の下の真ん中で、そこへ運んだものだけ消える", () => {
  const area = { w: 390, h: 693 };
  const z = trashZone(area);
  assert.equal(z.cx, 195);
  assert.ok(z.cy > 600 && z.cy < 693);
  assert.equal(inTrash(z.cx, z.cy, area), true);
  assert.equal(inTrash(z.cx + z.r * 1.3, z.cy, area), true);
  assert.equal(inTrash(195, 300, area), false);
  assert.equal(inTrash(20, z.cy, area), false);
  assert.equal(inTrash(195, 650, { w: 0, h: 0 }), false);
  const c = centerOf({ x: 500, y: 900 }, area, 0, 0);
  assert.equal(c.cx, 195);
  assert.ok(Math.abs(c.cy - 623.7) < 0.01);
});

test("押しただけか", () => {
  assert.equal(isTap(2, 3, 120), true);
  assert.equal(isTap(20, 0, 120), false);
  assert.equal(isTap(0, 0, 900), false);
});

test("見本は縦 16:9 で、空いている場所に収まる", () => {
  assert.deepEqual(previewSize(390, 2000), { w: 390, h: 693 });
  assert.deepEqual(previewSize(390, 600), { w: 337, h: 599 });
  assert.deepEqual(previewSize(2000, 2000), { w: 460, h: 817 });
  assert.deepEqual(previewSize(0, 500), { w: 0, h: 0 });
});

test("新しく置くものは少しずつずれる", () => {
  assert.deepEqual(nextSpot(0), { x: 500, y: 420 });
  assert.deepEqual(nextSpot(1), { x: 500, y: 490 });
  assert.ok(nextSpot(20).y <= 920);
});

test("カウントダウンの時刻と動画の長さ", () => {
  assert.equal(endsAtAfter(1_000_000, 1), Math.floor((1_000_000 + 3600) / 60) * 60);
  assert.equal(endsAtAfter(1_000_000, 1) % 60, 0);
  assert.equal(videoFits(59.9), true);
  assert.equal(videoFits(60.4), true);
  assert.equal(videoFits(61), false);
  assert.equal(videoFits(undefined), true);
});
