// 名刺の交換の NFC カードに書く・読む URL（src/lib/nfcPayload.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { isCardNpub, meetCardUri, npubFromCardUri } from "../../src/lib/nfcPayload";

const NPUB = "npub1p0fxutfpzsvxs0wc7gl5nt4p29j8wmkjrzaag4zx2yx0daljntdsrjkxzq";

test("書く URL は QR の「名刺を交換」と同じ形", () => {
  assert.equal(meetCardUri(NPUB), `satsosnostr://meet/${NPUB}`);
  assert.equal(isCardNpub(NPUB), true);
  assert.equal(isCardNpub("npub1abc"), false);
});

test("書いた URL を読むと、同じ npub に戻る", () => {
  assert.equal(npubFromCardUri(meetCardUri(NPUB)), NPUB);
});

test("nostr: と npub だけも受け付け、末尾の / や ? は落とす", () => {
  assert.equal(npubFromCardUri(`nostr:${NPUB}`), NPUB);
  assert.equal(npubFromCardUri(` ${NPUB} `), NPUB);
  assert.equal(npubFromCardUri(`satsosnostr://meet/${NPUB}/`), NPUB);
  assert.equal(npubFromCardUri(`satsosnostr://meet/${NPUB}?x=1`), NPUB);
});

test("ほかの形・壊れた形・長すぎる文字列は捨てる", () => {
  for (const bad of [
    "https://example.com",
    `satsosnostr://thread/${NPUB}`,
    "nostr:nsec1abc",
    `nostr:${NPUB}x`,
    "npub1" + "b".repeat(57),
    "a".repeat(300),
    123,
    null,
    undefined,
  ])
    assert.equal(npubFromCardUri(bad), null, String(bad));
});
