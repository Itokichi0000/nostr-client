import assert from "node:assert/strict";
import { test } from "node:test";

import { createApi, MAX_DEVICES, MAX_PER_PUBKEY, relayAllowed } from "../src/http.js";
import { Store } from "../src/store.js";

async function withServer(apiKey, fn) {
  const store = new Store(null);
  let changes = 0;
  const server = createApi({ store, apiKey, onChange: () => changes++ });
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  try {
    await fn({ base, store, changes: () => changes });
  } finally {
    server.close();
  }
}

const body = { token: "ExponentPushToken[abc]", pubkey: "a".repeat(64), relays: ["wss://yabu.me", "javascript:x"], types: { dm: false } };

test("合言葉が違えば 401", () =>
  withServer("secret", async ({ base }) => {
    const res = await fetch(`${base}/register`, { method: "POST", body: JSON.stringify(body) });
    assert.equal(res.status, 401);
  }));

test("登録と削除", () =>
  withServer("secret", async ({ base, store, changes }) => {
    const headers = { Authorization: "Bearer secret", "Content-Type": "application/json" };
    let res = await fetch(`${base}/register`, { method: "POST", headers, body: JSON.stringify(body) });
    assert.equal(res.status, 200);
    const reg = store.registrations.get(body.token);
    assert.deepEqual(reg.relays, ["wss://yabu.me"]);
    assert.equal(reg.types.dm, false);
    assert.equal(reg.types.zap, true);
    res = await fetch(`${base}/register`, { method: "DELETE", headers, body: JSON.stringify({ token: body.token }) });
    assert.equal(res.status, 200);
    assert.equal(store.registrations.size, 0);
    assert.equal(changes(), 2);
  }));

test("おかしな入力は 400", () =>
  withServer(undefined, async ({ base }) => {
    const res = await fetch(`${base}/register`, { method: "POST", body: JSON.stringify({ ...body, pubkey: "npub1xyz" }) });
    assert.equal(res.status, 400);
    const res2 = await fetch(`${base}/register`, { method: "POST", body: "{" });
    assert.equal(res2.status, 400);
  }));

test("JSON でも中身が object でなければ 400、途中で失敗しても 500 で止まらない", () =>
  withServer(undefined, async ({ base, store }) => {
    for (const raw of ["null", "[]", '"x"', "1"]) {
      const res = await fetch(`${base}/register`, { method: "POST", body: raw });
      assert.equal(res.status, 400, raw);
    }
    store.upsert = () => {
      throw new Error("disk full");
    };
    const res = await fetch(`${base}/register`, { method: "POST", body: JSON.stringify(body) });
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: "internal error" });
    assert.equal((await fetch(`${base}/health`)).status, 200);
  }));

test("見張るリレーは wss:// の公開ホストだけ（localhost・IP・長すぎるものは捨てる）", () => {
  assert.equal(relayAllowed("wss://yabu.me"), true);
  assert.equal(relayAllowed("wss://relay-jp.nostr.wirednet.jp/"), true);
  for (const bad of [
    "ws://yabu.me",
    "wss://localhost",
    "wss://localhost:7777",
    "wss://foo.localhost",
    "wss://relay.local",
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

test("登録は 1 つの公開鍵に 5 台、全体で 200 台まで", () =>
  withServer(undefined, async ({ base, store }) => {
    const post = (b) => fetch(`${base}/register`, { method: "POST", body: JSON.stringify(b) });
    for (let i = 0; i < MAX_PER_PUBKEY; i++) assert.equal((await post({ ...body, token: `ExponentPushToken[${i}]` })).status, 200);
    assert.equal((await post({ ...body, token: "ExponentPushToken[extra]" })).status, 429);
    // 同じ端末の登録し直しは通る
    assert.equal((await post({ ...body, token: "ExponentPushToken[0]" })).status, 200);
    for (let i = store.registrations.size; i < MAX_DEVICES; i++) store.upsert(`ExponentPushToken[x${i}]`, { pubkey: "b".repeat(63) + (i % 10), relays: [], types: {} });
    assert.equal((await post({ ...body, pubkey: "c".repeat(64), token: "ExponentPushToken[full]" })).status, 429);
    assert.equal((await post({ ...body, pubkey: "c".repeat(64), token: "ExponentPushToken[x5]" })).status, 200);
  }));
