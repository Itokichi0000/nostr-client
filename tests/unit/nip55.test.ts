// NIP-55（Android の署名アプリ）の計算（src/nostr/nip55Math.ts）
import assert from "node:assert/strict";
import { test } from "node:test";
import { nip19 } from "nostr-tools";

import { isPackageName, nip55Permissions, readPubkeyResult, readSignature, readText } from "../../src/nostr/nip55Math";

const HEX = "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d";

test("公開鍵の答えは 16 進数でも npub でも読み、ほかは捨てる", () => {
  assert.equal(readPubkeyResult(HEX), HEX);
  assert.equal(readPubkeyResult(HEX.toUpperCase()), HEX);
  assert.equal(readPubkeyResult(nip19.npubEncode(HEX)), HEX);
  assert.equal(readPubkeyResult("npub1xxxx"), null);
  assert.equal(readPubkeyResult(nip19.nsecEncode(new Uint8Array(32).fill(1))), null);
  assert.equal(readPubkeyResult(42), null);
  assert.equal(readPubkeyResult(""), null);
});

test("パッケージ名は Android の形だけ（content:// に入れるため）", () => {
  assert.equal(isPackageName("com.greenart7c3.nostrsigner"), true);
  assert.equal(isPackageName("amber"), false);
  assert.equal(isPackageName("com.evil/../x"), false);
  assert.equal(isPackageName("com.a.b?x=1"), false);
  assert.equal(isPackageName(null), false);
});

test("NIP-46 の権限を NIP-55 の形にする（重なり・おかしな値は落とす）", () => {
  assert.deepEqual(nip55Permissions("sign_event:1,nip44_encrypt,sign_event:1, sign_event:70000,BAD:1,sign_event:x"), [
    { type: "sign_event", kind: 1 },
    { type: "nip44_encrypt" },
  ]);
});

test("署名は result か signature の 128 桁の 16 進数だけ", () => {
  const sig = "a".repeat(128);
  assert.equal(readSignature({ result: sig }), sig);
  assert.equal(readSignature({ result: "nope", signature: sig.toUpperCase() }), sig);
  assert.equal(readSignature({ result: "b".repeat(127) }), null);
  assert.equal(readSignature(null), null);
});

test("暗号文・平文は空でない文字列だけ", () => {
  assert.equal(readText({ result: "x" }), "x");
  assert.equal(readText({ result: "" }), null);
  assert.equal(readText({ result: 1 }), null);
});
