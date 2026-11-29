// 通知サーバーから消せなかった登録の記録（src/lib/pushPending.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { canRetryDelete, parsePending, PENDING_TTL_MS, pendingAfterRegister } from "../../src/lib/pushPending";

const A = "a".repeat(64);
const B = "b".repeat(64);

test("記録を読む：形の違うもの・古すぎるものは捨てる", () => {
  const now = 1_800_000_000_000;
  const p = { token: "ExponentPushToken[x]", pubkey: A, at: now - 1000 };
  assert.deepEqual(parsePending(JSON.stringify(p), now), p);
  assert.equal(parsePending(JSON.stringify({ ...p, at: now - PENDING_TTL_MS - 1 }), now), null);
  assert.equal(parsePending(JSON.stringify({ ...p, pubkey: "x" }), now), null);
  assert.equal(parsePending("{", now), null);
  assert.equal(parsePending(null, now), null);
});

test("同じトークンを登録し直せたら記録は要らない。違うトークンの古い登録は、その公開鍵で署名できるときだけ消し直す", () => {
  const p = { token: "T-old", pubkey: A, at: 1 };
  assert.equal(pendingAfterRegister(p, "T-old"), null);
  assert.deepEqual(pendingAfterRegister(p, "T-new"), p);
  assert.equal(pendingAfterRegister(null, "T"), null);
  assert.equal(canRetryDelete(p, A, "T-new"), true);
  // ほかのアカウントの署名者では消せない（サーバーは 403）。同じトークンなら登録し直しで足りる
  assert.equal(canRetryDelete(p, B, "T-new"), false);
  assert.equal(canRetryDelete(p, A, "T-old"), false);
  assert.equal(canRetryDelete(null, A, "T"), false);
});
