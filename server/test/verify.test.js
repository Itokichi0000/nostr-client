// 署名の確かめ（verify.js）：NDK の覚え書きに頼らず、写しを 1 つずつ確かめる
import assert from "node:assert/strict";
import { test } from "node:test";
import { finalizeEvent, generateSecretKey } from "nostr-tools";

import { copyFilter, genuine, newest } from "../src/verify.js";

const sk = generateSecretKey();
const real = finalizeEvent({ kind: 1, created_at: 1_700_000_000, tags: [], content: "ほんもの" }, sk);
const broken = { ...real, sig: real.sig.slice(0, -2) + (real.sig.endsWith("00") ? "11" : "00") };

test("署名だけを壊した写し・中身を変えた写しは通さない", () => {
  assert.equal(genuine(real), true);
  assert.equal(genuine(broken), false);
  assert.equal(genuine({ ...real, content: "にせもの" }), false);
  assert.equal(genuine(null), false);
});

test("壊れた写しが先に届いても、あとの本物は通す。同じ写しは 1 回だけ", () => {
  const pass = copyFilter();
  assert.equal(pass(broken), null);
  assert.equal(pass(broken), null);
  assert.equal(pass(real), real);
  // 本物を確かめたあとの写しは通さない（同じ通知を 2 回出さない）
  assert.equal(pass({ ...real }), null);
});

test("いちばん新しいもの（同じ時刻なら id の小さいもの）", () => {
  const a = { id: "b", created_at: 2 };
  const b = { id: "a", created_at: 2 };
  const c = { id: "c", created_at: 1 };
  assert.equal(newest([c, a, b]), b);
  assert.equal(newest([]), null);
});
