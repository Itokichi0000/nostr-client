// Mac 版のアプリ本体（desktop/keyops.js・desktop/netguard.js）：鍵を画面に渡さずに署名・暗号化し、
// アップロード先が家の中を指さないかを確かめる
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from "nostr-tools/pure";
import * as nip19 from "nostr-tools/nip19";

const require = createRequire(import.meta.url);
type Ev = { kind: number; created_at: number; tags: string[][]; content: string; pubkey?: string };
const keyops = require("../../desktop/keyops.js") as {
  parseNsec: (nsec: unknown) => Uint8Array;
  pubkeyOf: (sk: Uint8Array) => string;
  checkEvent: (e: unknown, pubkey: string) => Ev;
  signEvent: (sk: Uint8Array, e: unknown) => string;
  encryptFor: (sk: Uint8Array, peer: unknown, text: unknown, scheme?: unknown) => string;
  decryptFrom: (sk: Uint8Array, peer: unknown, text: unknown, scheme?: unknown) => string;
};
type Lookup = (h: string, o: unknown) => Promise<{ address: string; family: number }[]>;
const netguard = require("../../desktop/netguard.js") as {
  isPrivateAddress: (ip: unknown) => boolean;
  isPublicHost: (host: string, lookup?: Lookup) => Promise<boolean>;
  resolvePublic: (host: string, lookup?: Lookup) => Promise<{ address: string; family: number } | null>;
  pinnedLookup: (address: string, family: number) => (h: string, o: unknown, cb?: (...a: unknown[]) => void) => void;
  pinnedRequest: (
    url: string,
    opts?: { method?: string; body?: Uint8Array; maxBytes?: number; truncate?: boolean; lookup?: Lookup; allowLocalHttp?: boolean; timeoutMs?: number },
  ) => Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }>;
};

const sk = generateSecretKey();
const pk = getPublicKey(sk);
const nsec = nip19.nsecEncode(sk);
const peerSk = generateSecretKey();
const peerPk = getPublicKey(peerSk);

test("nsec を読み、公開鍵が合う。形の違う nsec は断る", () => {
  const parsed = keyops.parseNsec(nsec);
  assert.equal(keyops.pubkeyOf(parsed), pk);
  assert.throws(() => keyops.parseNsec("nsec1abc"));
  assert.throws(() => keyops.parseNsec(nip19.npubEncode(pk)));
  assert.throws(() => keyops.parseNsec(42));
});

test("本体で付けた署名は、画面の NDK が計算する id と合い、正しく確かめられる", () => {
  const template = { kind: 1, created_at: 1_700_000_000, tags: [["t", "noroshi"]], content: "こんにちは", pubkey: pk };
  const sig = keyops.signEvent(sk, template);
  const expected = finalizeEvent({ kind: 1, created_at: 1_700_000_000, tags: [["t", "noroshi"]], content: "こんにちは" }, sk);
  assert.ok(verifyEvent({ ...expected, sig }));
  assert.equal(sig.length, 128);
});

test("署名を頼まれたイベントの形を確かめる（ほかの人の pubkey・壊れた形・大きすぎるものは断る）", () => {
  const ok = { kind: 1, created_at: 1, tags: [], content: "" };
  assert.deepEqual(keyops.checkEvent({ ...ok, extra: "x", id: "y", sig: "z" }, pk), ok);
  assert.throws(() => keyops.checkEvent({ ...ok, pubkey: peerPk }, pk));
  assert.throws(() => keyops.checkEvent({ ...ok, kind: 70000 }, pk));
  assert.throws(() => keyops.checkEvent({ ...ok, kind: 1.5 }, pk));
  assert.throws(() => keyops.checkEvent({ ...ok, created_at: -1 }, pk));
  assert.throws(() => keyops.checkEvent({ ...ok, content: 5 }, pk));
  assert.throws(() => keyops.checkEvent({ ...ok, content: "a".repeat(2 * 1024 * 1024 + 1) }, pk));
  assert.throws(() => keyops.checkEvent({ ...ok, tags: [["p", 1]] }, pk));
  assert.throws(() => keyops.checkEvent({ ...ok, tags: ["p"] }, pk));
  assert.throws(() => keyops.checkEvent(null, pk));
  assert.throws(() => keyops.checkEvent([], pk));
});

test("nip44・nip04 で暗号化したものを、相手の鍵で戻せる（方式を書かなければ nip04。NDK と同じ）", () => {
  for (const scheme of ["nip44", "nip04", undefined]) {
    const ct = keyops.encryptFor(sk, peerPk, "ひみつ", scheme);
    assert.equal(keyops.decryptFrom(peerSk, pk, ct, scheme), "ひみつ");
  }
  assert.throws(() => keyops.encryptFor(sk, peerPk, "x", "nip99"));
  assert.throws(() => keyops.encryptFor(sk, "abc", "x", "nip44"));
  assert.throws(() => keyops.decryptFrom(sk, peerPk, 1, "nip44"));
});

test("家の中・このパソコン・特別な番地は「家の中」とみなす", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:192.168.0.1", "::ffff:c0a8:0001", "64:ff9b::10.0.0.1", "nope"]) {
    assert.equal(netguard.isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["1.1.1.1", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
    assert.equal(netguard.isPrivateAddress(ip), false, ip);
  }
});

test("公開の名前でも、引いた番地が家の中を指していれば断る（引けない名前も断る）", async () => {
  const lookupTo = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  assert.equal(await netguard.isPublicHost("blossom.example", lookupTo("93.184.216.34")), true);
  assert.equal(await netguard.isPublicHost("evil.example", lookupTo("192.168.0.10")), false);
  assert.equal(await netguard.isPublicHost("mixed.example", lookupTo("93.184.216.34", "10.0.0.1")), false);
  assert.equal(await netguard.isPublicHost("none.example", lookupTo()), false);
  assert.equal(await netguard.isPublicHost("fail.example", async () => { throw new Error("ENOTFOUND"); }), false);
  assert.equal(await netguard.isPublicHost("localhost", lookupTo("93.184.216.34")), false);
  assert.equal(await netguard.isPublicHost("nas.local", lookupTo("93.184.216.34")), false);
  assert.equal(await netguard.isPublicHost("[::1]"), false);
  assert.equal(await netguard.isPublicHost("8.8.8.8"), true);
});

test("家の中を指す IPv6 の書き方（NAT64 の 16 進・6to4・Teredo・192.0.0.0/24 など）も家の中とみなす", () => {
  for (const ip of ["192.0.0.1", "192.0.0.170", "64:ff9b::c0a8:101", "64:ff9b::a00:1", "64:ff9b:1::1", "2002:c0a8:101::1", "2002:7f00:1::", "2001:0:4136:e378::1", "100::1", "::7f00:1", "::ffff:7f00:1", "fec0::1", "ff02::1", "1:2:3"]) {
    assert.equal(netguard.isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["64:ff9b::808:808", "64:ff9b::8.8.8.8", "2002:808:808::1", "2001:4860:4860::8888", "2a00:1450:4001::200e"]) {
    assert.equal(netguard.isPrivateAddress(ip), false, ip);
  }
});

test("つなぐ番地は確かめた番地に固定する（名前を引き直さない）", async () => {
  const lookupTo = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  assert.deepEqual(await netguard.resolvePublic("blossom.example", lookupTo("93.184.216.34", "2606:4700::1")), { address: "93.184.216.34", family: 4 });
  assert.equal(await netguard.resolvePublic("mixed.example", lookupTo("93.184.216.34", "10.0.0.1")), null);
  const pinned = netguard.pinnedLookup("93.184.216.34", 4);
  const one = await new Promise((resolve) => pinned("rebind.example", {}, (...a: unknown[]) => resolve(a)));
  assert.deepEqual(one, [null, "93.184.216.34", 4]);
  const all = await new Promise((resolve) => pinned("rebind.example", { all: true }, (...a: unknown[]) => resolve(a)));
  assert.deepEqual(all, [null, [{ address: "93.184.216.34", family: 4 }]]);
  const bare = await new Promise((resolve) => pinned("rebind.example", (...a: unknown[]) => resolve(a)));
  assert.deepEqual(bare, [null, "93.184.216.34", 4]);
});

test("pinnedRequest：https でない・家の中を指す行き先にはつながない。転送は受けず、返事は上限まで", async () => {
  await assert.rejects(netguard.pinnedRequest("http://blossom.example/upload"));
  await assert.rejects(netguard.pinnedRequest("https://u:p@blossom.example/upload"));
  let asked = 0;
  const evil: Lookup = async () => {
    asked += 1;
    return [{ address: "127.0.0.1", family: 4 }];
  };
  await assert.rejects(netguard.pinnedRequest("https://evil.example/upload", { lookup: evil }));
  assert.equal(asked, 1);
  // 自動の確認だけの、同じパソコンの http（つなぎ方・転送・上限を確かめる）
  const http = require("node:http") as typeof import("node:http");
  const server = http.createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "http://127.0.0.1:1/" });
      return res.end();
    }
    if (req.url === "/big") {
      res.writeHead(200);
      return res.end("x".repeat(5000));
    }
    let n = 0;
    req.on("data", (c: Buffer) => (n += c.length));
    req.on("end", () => {
      res.writeHead(201, { "x-reason": "ok" });
      res.end(`got ${n}`);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  try {
    const put = await netguard.pinnedRequest(`http://127.0.0.1:${port}/upload`, { method: "PUT", body: new Uint8Array(10), allowLocalHttp: true });
    assert.equal(put.status, 201);
    assert.equal(put.body.toString(), "got 10");
    assert.equal(put.headers["x-reason"], "ok");
    await assert.rejects(netguard.pinnedRequest(`http://127.0.0.1:${port}/redirect`, { allowLocalHttp: true }), /redirect/);
    await assert.rejects(netguard.pinnedRequest(`http://127.0.0.1:${port}/big`, { allowLocalHttp: true, maxBytes: 1000 }), /too large/);
    const cut = await netguard.pinnedRequest(`http://127.0.0.1:${port}/big`, { allowLocalHttp: true, maxBytes: 1000, truncate: true });
    assert.equal(cut.body.length, 1000);
    // 自動の確認の印がなければ、同じパソコンの http にもつながない
    await assert.rejects(netguard.pinnedRequest(`http://127.0.0.1:${port}/upload`));
  } finally {
    server.close();
  }
});
