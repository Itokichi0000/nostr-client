import assert from "node:assert/strict";
import { test } from "node:test";

import { bech32Decode, createZapVerifier, lnurlEndpoint } from "../src/lnurl.js";

const OWNER = "a".repeat(64);
const PROVIDER = "e".repeat(64);
// LUD-06 の例：https://service.com/api?q=3fc3645b… を bech32 にしたもの
const LNURL =
  "LNURL1DP68GURN8GHJ7UM9WFMXJCM99E3K7MF0V9CXJ0M385EKVCENXC6R2C35XVUKXEFCV5MKVV34X5EKZD3EV56NYD3HXQURZEPEXEJXXEPNXSCRVWFNV9NXZCN9XQ6XYEFHVGCXXCMYXYMNSERXFQ5FNS";

test("lud16 と lud06 から LNURL の取り先を作る（https だけ）", () => {
  assert.equal(lnurlEndpoint({ lud16: "mika@getalby.com" }), "https://getalby.com/.well-known/lnurlp/mika");
  assert.equal(lnurlEndpoint({ lud16: "mika@getalby.com/../x" }), null);
  assert.equal(lnurlEndpoint({ lud16: "mika@127.0.0.1" }), null);
  assert.equal(lnurlEndpoint({ lud06: LNURL }), "https://service.com/api?q=3fc3645b439ce8e7f2553a69e5267081d96dcd340693afabe04be7b0ccd178df");
  assert.equal(lnurlEndpoint({ lud06: `${LNURL}x` }), null);
  assert.equal(lnurlEndpoint({ lud16: 42, lud06: {} }), null);
  assert.equal(lnurlEndpoint({}), null);
  assert.equal(bech32Decode("npub1xyz"), null);
});

test("自分の LNURL の nostrPubkey を取って 1 時間おぼえる。取れなければ null", async () => {
  const ndk = { fetchEvent: async () => ({ content: JSON.stringify({ lud16: "me@wallet.example" }) }) };
  const urls = [];
  let clock = 1_000_000;
  const fetchImpl = async (url, init) => {
    urls.push(url);
    assert.ok(init.signal instanceof AbortSignal);
    return { ok: true, text: async () => JSON.stringify({ allowsNostr: true, nostrPubkey: PROVIDER }) };
  };
  const v = createZapVerifier({ fetchImpl, now: () => clock });
  assert.equal(await v.providerPubkey(ndk, OWNER), PROVIDER);
  assert.equal(await v.providerPubkey(ndk, OWNER), PROVIDER);
  assert.deepEqual(urls, ["https://wallet.example/.well-known/lnurlp/me"]);
  clock += 3601 * 1000;
  await v.providerPubkey(ndk, OWNER);
  assert.equal(urls.length, 2);

  const broken = createZapVerifier({ fetchImpl: async () => ({ ok: true, text: async () => "<html>" }) });
  assert.equal(await broken.providerPubkey(ndk, OWNER), null);
  const noProfile = createZapVerifier({ fetchImpl: async () => assert.fail("プロフィールがなければ取りに行かない") });
  assert.equal(await noProfile.providerPubkey({ fetchEvent: async () => null }, OWNER), null);
  const offline = createZapVerifier({ fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(await offline.providerPubkey(ndk, OWNER), null);
});
