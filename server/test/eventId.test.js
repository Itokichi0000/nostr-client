// NDK は確かめた署名を id だけで覚えているので、本物の id のまま中身を差し替えた偽物を通していた。
// 直し（src/eventId.js）で、id が中身と合わないイベントは受け取らない
import assert from "node:assert/strict";
import { test } from "node:test";
import { NDKEvent } from "@nostr-dev-kit/ndk";
import { finalizeEvent, generateSecretKey } from "nostr-tools";

import { idMatchesContent } from "../src/eventId.js";

test("本物の id のまま中身を差し替えた偽物は、id が合わないので受け取らない", () => {
  const real = finalizeEvent({ kind: 1, created_at: 1, tags: [], content: "hi" }, generateSecretKey());
  assert.equal(new NDKEvent(undefined, real).verifySignature(true), true);
  const forged = { ...real, kind: 9735, pubkey: "f".repeat(64), content: "forged", tags: [["p", "a".repeat(64)]] };
  // NDK だけでは、覚えている id なので本物とされてしまう
  assert.equal(new NDKEvent(undefined, forged).verifySignature(true), true);
  // 購読が見る isValid と、こちらの確かめでは通らない
  assert.equal(new NDKEvent(undefined, forged).isValid, false);
  assert.equal(idMatchesContent(forged), false);
  assert.equal(new NDKEvent(undefined, real).isValid, true);
  assert.equal(idMatchesContent(real), true);
});
