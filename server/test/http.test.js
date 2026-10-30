import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";

import { createApi, isPrivateAddress, MAX_DEVICES, MAX_EXTRA_RELAYS, MAX_PER_PUBKEY, RATE_PER_MINUTE, relayAllowed } from "../src/http.js";
import { Store } from "../src/store.js";

/** 名前を引く代わり。evil で終わる名前は家の中のアドレスに向いている */
const lookup = async (host) => [{ address: host.endsWith("evil.example") ? "192.168.1.1" : "93.184.216.34" }];

async function withServer(apiKey, fn, opts = {}) {
  const store = new Store(null);
  let changes = 0;
  const server = createApi({ store, apiKey, onChange: () => changes++, lookup, ...opts });
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  try {
    await fn({ base, store, changes: () => changes });
  } finally {
    server.close();
  }
}

const sk = generateSecretKey();
const PK = getPublicKey(sk);
const body = { token: "ExponentPushToken[abc]", pubkey: PK, relays: ["wss://yabu.me", "javascript:x"], types: { dm: false } };

/** NIP-98 の署名を付ける */
function nip98(url, raw, key = sk, extra = {}) {
  const payload = createHash("sha256").update(raw).digest("hex");
  const ev = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["u", url], ["method", "POST"], ["payload", payload]], ...extra }, key);
  return `Nostr ${Buffer.from(JSON.stringify(ev)).toString("base64")}`;
}

function post(base, b, { key = sk, headers = {}, raw } = {}) {
  const text = raw ?? JSON.stringify(b);
  return fetch(`${base}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: nip98(`${base}/register`, text, key), ...headers },
    body: text,
  });
}

test("合言葉が違えば 401", () =>
  withServer("secret", async ({ base }) => {
    assert.equal((await post(base, body)).status, 401);
    assert.equal((await post(base, body, { headers: { "X-Api-Key": "wrong" } })).status, 401);
    assert.equal((await post(base, body, { headers: { "X-Api-Key": "secret" } })).status, 200);
  }));

test("登録と削除", () =>
  withServer(undefined, async ({ base, store, changes }) => {
    let res = await post(base, body);
    assert.equal(res.status, 200);
    const reg = store.registrations.get(body.token);
    assert.deepEqual(reg.relays, ["wss://yabu.me"]);
    assert.equal(reg.types.dm, false);
    assert.equal(reg.types.zap, true);
    // 同じ内容で登録し直しても、購読し直さない
    assert.equal((await post(base, { ...body, types: { dm: true } })).status, 200);
    assert.equal(changes(), 1);
    res = await fetch(`${base}/register`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: body.token }) });
    assert.equal(res.status, 200);
    assert.equal(store.registrations.size, 0);
    assert.equal(changes(), 2);
  }));

test("NIP-98 の署名がない・別人・本文や URL が違う・古い・使い回しは 401", () =>
  withServer(undefined, async ({ base, store }) => {
    const text = JSON.stringify(body);
    const send = (auth, b = text) => fetch(`${base}/register`, { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) }, body: b });
    assert.equal((await send(null)).status, 401);
    // ほかの人の鍵で署名して、PK として登録しようとする
    assert.equal((await send(nip98(`${base}/register`, text, generateSecretKey()))).status, 401);
    // 署名した本文と違う本文
    assert.equal((await send(nip98(`${base}/register`, text), JSON.stringify({ ...body, relays: ["wss://other.example"] }))).status, 401);
    assert.equal((await send(nip98("https://other.example/register", text))).status, 401);
    assert.equal((await send(nip98(`${base}/register`, text, sk, { created_at: Math.floor(Date.now() / 1000) - 600 }))).status, 401);
    const auth = nip98(`${base}/register`, text);
    assert.equal((await send(auth)).status, 200);
    assert.equal((await send(auth)).status, 401);
    assert.equal(store.registrations.size, 1);
  }));

test("ブラウザのページからの要求（Origin つき・JSON でない）は受けない", () =>
  withServer(undefined, async ({ base, store }) => {
    assert.equal((await post(base, body, { headers: { Origin: "https://evil.example" } })).status, 403);
    assert.equal((await post(base, body, { headers: { "Content-Type": "text/plain" } })).status, 415);
    assert.equal(store.registrations.size, 0);
  }));

test("ntfy だけで使うときは、登録を受け付けない", () =>
  withServer(
    undefined,
    async ({ base, store }) => {
      assert.equal((await post(base, body)).status, 404);
      assert.equal(store.registrations.size, 0);
      assert.equal((await fetch(`${base}/health`)).status, 200);
    },
    { registration: false },
  ));

test("おかしな入力は 400", () =>
  withServer(undefined, async ({ base }) => {
    assert.equal((await post(base, { ...body, pubkey: "npub1xyz" })).status, 400);
    assert.equal((await post(base, null, { raw: "{" })).status, 400);
    assert.equal((await post(base, { ...body, token: `ExponentPushToken[${"x".repeat(300)}]` })).status, 400);
  }));

test("JSON でも中身が object でなければ 400、途中で失敗しても 500 で止まらない", () =>
  withServer(undefined, async ({ base, store }) => {
    for (const raw of ["null", "[]", '"x"', "1"]) {
      const res = await post(base, null, { raw });
      assert.equal(res.status, 400, raw);
    }
    store.upsert = () => {
      throw new Error("disk full");
    };
    const res = await post(base, body);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: "internal error" });
    assert.equal((await fetch(`${base}/health`)).status, 200);
  }));

test("見張るリレーは wss:// の公開ホストだけ（localhost・IP・443 以外のポート・長すぎるものは捨てる）", () => {
  assert.equal(relayAllowed("wss://yabu.me"), true);
  assert.equal(relayAllowed("wss://relay-jp.nostr.wirednet.jp/"), true);
  assert.equal(relayAllowed("wss://yabu.me:443"), true);
  for (const bad of [
    "ws://yabu.me",
    "wss://yabu.me:6379",
    "wss://localhost",
    "wss://localhost:7777",
    "wss://foo.localhost",
    "wss://relay.local",
    "wss://router.lan",
    "wss://127.0.0.1",
    "wss://10.0.0.5:7777",
    "wss://192.168.1.2",
    "wss://169.254.1.1",
    "wss://[::1]",
    "wss://user:pw@yabu.me",
    "wss://yabu.me/" + "a".repeat(300),
    "javascript:x",
    "",
    42,
  ]) {
    assert.equal(relayAllowed(bad), false, String(bad));
    assert.equal(relayAllowed(bad, true), false, String(bad));
  }
  // テストと開発リレー（DEV_RELAY=1）のときだけ ws://localhost を通す
  assert.equal(relayAllowed("ws://localhost:7777"), false);
  assert.equal(relayAllowed("ws://localhost:7777", true), true);
  assert.equal(relayAllowed("ws://127.0.0.1:7777", true), false);
});

test("家の中のアドレスを指す名前のリレーは捨てる・全体の数に上限がある", () =>
  withServer(undefined, async ({ base, store }) => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.0.1", "169.254.169.254", "100.64.0.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) {
      assert.equal(isPrivateAddress(a), true, a);
    }
    assert.equal(isPrivateAddress("93.184.216.34"), false);
    assert.equal(isPrivateAddress("2606:4700::1111"), false);
    assert.equal((await post(base, { ...body, relays: ["wss://relay.evil.example", "wss://yabu.me"] })).status, 200);
    assert.deepEqual(store.registrations.get(body.token).relays, ["wss://yabu.me"]);
    // 全体で MAX_EXTRA_RELAYS 個まで
    for (let i = 0; i < MAX_EXTRA_RELAYS + 5; i++) store.registrations.set(`ExponentPushToken[r${i}]`, { pubkey: "b".repeat(64), relays: [`wss://r${i}.example`], types: {} });
    for (let i = MAX_EXTRA_RELAYS - 2; i < MAX_EXTRA_RELAYS + 5; i++) store.registrations.delete(`ExponentPushToken[r${i}]`);
    const fresh = Array.from({ length: 5 }, (_, i) => `wss://new${i}.example`);
    assert.equal((await post(base, { ...body, relays: [...fresh] })).status, 200);
    assert.equal(store.registrations.get(body.token).relays.length, 2);
  }));

test("同じ所からの要求は 1 分に決まった数まで", () =>
  withServer(undefined, async ({ base }) => {
    let last = 0;
    for (let i = 0; i <= RATE_PER_MINUTE; i++) last = (await post(base, body)).status;
    assert.equal(last, 429);
  }));

test("登録は 1 つの公開鍵に 5 台、全体で 200 台まで", () =>
  withServer(undefined, async ({ base, store }) => {
    for (let i = 0; i < MAX_PER_PUBKEY; i++) assert.equal((await post(base, { ...body, token: `ExponentPushToken[${i}]` })).status, 200);
    assert.equal((await post(base, { ...body, token: "ExponentPushToken[extra]" })).status, 429);
    // 同じ端末の登録し直しは通る
    assert.equal((await post(base, { ...body, token: "ExponentPushToken[0]", types: { zap: false } })).status, 200);
    for (let i = store.registrations.size; i < MAX_DEVICES; i++) store.upsert(`ExponentPushToken[x${i}]`, { pubkey: "b".repeat(63) + (i % 10), relays: [], types: {} });
    const other = generateSecretKey();
    const pk = getPublicKey(other);
    assert.equal((await post(base, { ...body, pubkey: pk, token: "ExponentPushToken[full]" }, { key: other })).status, 429);
    assert.equal((await post(base, { ...body, pubkey: pk, token: "ExponentPushToken[x5]" }, { key: other })).status, 200);
  }, { ratePerMinute: 1000 }));

test("ALLOWED_PUBKEYS・TRUST_PROXY の読み方", async () => {
  const { parsePubkeys, clientAddress } = await import("../src/http.js");
  const a = "a".repeat(64);
  assert.deepEqual(parsePubkeys(` ${a.toUpperCase()} , npub1xyz,, `), [a]);
  assert.deepEqual(parsePubkeys(undefined), []);
  const req = { headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9" }, socket: { remoteAddress: "10.0.0.1" } };
  assert.equal(clientAddress(req, true), "203.0.113.9");
  assert.equal(clientAddress(req, false), "10.0.0.1");
});

test("ALLOWED_PUBKEYS にない公開鍵は、正しく署名していても登録できない", () =>
  withServer(
    undefined,
    async ({ base, store }) => {
      const other = generateSecretKey();
      const res = await post(base, { ...body, token: "ExponentPushToken[other]", pubkey: getPublicKey(other) }, { key: other });
      assert.equal(res.status, 403);
      assert.equal((await post(base, body)).status, 200);
      assert.equal(store.registrations.size, 1);
    },
    { allowedPubkeys: [PK] },
  ));

test("しばらく登録し直していない端末は外す", () => {
  const store = new Store(null);
  store.upsert("ExponentPushToken[old]", { pubkey: PK, relays: [], types: {} });
  store.upsert("ExponentPushToken[new]", { pubkey: PK, relays: [], types: {} });
  store.registrations.get("ExponentPushToken[old]").updatedAt = Date.now() - 61 * 24 * 3600_000;
  assert.equal(store.pruneStale(60 * 24 * 3600_000), true);
  assert.deepEqual([...store.registrations.keys()], ["ExponentPushToken[new]"]);
  assert.equal(store.pruneStale(60 * 24 * 3600_000), false);
});
