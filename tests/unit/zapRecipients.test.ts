// 投稿への Zap の受領を数えてよいか（src/nostr/zapRecipients.ts）：受け取った人が投稿の作者か zap タグの人か
import assert from "node:assert/strict";
import { test } from "node:test";

import { providerVerdict, recipientAllowed, zapRecipientsOf } from "../../src/nostr/zapRecipients";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);

test("Zap を受け取れるのは、投稿の作者と zap タグの人だけ", () => {
  assert.deepEqual(zapRecipientsOf({ pubkey: A, tags: [] }), [A]);
  assert.deepEqual(zapRecipientsOf({ pubkey: A, tags: [["zap", B, "wss://r", "1"], ["zap", A], ["p", C], ["zap", "nothex"], "broken", ["zap"]] }), [A, B]);
  assert.deepEqual(zapRecipientsOf({ pubkey: "short", tags: null }), []);
});

test("受領の受け取った人（p）が投稿の作者でなければ数えない（自分宛ての受領にほかの人の投稿の e タグを付けたもの）", () => {
  const recipients = zapRecipientsOf({ pubkey: A, tags: [["zap", B]] });
  assert.equal(recipientAllowed(A, recipients), true);
  assert.equal(recipientAllowed(B, recipients), true);
  // 攻撃する人（C）が自分の LNURL のサーバーで書いた、e=<A の投稿>・p=<C> の受領
  assert.equal(recipientAllowed(C, recipients), false);
  // 投稿がわからないときも数えない
  assert.equal(recipientAllowed(A, null), false);
  assert.equal(recipientAllowed(undefined, recipients), false);
  assert.equal(recipientAllowed(A.toUpperCase(), [A.toUpperCase()]), false);
});

test("Zap のサーバーの答え：聞けなければ unknown（数に足さない）、違う鍵・Zap を受け取れない人は bad", () => {
  assert.equal(providerVerdict(B, B), "ok");
  assert.equal(providerVerdict(B, C), "bad");
  assert.equal(providerVerdict(null, C), "bad");
  assert.equal(providerVerdict(undefined, C), "unknown");
});
