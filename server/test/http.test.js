import assert from "node:assert/strict";
import { test } from "node:test";

import { createApi } from "../src/http.js";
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
