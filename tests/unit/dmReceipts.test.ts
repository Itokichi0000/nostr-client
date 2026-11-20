// DM の既読・入力中の計算（src/nostr/dm/receiptMath.ts）
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

import { CUSTOM_KINDS } from "../../src/nostr/customEvents";
import {
  capsTag,
  latestFrom,
  nextReadMark,
  nextSupport,
  READ_KIND,
  readCaps,
  readCovers,
  readRumorTags,
  readSendDelay,
  readTarget,
  RECEIPTS_TAG,
  shouldSendTyping,
  signalWrapTags,
  TYPING_KIND,
  typingIsFresh,
  typingRumorTags,
} from "../../src/nostr/dm/receiptMath";

const ME = "a".repeat(64);
const PEER = "b".repeat(64);
const ID1 = "1".repeat(64);
const ID2 = "2".repeat(64);

test("kind は独自の番号（2781・2782）で、通知サーバーと同じ値", () => {
  assert.equal(READ_KIND, CUSTOM_KINDS.dmRead);
  assert.equal(TYPING_KIND, CUSTOM_KINDS.dmTyping);
  assert.notEqual(READ_KIND, TYPING_KIND);
  const server = fs.readFileSync(new URL("../../server/src/format.js", import.meta.url), "utf8");
  assert.equal(Number(/DM_READ_KIND\s*=\s*"(\d+)"/.exec(server)?.[1]), READ_KIND);
  assert.equal(Number(/DM_TYPING_KIND\s*=\s*"(\d+)"/.exec(server)?.[1]), TYPING_KIND);
});

test("対応の印：オンのものだけを書き、読むと同じものに戻る", () => {
  assert.deepEqual(capsTag({ read: true, typing: true }), [RECEIPTS_TAG, "read", "typing"]);
  assert.deepEqual(capsTag({ read: false, typing: true }), [RECEIPTS_TAG, "typing"]);
  assert.equal(capsTag({ read: false, typing: false }), null);
  assert.deepEqual(readCaps([["p", PEER], capsTag({ read: true, typing: false })!]), { read: true, typing: false });
  assert.deepEqual(readCaps([[RECEIPTS_TAG, "1"]]), { read: true, typing: true });
  assert.deepEqual(readCaps([[RECEIPTS_TAG, "zzz"]]), { read: false, typing: false });
  assert.equal(readCaps([["p", PEER]]), null);
});

test("対応しているかは、相手のいちばん新しいメッセージの印で決まる（古いメッセージで戻さない）", () => {
  let s = nextSupport(undefined, 100, { read: true, typing: true });
  assert.deepEqual(s, { at: 100, read: true, typing: true });
  // あとから古いメッセージ（印なし）を開いても変わらない
  assert.equal(nextSupport(s, 50, null), s);
  // 新しいメッセージに印がなければ、送らない
  s = nextSupport(s, 200, null);
  assert.deepEqual(s, { at: 200, read: false, typing: false });
  // 同じものなら同じものを返す（置き場を書き直さない）
  assert.equal(nextSupport(s, 200, null), s);
});

test("既読・入力中の中身と、外の封筒のタグ", () => {
  assert.deepEqual(readRumorTags(PEER, ID1), [
    ["p", PEER],
    ["e", ID1],
  ]);
  assert.deepEqual(typingRumorTags(PEER), [["p", PEER]]);
  assert.deepEqual(signalWrapTags(READ_KIND, 1000), [
    ["k", String(READ_KIND)],
    ["expiration", String(1000 + 3 * 86400)],
  ]);
  assert.deepEqual(signalWrapTags(TYPING_KIND, 1000), [
    ["k", String(TYPING_KIND)],
    ["expiration", "1060"],
  ]);
});

test("届いた既読は、自分宛てで e が正しい形のときだけ読む", () => {
  assert.equal(readTarget(readRumorTags(ME, ID1), ME), ID1);
  assert.equal(readTarget(readRumorTags(PEER, ID1), ME), null);
  assert.equal(readTarget([["p", ME], ["e", "nothex"]], ME), null);
  assert.equal(readTarget([["p", ME]], ME), null);
});

test("届いた入力中は、自分宛てで 20 秒以内のものだけ", () => {
  const tags = typingRumorTags(ME);
  assert.equal(typingIsFresh(tags, ME, 1000, 1010), true);
  assert.equal(typingIsFresh(tags, ME, 1000, 1021), false);
  assert.equal(typingIsFresh(tags, ME, 1030, 1000), false);
  assert.equal(typingIsFresh(typingRumorTags(PEER), ME, 1000, 1000), false);
  assert.equal(typingIsFresh(tags, ME, undefined, 1000), false);
});

test("既読の位置は進むだけで、戻らない", () => {
  let mark = nextReadMark(undefined, { id: ID1, at: 100 });
  assert.deepEqual(mark, { id: ID1, at: 100 });
  assert.equal(nextReadMark(mark, { id: ID2, at: 50 }), mark);
  assert.equal(nextReadMark(mark, { id: ID1, at: 300 }), mark);
  mark = nextReadMark(mark, { id: ID2, at: 200 });
  assert.deepEqual(mark, { id: ID2, at: 200 });
  assert.equal(nextReadMark(mark, { id: "x", at: 900 }), mark);
});

test("自分のメッセージが読まれたか", () => {
  const mark = { id: ID2, at: 200 };
  assert.equal(readCovers(mark, { id: ID2, createdAt: 500 }), true);
  assert.equal(readCovers(mark, { id: ID1, createdAt: 150 }), true);
  assert.equal(readCovers(mark, { id: ID1, createdAt: 250 }), false);
  assert.equal(readCovers(undefined, { id: ID1, createdAt: 1 }), false);
});

test("相手のいちばん新しいメッセージ（送っている途中・送れなかったものは除く）", () => {
  const list = [
    { id: ID1, sender: PEER, createdAt: 1 },
    { id: "3".repeat(64), sender: ME, createdAt: 2 },
    { id: ID2, sender: PEER, createdAt: 3 },
    { id: "local:1", sender: PEER, createdAt: 4 },
    { id: "4".repeat(64), sender: PEER, createdAt: 5, status: "failed" },
  ];
  assert.equal(latestFrom(list, PEER)?.id, ID2);
  assert.equal(latestFrom(list, "c".repeat(64)), null);
});

test("既読を送る間：同じ id は送らない・3 秒あける", () => {
  assert.equal(readSendDelay(ID1, undefined, 0, 10_000), 0);
  assert.equal(readSendDelay(ID1, ID1, 0, 10_000), null);
  assert.equal(readSendDelay(ID2, ID1, 9_000, 10_000), 2000);
  assert.equal(readSendDelay(ID2, ID1, 6_000, 10_000), 0);
  assert.equal(readSendDelay("bad", undefined, 0, 10_000), null);
});

test("入力中を送る間：文を打っていて、5 秒あいたときだけ", () => {
  assert.equal(shouldSendTyping("あ", 0, 10_000), true);
  assert.equal(shouldSendTyping("   ", 0, 10_000), false);
  assert.equal(shouldSendTyping("あい", 8_000, 10_000), false);
  assert.equal(shouldSendTyping("あいう", 5_000, 10_000), true);
});
