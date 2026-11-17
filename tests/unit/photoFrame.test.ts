// 写真フレームとステッカー（src/components/draw/frame/frames.ts）：枠の並び・ステッカーの当たり・動かす・大きさ
import assert from "node:assert/strict";
import { test } from "node:test";

import { hitSticker, layoutFrame, MAX_STICKERS, PHOTO_FRAMES, placeSticker, refitStickers, scaleSticker, STICKER_MAX, STICKER_MIN, type Sticker } from "../../src/components/draw/frame/frames";

test("枠：写真は紙の中に収まり、枠なしは写真と同じ大きさ", () => {
  for (const f of PHOTO_FRAMES) {
    const l = layoutFrame(f.id, 4000, 3000);
    assert.ok(l.photo.x >= 0 && l.photo.y >= 0, f.id);
    assert.ok(l.photo.x + l.photo.w <= l.sheet.w && l.photo.y + l.photo.h <= l.sheet.h, f.id);
    assert.equal(l.photo.w, 1000, f.id);
    assert.equal(l.photo.h, 750, f.id);
  }
  const none = layoutFrame("none", 3000, 4000);
  assert.deepEqual(none.sheet, { w: 750, h: 1000 });
});

test("ステッカー：重なっていれば、あとから置いたものに当たる。外は当たらない", () => {
  const list: Sticker[] = [
    { id: 1, kind: "emoji", text: "⭐", x: 100, y: 100, size: 200 },
    { id: 2, kind: "image", uri: "data:image/png;base64,", ratio: 2, x: 150, y: 100, size: 100 },
  ];
  assert.equal(hitSticker(list, 150, 100)?.id, 2);
  assert.equal(hitSticker(list, 20, 20)?.id, 1);
  assert.equal(hitSticker(list, 900, 900), null);
});

test("ステッカー：真ん中は紙の外に出ない・大きさは上限と下限の中・枠を替えると同じ割合の場所へ", () => {
  const s: Sticker = { id: 1, kind: "emoji", text: "⭐", x: 100, y: 100, size: 200 };
  const sheet = { w: 1000, h: 800 };
  assert.deepEqual([placeSticker(s, -50, 2000, sheet).x, placeSticker(s, -50, 2000, sheet).y], [0, 800]);
  assert.equal(scaleSticker(s, 100).size, STICKER_MAX);
  assert.equal(scaleSticker(s, 0.01).size, STICKER_MIN);
  const moved = refitStickers([{ ...s, x: 500, y: 400 }], sheet, { w: 2000, h: 1600 });
  assert.deepEqual([moved[0].x, moved[0].y], [1000, 800]);
  assert.ok(MAX_STICKERS > 0);
});
