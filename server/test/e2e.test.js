// 開発用リレー（../scripts/dev-relay.mjs）にイベントを流し、通知が組み立てられるところまで確かめる
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";

import { Store } from "../src/store.js";
import { Watcher } from "../src/watcher.js";

const relayScript = fileURLToPath(new URL("../../scripts/dev-relay.mjs", import.meta.url));
const root = fileURLToPath(new URL("../../", import.meta.url));
// NDK は再接続用のタイマーを持ち続けるので、テストが終わったらプロセスを閉じる
after(() => setTimeout(() => process.exit(), 200));

const canRun = existsSync(relayScript) && existsSync(new URL("../../node_modules/ws", import.meta.url));

test("リレーのリアクションが通知になる", { skip: !canRun && "ルートで npm install が必要", timeout: 30000 }, async () => {
  const port = 17000 + Math.floor(Math.random() * 1000);
  const relay = spawn(process.execPath, [relayScript], { cwd: root, env: { ...process.env, PORT: String(port) } });
  await new Promise((resolve) => relay.stdout.once("data", resolve));
  const url = `ws://localhost:${port}`;

  const me = generateSecretKey();
  const fan = generateSecretKey();
  const store = new Store(null);
  store.upsert("ExponentPushToken[e2e]", { pubkey: getPublicKey(me), relays: [url], types: {} });
  const sent = [];
  const watcher = new Watcher({ store, defaultRelays: [], send: async (tokens, m) => sent.push({ tokens, m }), log: () => {} });

  try {
    await watcher.refresh();
    const publish = (event) =>
      new Promise((resolve) => {
        const ws = new WebSocket(url);
        ws.onopen = () => ws.send(JSON.stringify(["EVENT", event]));
        ws.onmessage = () => {
          ws.close();
          resolve();
        };
      });
    const note = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: "TBBカフェ、来週オープンです" }, me);
    await publish(note);
    const like = finalizeEvent(
      { kind: 7, created_at: Math.floor(Date.now() / 1000) + 1, tags: [["e", note.id], ["p", getPublicKey(me)]], content: "+" },
      fan,
    );
    await publish(like);
    await publish(like); // 同じイベントがもう一度届いても 1 回だけ

    for (let i = 0; i < 50 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].tokens, ["ExponentPushToken[e2e]"]);
    assert.match(sent[0].m.title, /さんがいいねしました$/);
    assert.equal(sent[0].m.body, "「TBBカフェ、来週オープンです」");
    assert.equal(sent[0].m.url, `/thread/${note.id}`);
  } finally {
    watcher.stop();
    relay.kill();
  }
});

test("登録なしで .env の公開鍵を見張り、ntfy の宛先に届ける", { skip: !canRun && "ルートで npm install が必要", timeout: 30000 }, async () => {
  const port = 18000 + Math.floor(Math.random() * 1000);
  const relay = spawn(process.execPath, [relayScript], { cwd: root, env: { ...process.env, PORT: String(port) } });
  await new Promise((resolve) => relay.stdout.once("data", resolve));
  const url = `ws://localhost:${port}`;

  const me = generateSecretKey();
  const fan = generateSecretKey();
  const delivered = [];
  const watcher = new Watcher({
    store: new Store(null),
    defaultRelays: [url],
    send: async () => assert.fail("登録した端末はないので Expo には送らない"),
    fixed: [{ name: "ntfy", pubkey: getPublicKey(me), relays: [], types: ["reply"], deliver: async (m) => delivered.push(m) }],
    log: () => {},
  });

  try {
    await watcher.refresh();
    const publish = (event) =>
      new Promise((resolve) => {
        const ws = new WebSocket(url);
        ws.onopen = () => ws.send(JSON.stringify(["EVENT", event]));
        ws.onmessage = () => {
          ws.close();
          resolve();
        };
      });
    const now = Math.floor(Date.now() / 1000);
    const note = finalizeEvent({ kind: 1, created_at: now, tags: [], content: "元の投稿" }, me);
    // いいねは types に入れていないので届かない。返信だけ届く
    await publish(finalizeEvent({ kind: 7, created_at: now + 1, tags: [["e", note.id], ["p", getPublicKey(me)]], content: "+" }, fan));
    const reply = finalizeEvent({ kind: 1, created_at: now + 2, tags: [["e", note.id], ["p", getPublicKey(me)]], content: "参加します！" }, fan);
    await publish(reply);

    for (let i = 0; i < 50 && delivered.length === 0; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].type, "reply");
    assert.equal(delivered[0].body, "参加します！");
    assert.equal(delivered[0].url, `/thread/${reply.id}`);
  } finally {
    watcher.stop();
    relay.kill();
  }
});

// 署名を確かめない偽のリレー（届いた EVENT をそのまま購読者に流す）。NDK 側で署名を確かめることを確かめる
async function fakeRelay(port) {
  const { WebSocketServer } = await import(new URL("../../node_modules/ws/wrapper.mjs", import.meta.url).href);
  const wss = new WebSocketServer({ port });
  const clients = new Set();
  wss.on("connection", (ws) => {
    const subs = new Set();
    clients.add({ ws, subs });
    ws.on("message", (raw) => {
      const [type, a, b] = JSON.parse(String(raw));
      if (type === "REQ") {
        subs.add(a);
        ws.send(JSON.stringify(["EOSE", a]));
      } else if (type === "EVENT") {
        ws.send(JSON.stringify(["OK", a.id, true, ""]));
        for (const c of clients) for (const sub of c.subs) c.ws.send(JSON.stringify(["EVENT", sub, a]));
      } else if (type === "CLOSE") subs.delete(a);
    });
    ws.on("close", () => clients.forEach((c) => c.ws === ws && clients.delete(c)));
  });
  await new Promise((r) => wss.on("listening", r));
  return wss;
}

test("署名の壊れたイベントは、リレーが流してきても通知しない（何件確かめたあとでも）", { skip: !canRun && "ルートで npm install が必要", timeout: 30000 }, async () => {
  const port = 19000 + Math.floor(Math.random() * 1000);
  const relay = await fakeRelay(port);
  const url = `ws://localhost:${port}`;
  const me = generateSecretKey();
  const fan = generateSecretKey();
  const sent = [];
  const watcher = new Watcher({
    store: new Store(null),
    defaultRelays: [],
    send: async () => {},
    fixed: [{ name: "ntfy", pubkey: getPublicKey(me), relays: [], types: ["mention", "reply", "reaction"], deliver: async (m) => sent.push(m) }],
    log: () => {},
  });
  try {
    // リレーはあとから足す（登録が変わったときの道筋。NDK 3.0.3 はこの道筋で足したリレーの割合の計算が壊れる）
    await watcher.refresh();
    watcher.fixed[0].relays = [url];
    await watcher.refresh();
    assert.equal(watcher.ndk.pool.relays.size, 1);
    await new Promise((r) => setTimeout(r, 500));
    // NDK は確かめた件数が増えると割合を下げる。100 件確かめたあとの状態にしても、全部確かめる設定になっていること
    for (const r of watcher.ndk.pool.relays.values()) {
      r.targetValidationRatio = r.validationRatioFn(r, 100, 0);
      assert.equal(r.shouldValidateEvent(), true);
    }
    const publish = (event) =>
      new Promise((resolve) => {
        const ws = new WebSocket(url);
        ws.onopen = () => ws.send(JSON.stringify(["EVENT", event]));
        ws.onmessage = () => {
          ws.close();
          resolve();
        };
      });
    const now = Math.floor(Date.now() / 1000);
    for (let i = 0; i < 20; i++) {
      const forged = finalizeEvent({ kind: 1, created_at: now + i, tags: [["p", getPublicKey(me)]], content: `にせもの ${i}` }, fan);
      forged.sig = "0".repeat(128);
      await publish(forged);
    }
    const real = finalizeEvent({ kind: 1, created_at: now + 30, tags: [["p", getPublicKey(me)]], content: "ほんもの" }, fan);
    await publish(real);
    for (let i = 0; i < 50 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body, "ほんもの");
  } finally {
    watcher.stop();
    relay.close();
  }
});
