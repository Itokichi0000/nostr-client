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
    const note = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: "新しいカフェ、来週オープンです" }, me);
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
    assert.equal(sent[0].m.body, "「新しいカフェ、来週オープンです」");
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

// 届いた EVENT を確かめずにためて、REQ にはためた順に返す偽のリレー（同じ id の写しも、署名が違えば別にためる）
async function storingRelay(port) {
  const { WebSocketServer } = await import(new URL("../../node_modules/ws/wrapper.mjs", import.meta.url).href);
  const wss = new WebSocketServer({ port });
  const stored = [];
  /** 受け取った REQ の条件（どの公開鍵を聞かれたかを見る） */
  wss.reqs = [];
  const clients = new Set();
  const match = (f, e) =>
    (!f.kinds || f.kinds.includes(e.kind)) &&
    (!f.authors || f.authors.includes(e.pubkey)) &&
    (!f.ids || f.ids.includes(e.id)) &&
    (!f["#p"] || e.tags.some((t) => t[0] === "p" && f["#p"].includes(t[1]))) &&
    (!f.since || e.created_at >= f.since);
  wss.on("connection", (ws) => {
    const subs = new Map();
    const client = { ws, subs };
    clients.add(client);
    ws.on("message", (raw) => {
      const [type, a, ...rest] = JSON.parse(String(raw));
      if (type === "REQ") {
        subs.set(a, rest);
        wss.reqs.push(rest);
        for (const e of stored) if (rest.some((f) => match(f, e))) ws.send(JSON.stringify(["EVENT", a, e]));
        ws.send(JSON.stringify(["EOSE", a]));
      } else if (type === "EVENT") {
        stored.push(a);
        ws.send(JSON.stringify(["OK", a.id, true, ""]));
        for (const c of clients) for (const [sub, filters] of c.subs) if (filters.some((f) => match(f, a))) c.ws.send(JSON.stringify(["EVENT", sub, a]));
      } else if (type === "CLOSE") subs.delete(a);
    });
    ws.on("close", () => clients.delete(client));
  });
  await new Promise((r) => wss.on("listening", r));
  return wss;
}

/** 署名の最後の 1 バイトだけを変える（id と中身は本物と同じ） */
const breakSig = (e) => ({ ...e, sig: e.sig.slice(0, -2) + (e.sig.endsWith("00") ? "11" : "00") });

test("署名だけを壊した写しが先に届いても、あとから届いた本物は通知になる（名前の読み込みも同じ）", { skip: !canRun && "ルートで npm install が必要", timeout: 30000 }, async () => {
  const port = 20000 + Math.floor(Math.random() * 1000);
  const relay = await storingRelay(port);
  const url = `ws://localhost:${port}`;
  const me = generateSecretKey();
  const fan = generateSecretKey();
  const sent = [];
  const watcher = new Watcher({
    store: new Store(null),
    defaultRelays: [url],
    send: async () => {},
    fixed: [{ name: "ntfy", pubkey: getPublicKey(me), relays: [], types: ["mention", "reply"], deliver: async (m) => sent.push(m) }],
    log: () => {},
  });
  const publish = (event) =>
    new Promise((resolve) => {
      const ws = new WebSocket(url);
      ws.onopen = () => ws.send(JSON.stringify(["EVENT", event]));
      ws.onmessage = () => {
        ws.close();
        resolve();
      };
    });
  try {
    const now = Math.floor(Date.now() / 1000);
    // 名前（kind 0）は、署名だけ壊した写しが先にたまっている
    const profile = finalizeEvent({ kind: 0, created_at: now - 10, tags: [], content: JSON.stringify({ name: "ふぁん" }) }, fan);
    await publish(breakSig(profile));
    await publish(profile);
    await watcher.refresh();
    await new Promise((r) => setTimeout(r, 500));
    const real = finalizeEvent({ kind: 1, created_at: now, tags: [["p", getPublicKey(me)]], content: "ほんもの" }, fan);
    await publish(breakSig(real));
    await publish(real);
    for (let i = 0; i < 80 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body, "ほんもの");
    assert.match(sent[0].title, /ふぁん/);
  } finally {
    watcher.stop();
    relay.close();
  }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** リレーに 1 つ送って、返事（OK）を待つ */
const publishTo = (url, event) =>
  new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.onopen = () => ws.send(JSON.stringify(["EVENT", event]));
    ws.onmessage = () => {
      ws.close();
      resolve();
    };
  });

test("登録で足されたリレーには、そのリレーを登録した人の公開鍵だけを聞く（ほかの登録者の公開鍵を知らせない）", { skip: !canRun && "ルートで npm install が必要", timeout: 30000 }, async () => {
  const r = Math.floor(Math.random() * 500);
  const shared = await storingRelay(21000 + r);
  const theirs = await storingRelay(21500 + r);
  const sharedUrl = `ws://localhost:${21000 + r}`;
  const theirsUrl = `ws://localhost:${21500 + r}`;
  const x = getPublicKey(generateSecretKey());
  const y = getPublicKey(generateSecretKey());
  const fan = generateSecretKey();
  const store = new Store(null);
  store.upsert("ExponentPushToken[x]", { pubkey: x, relays: [], types: {} });
  // y は自分のリレーを足して登録した（そのリレーの持ち主に、x が登録していることを知らせてはいけない）
  store.upsert("ExponentPushToken[y]", { pubkey: y, relays: [theirsUrl], types: {} });
  const sent = [];
  const watcher = new Watcher({ store, defaultRelays: [sharedUrl], send: async (tokens, m) => sent.push({ tokens, m }), log: () => {} });
  const asked = (relay) => [...new Set(relay.reqs.flat().flatMap((f) => f["#p"] ?? []))].sort();
  try {
    await watcher.refresh();
    for (let i = 0; i < 50 && (shared.reqs.length === 0 || theirs.reqs.length === 0); i++) await sleep(100);
    assert.deepEqual(asked(theirs), [y], "足されたリレーに、ほかの登録者の公開鍵まで聞いた");
    assert.deepEqual(asked(shared), [x, y].sort(), "サーバーの決めたリレーには全員を聞く");

    // y 宛ては y が足したリレーから届く。x 宛てのものは、そのリレーでは聞いていないので届かない
    const now = Math.floor(Date.now() / 1000);
    await publishTo(theirsUrl, finalizeEvent({ kind: 1, created_at: now, tags: [["p", x]], content: "x さんへ" }, fan));
    await publishTo(theirsUrl, finalizeEvent({ kind: 1, created_at: now + 1, tags: [["p", y]], content: "y さんへ" }, fan));
    for (let i = 0; i < 50 && sent.length === 0; i++) await sleep(100);
    await sleep(300);
    assert.deepEqual(
      sent.map((s) => [s.tokens, s.m.body]),
      [[["ExponentPushToken[y]"], "y さんへ"]],
    );

    // つなぎ直したリレーだけ、購読を作り直す（ほかのリレーの購読はそのまま）
    const before = { shared: shared.reqs.length, theirs: theirs.reqs.length };
    const key = [...watcher.relayPubkeys.keys()].find((u) => u.includes(`:${21500 + r}`));
    watcher.subscribe(new Set([key]));
    for (let i = 0; i < 30 && theirs.reqs.length < before.theirs + 2; i++) await sleep(100);
    // 反応などの購読と DM の購読の 2 つ
    assert.equal(theirs.reqs.length, before.theirs + 2);
    for (const req of theirs.reqs.slice(before.theirs)) assert.deepEqual(req[0]["#p"], [y]);
    assert.equal(shared.reqs.length, before.shared);
  } finally {
    watcher.stop();
    shared.close();
    theirs.close();
  }
});

test("今より 10 分以上先の時刻のイベントは通知しない（送ったものの覚え書きがあふれたあとに流し直されても、また通知にならないように）", { skip: !canRun && "ルートで npm install が必要", timeout: 30000 }, async () => {
  const port = 22000 + Math.floor(Math.random() * 1000);
  const relay = await storingRelay(port);
  const url = `ws://localhost:${port}`;
  const me = getPublicKey(generateSecretKey());
  const fan = generateSecretKey();
  const sent = [];
  const watcher = new Watcher({
    store: new Store(null),
    defaultRelays: [url],
    send: async () => {},
    fixed: [{ name: "ntfy", pubkey: me, relays: [], types: ["mention"], deliver: async (m) => sent.push(m) }],
    log: () => {},
  });
  try {
    await watcher.refresh();
    await sleep(500);
    const now = Math.floor(Date.now() / 1000);
    await publishTo(url, finalizeEvent({ kind: 1, created_at: now + 3600, tags: [["p", me]], content: "1 時間先" }, fan));
    await publishTo(url, finalizeEvent({ kind: 1, created_at: now + 120, tags: [["p", me]], content: "時計が少し進んだ人" }, fan));
    for (let i = 0; i < 50 && sent.length === 0; i++) await sleep(100);
    await sleep(500);
    assert.deepEqual(
      sent.map((m) => m.body),
      ["時計が少し進んだ人"],
    );
  } finally {
    watcher.stop();
    relay.close();
  }
});

test("DM：時刻を 1 日前にずらしたギフトラップも、いま届けば知らせる。起動の前からリレーにあったものは知らせない（つなぎ直したあとも）", { skip: !canRun && "ルートで npm install が必要", timeout: 30000 }, async () => {
  const port = 23000 + Math.floor(Math.random() * 1000);
  const relay = await storingRelay(port);
  const url = `ws://localhost:${port}`;
  const me = getPublicKey(generateSecretKey());
  /** ギフトラップのまね（使い捨ての鍵で署名し、時刻を過去にずらす。中身はサーバーには読めない） */
  const wrap = (agoSec, content) => finalizeEvent({ kind: 1059, created_at: Math.floor(Date.now() / 1000) - agoSec, tags: [["p", me]], content }, generateSecretKey());
  const sent = [];
  const watcher = new Watcher({
    store: new Store(null),
    defaultRelays: [url],
    send: async () => {},
    fixed: [{ name: "ntfy", pubkey: me, relays: [], types: ["dm"], deliver: async (m) => sent.push(m) }],
    log: () => {},
  });
  const dmReqs = () => relay.reqs.filter((req) => req[0].kinds?.includes(1059));
  try {
    // 起動の前に届いていた DM（リレーがためている）
    await publishTo(url, wrap(86400 + 600, "前からあった DM"));
    await watcher.refresh();
    for (let i = 0; i < 50 && dmReqs().length === 0; i++) await sleep(100);
    // DM は別の購読で、2 日前から（ギフトラップの時刻は 2 日以内の過去にずらしてある）。ためていた分は多く受け取らない
    const [dm] = dmReqs()[0];
    assert.ok(dm.since <= Math.floor(Date.now() / 1000) - 2 * 86400, `DM の since が新しすぎる：${dm.since}`);
    assert.ok(dm.limit > 0 && dm.limit <= 100);
    assert.ok(!relay.reqs.some((req) => req[0].kinds?.includes(1059) && req[0].kinds.length > 1), "DM を反応などと同じ since で聞いた");
    await sleep(500);
    assert.equal(sent.length, 0, "起動の前からあった DM を知らせた");

    // いま届いた DM（時刻は 1 日前にずらしてある）は知らせる
    await publishTo(url, wrap(86400, "いま届いた DM"));
    for (let i = 0; i < 50 && sent.length === 0; i++) await sleep(100);
    await sleep(300);
    assert.deepEqual(
      sent.map((m) => m.type),
      ["dm"],
    );
    assert.equal(sent[0].title, "新しいDMが届きました");

    // つなぎ直したあと：リレーがためていた分（前からあったもの・もう知らせたもの）は、また知らせない
    const before = dmReqs().length;
    watcher.subscribe(new Set([...watcher.relayPubkeys.keys()]));
    for (let i = 0; i < 30 && dmReqs().length === before; i++) await sleep(100);
    await sleep(500);
    assert.equal(sent.length, 1, "つなぎ直したときに、ためていた DM を知らせた");
    // そのあと届いた DM は知らせる
    await publishTo(url, wrap(3600, "つなぎ直したあとの DM"));
    for (let i = 0; i < 50 && sent.length === 1; i++) await sleep(100);
    assert.equal(sent.length, 2);
  } finally {
    watcher.stop();
    relay.close();
  }
});
