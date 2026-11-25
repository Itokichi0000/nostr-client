// 一覧を先頭へ戻すとき：遠ければ、先頭から 1 画面ほどの位置まで一気に移ってからすべらせる（src/lib/glideTop.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { GLIDE_FAR, GLIDE_FROM, glideJumpTarget } from "../../src/lib/glideMath";

test("近いときは一気に移らず、そのまますべらせる", () => {
  assert.equal(glideJumpTarget(0, 800), null);
  assert.equal(glideJumpTarget(800 * GLIDE_FAR, 800), null);
});

test("遠いときは、先頭から 1 画面ほどの位置へ移る（いまの位置より上）", () => {
  const to = glideJumpTarget(20000, 800);
  assert.equal(to, Math.round(800 * GLIDE_FROM));
  assert.ok(to! < 800 * GLIDE_FAR);
});

test("画面の高さがわからないときは、そのまますべらせる", () => {
  assert.equal(glideJumpTarget(20000, 0), null);
  assert.equal(glideJumpTarget(Number.NaN, 800), null);
});
