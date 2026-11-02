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
  const ndk = { fetchEvent: async (f) => ({ pubkey: f.authors[0], content: JSON.stringify({ lud16: "me@wallet.example" }) }) };
  const fetchLatest = (n, f) => n.fetchEvent(f);
  const lookup = async () => [{ address: "93.184.216.34" }];
  const urls = [];
  let clock = 1_000_000;
  const fetchImpl = async (url, init) => {
    urls.push(url);
    assert.ok(init.signal instanceof AbortSignal);
    return { ok: true, text: async () => JSON.stringify({ allowsNostr: true, nostrPubkey: PROVIDER }) };
  };
  const v = createZapVerifier({ fetchImpl, now: () => clock, fetchLatest, lookup });
  assert.equal(await v.providerPubkey(ndk, OWNER), PROVIDER);
  assert.equal(await v.providerPubkey(ndk, OWNER), PROVIDER);
  assert.deepEqual(urls, ["https://wallet.example/.well-known/lnurlp/me"]);
  clock += 3601 * 1000;
  await v.providerPubkey(ndk, OWNER);
  assert.equal(urls.length, 2);

  const broken = createZapVerifier({ fetchImpl: async () => ({ ok: true, text: async () => "<html>" }), fetchLatest, lookup });
  assert.equal(await broken.providerPubkey(ndk, OWNER), null);
  const noProfile = createZapVerifier({ fetchImpl: async () => assert.fail("プロフィールがなければ取りに行かない"), fetchLatest, lookup });
  assert.equal(await noProfile.providerPubkey({ fetchEvent: async () => null }, OWNER), null);
  const offline = createZapVerifier({ fetchImpl: async () => { throw new Error("offline"); }, fetchLatest, lookup });
  assert.equal(await offline.providerPubkey(ndk, OWNER), null);
});

test("LNURL の取り先：443 以外のポートと、家の中のアドレスに向いた名前には取りに行かない", async () => {
  assert.equal(lnurlEndpoint({ lud16: "me@wallet.example:8443" }), null);
  const lud06 = (url) => {
    // テストのために、URL を lnurl の bech32 にする
    const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    const bytes = new TextEncoder().encode(url);
    const words = [];
    let acc = 0;
    let bits = 0;
    for (const b of bytes) {
      acc = (acc << 8) | b;
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        words.push((acc >> bits) & 31);
      }
    }
    if (bits > 0) words.push((acc << (5 - bits)) & 31);
    const hrp = "lnurl";
    const expand = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
    const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let chk = 1;
    for (const v of [...expand, ...words, 0, 0, 0, 0, 0, 0]) {
      const top = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= GEN[i];
    }
    chk ^= 1;
    const sum = [0, 1, 2, 3, 4, 5].map((i) => (chk >> (5 * (5 - i))) & 31);
    return hrp + "1" + [...words, ...sum].map((w) => CHARSET[w]).join("");
  };
  assert.equal(lnurlEndpoint({ lud06: lud06("https://service.com:8080/api") }), null);
  assert.equal(lnurlEndpoint({ lud06: lud06("https://service.com/api") }), "https://service.com/api");
  const fetchLatest = async (_n, f) => ({ pubkey: f.authors[0], content: JSON.stringify({ lud16: "me@127.0.0.1.nip.example" }) });
  const v = createZapVerifier({
    fetchImpl: async () => assert.fail("家の中のアドレスには取りに行かない"),
    fetchLatest,
    lookup: async () => [{ address: "127.0.0.1" }],
  });
  assert.equal(await v.providerPubkey({}, OWNER), null);
});
