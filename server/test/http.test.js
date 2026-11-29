import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { test } from "node:test";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";

import {
  bindHost,
  clientAddress,
  createApi,
  isPrivateAddress,
  localRegisterUrls,
  MAX_DEVICES,
  MAX_EXTRA_RELAYS,
  MAX_PER_PUBKEY,
  MAX_RELAYS_PER_PUBKEY,
  parseTrustProxy,
  RATE_PER_MINUTE,
  relayAllowed,
  startupProblem,
  TIMEOUTS,
} from "../src/http.js";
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
    await fn({ base, store, changes: () => changes, server });
  } finally {
    server.close();
  }
}

const sk = generateSecretKey();
const PK = getPublicKey(sk);
const body = { token: "ExponentPushToken[abc]", pubkey: PK, relays: ["wss://yabu.me", "javascript:x"], types: { dm: false } };

/** NIP-98 の署名を付ける */
function nip98(url, raw, key = sk, extra = {}, method = "POST") {
  const payload = createHash("sha256").update(raw).digest("hex");
  const ev = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["u", url], ["method", method], ["payload", payload]], ...extra }, key);
  return `Nostr ${Buffer.from(JSON.stringify(ev)).toString("base64")}`;
}

/** 登録を消す（署名なし・ほかの鍵でも送れるように） */
function del(base, token, { key = sk, sign = true } = {}) {
  const text = JSON.stringify({ token });
  const headers = { "Content-Type": "application/json", ...(sign ? { Authorization: nip98(`${base}/register`, text, key, {}, "DELETE") } : {}) };
  return fetch(`${base}/register`, { method: "DELETE", headers, body: text });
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
    res = await del(base, body.token);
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

/** Host を書き換えて送る（fetch は Host を変えられない） */
function postWithHost(base, hostHeader, text, auth) {
  const { port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path: "/register", method: "POST", headers: { Host: hostHeader, "Content-Type": "application/json", Authorization: auth, "Content-Length": Buffer.byteLength(text) } },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      },
    );
    req.on("error", reject);
    req.end(text);
  });
}

test("PUBLIC_URL がないとき、Host を書き換えて、ほかのサイトに向けた署名を通させない", () =>
  withServer(undefined, async ({ base, store }) => {
    const text = JSON.stringify(body);
    // 悪いサイトが自分の URL に向けて署名させたもの（本文は自分の端末のトークン）を、Host: evil.example で送る
    assert.equal(await postWithHost(base, "evil.example", text, nip98("https://evil.example/register", text)), 401);
    assert.equal(await postWithHost(base, "notify.example.com", text, nip98("https://notify.example.com/register", text)), 401);
    assert.equal(store.registrations.size, 0);
    // このパソコン・家の中の IP の Host なら、PUBLIC_URL がなくても登録できる
    assert.equal(await postWithHost(base, "192.168.1.20:8787", text, nip98("http://192.168.1.20:8787/register", text)), 200);
    assert.equal(store.registrations.size, 1);
  }));

test("PUBLIC_URL があるときは、その URL に向けた署名だけ", () =>
  withServer(
    undefined,
    async ({ base, store }) => {
      const text = JSON.stringify(body);
      assert.equal(await postWithHost(base, "localhost", text, nip98("http://localhost/register", text)), 401);
      assert.equal(await postWithHost(base, "notify.example.com", text, nip98("https://notify.example.com/register", text)), 200);
      assert.equal(store.registrations.size, 1);
    },
    { publicUrl: "https://notify.example.com/" },
  ));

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
    // 上限で足せないリレーがあるときは、黙って捨てずに断る（登録も変えない）
    const res = await post(base, { ...body, relays: [...fresh] });
    assert.equal(res.status, 429);
    assert.deepEqual(await res.json(), { error: "too many relays", dropped: 3 });
    assert.deepEqual(store.registrations.get(body.token).relays, ["wss://yabu.me"]);
    assert.equal((await post(base, { ...body, relays: fresh.slice(0, 2) })).status, 200);
    assert.equal(store.registrations.get(body.token).relays.length, 2);
  }));

test("1 つの公開鍵が見張らせるリレーは、端末を合わせて MAX_RELAYS_PER_PUBKEY 個まで", () =>
  withServer(undefined, async ({ base, store }) => {
    // 同じ公開鍵のほかの端末が、もう 15 個見張らせている
    store.registrations.set("ExponentPushToken[other]", { pubkey: PK, relays: Array.from({ length: 15 }, (_, i) => `wss://mine${i}.example`), types: {} });
    const fresh = Array.from({ length: 10 }, (_, i) => `wss://new${i}.example`);
    assert.equal((await post(base, { ...body, relays: fresh })).status, 429);
    assert.equal(store.registrations.has(body.token), false);
    assert.equal((await post(base, { ...body, relays: fresh.slice(0, MAX_RELAYS_PER_PUBKEY - 15) })).status, 200);
    assert.equal(store.registrations.get(body.token).relays.length, MAX_RELAYS_PER_PUBKEY - 15);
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
    // ほかの公開鍵で登録した端末の付け替えは、新しい公開鍵の署名があれば通る（枠は増えない）
    assert.equal((await post(base, { ...body, pubkey: pk, token: "ExponentPushToken[x5]" }, { key: other })).status, 200);
    assert.equal(store.registrations.get("ExponentPushToken[x5]").pubkey, pk);
    // 前の持ち主が消せば、空いた枠に登録できる
    assert.equal((await del(base, "ExponentPushToken[0]")).status, 200);
    // （同じ秒に同じ本文で署名すると使い回しとして断られるので、本文を変える）
    assert.equal((await post(base, { ...body, pubkey: pk, token: "ExponentPushToken[full]", types: { zap: false } }, { key: other })).status, 200);
  }, { ratePerMinute: 1000 }));

test("ALLOWED_PUBKEYS・TRUST_PROXY の読み方", async () => {
  const { parsePubkeys } = await import("../src/http.js");
  const a = "a".repeat(64);
  assert.deepEqual(parsePubkeys(` ${a.toUpperCase()} , npub1xyz,, `), [a]);
  assert.deepEqual(parsePubkeys(undefined), []);
  const req = (remoteAddress, xff = "6.6.6.6, 203.0.113.9") => ({ headers: { "x-forwarded-for": xff }, socket: { remoteAddress } });
  // 1（前の版の書き方）は、このパソコンの中のプロキシだけを信じる
  const loop = parseTrustProxy("1");
  assert.equal(clientAddress(req("127.0.0.1"), loop), "203.0.113.9");
  assert.equal(clientAddress(req("::ffff:127.0.0.1"), loop), "203.0.113.9");
  // 信じていない相手が書いた X-Forwarded-For は使わない（外から直に送って、上限を逃れさせない）
  assert.equal(clientAddress(req("10.0.0.1"), loop), "10.0.0.1");
  assert.equal(clientAddress(req("198.51.100.7"), loop), "198.51.100.7");
  assert.equal(clientAddress(req("10.0.0.1"), null), "10.0.0.1");
  assert.equal(parseTrustProxy(""), null);
  assert.equal(parseTrustProxy(undefined), null);
  assert.equal(parseTrustProxy("0"), null);
  assert.equal(parseTrustProxy("not-an-ip"), null);
  // プロキシのアドレスを並べたとき：右から見て、信じるプロキシでない最初のアドレス
  const list = parseTrustProxy("10.0.0.2, 10.0.0.3");
  assert.equal(clientAddress(req("10.0.0.2", "6.6.6.6, 203.0.113.9, 10.0.0.3"), list), "203.0.113.9");
  assert.equal(clientAddress(req("10.0.0.9"), list), "10.0.0.9");
  assert.equal(clientAddress(req("127.0.0.1"), list), "127.0.0.1");
  // 形のおかしい X-Forwarded-For は使わない
  assert.equal(clientAddress(req("10.0.0.2", "evil, 203.0.113.9"), list), "203.0.113.9");
  assert.equal(clientAddress(req("10.0.0.2", "203.0.113.9, garbage"), list), "10.0.0.2");
});

test("TRUST_PROXY：信じていない相手の X-Forwarded-For では、回数の上限を逃れられない", () =>
  withServer(
    undefined,
    async ({ base }) => {
      let last = 0;
      for (let i = 0; i <= 3; i++) last = (await post(base, body, { headers: { "X-Forwarded-For": `203.0.113.${i}` } })).status;
      assert.equal(last, 429);
    },
    { ratePerMinute: 3, trustProxy: "10.0.0.2" },
  ));

test("あふれさせ続けても、上限が解けるのは遅くならない（上限を超えた分は数えない）", async () => {
  let t = 1_700_000_000_000;
  await withServer(
    undefined,
    async ({ base }) => {
      const status = async () => (await fetch(`${base}/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status;
      assert.notEqual(await status(), 429);
      assert.notEqual(await status(), 429);
      assert.equal(await status(), 429);
      t += 30_000;
      for (let i = 0; i < 5; i++) assert.equal(await status(), 429);
      // 最初の 2 回から 1 分たてば、また受け付ける（あふれたときの分は数えていない）
      t += 31_000;
      assert.notEqual(await status(), 429);
    },
    { ratePerMinute: 2, now: () => t },
  );
});

test("外から届くアドレスで、だれでも登録できる設定では起動しない・PUBLIC_URL がなければ 127.0.0.1 で待ち受ける", () => {
  const a = "a".repeat(64);
  assert.equal(bindHost({ registration: true }), "127.0.0.1");
  assert.equal(bindHost({ registration: false, publicUrl: "https://n.example" }), "127.0.0.1");
  assert.equal(bindHost({ registration: true, publicUrl: "https://n.example" }), "0.0.0.0");
  assert.equal(bindHost({ host: "192.168.1.5", registration: true }), "192.168.1.5");
  for (const host of ["0.0.0.0", "::", "192.168.1.5"]) {
    assert.match(startupProblem({ host, registration: true, allowedPubkeys: [], openRegistration: false }) ?? "", /OPEN_REGISTRATION/, host);
    assert.equal(startupProblem({ host, registration: true, allowedPubkeys: [a], openRegistration: false }), null);
    assert.equal(startupProblem({ host, registration: true, allowedPubkeys: [], openRegistration: true }), null);
    assert.equal(startupProblem({ host, registration: false, allowedPubkeys: [], openRegistration: false }), null);
  }
  for (const host of ["127.0.0.1", "localhost", "::1", "[::1]"]) assert.equal(startupProblem({ host, registration: true, allowedPubkeys: [], openRegistration: false }), null, host);
});

test("PUBLIC_URL がないとき、家の中かどうかは Host でなく、つないできた相手のアドレスで見る", () => {
  // 外から Host: 127.0.0.1 と書いても、家の中のふりはできない
  assert.deepEqual(localRegisterUrls("127.0.0.1:8787", "203.0.113.9"), []);
  assert.deepEqual(localRegisterUrls("192.168.1.20:8787", "::ffff:198.51.100.7"), []);
  assert.deepEqual(localRegisterUrls("localhost:8787", "192.168.1.30"), []);
  assert.deepEqual(localRegisterUrls("192.168.1.20:8787", undefined), []);
  assert.deepEqual(localRegisterUrls("192.168.1.20:8787", "::ffff:192.168.1.30"), ["https://192.168.1.20:8787/register", "http://192.168.1.20:8787/register"]);
  assert.deepEqual(localRegisterUrls("localhost:8787", "::1"), ["https://localhost:8787/register", "http://localhost:8787/register"]);
  assert.deepEqual(localRegisterUrls("evil.example", "127.0.0.1"), []);
});

test("登録を消す・付け替えるには、その端末を登録した公開鍵の署名がいる", () =>
  withServer(undefined, async ({ base, store }) => {
    assert.equal((await post(base, body)).status, 200);
    // トークンを知っているだけ（署名なし）では消せない
    assert.equal((await del(base, body.token, { sign: false })).status, 401);
    // ほかの人の鍵の署名では消せない
    const other = generateSecretKey();
    assert.equal((await del(base, body.token, { key: other })).status, 403);
    // POST 向けの署名を DELETE に使い回せない
    const text = JSON.stringify({ token: body.token });
    const wrongMethod = await fetch(`${base}/register`, { method: "DELETE", headers: { "Content-Type": "application/json", Authorization: nip98(`${base}/register`, text) }, body: text });
    assert.equal(wrongMethod.status, 401);
    // 付け替えには、新しい公開鍵の署名が要る（トークンだけ・ほかの鍵の署名では付け替えられない）
    assert.equal((await post(base, { ...body, pubkey: getPublicKey(other) })).status, 401);
    assert.equal(store.registrations.get(body.token).pubkey, PK);
    // 持ち主の署名なら消せる。登録のない端末を消しても 200
    assert.equal((await del(base, body.token)).status, 200);
    assert.equal(store.registrations.size, 0);
    assert.equal((await del(base, "ExponentPushToken[none]", { key: other })).status, 200);
  }));

test("遅い送り手でつなぎっぱなしにさせない（ヘッダー・要求・つなぎっぱなしの時間に上限がある）", () =>
  withServer(undefined, async ({ server }) => {
    assert.equal(server.headersTimeout, TIMEOUTS.headers);
    assert.equal(server.requestTimeout, TIMEOUTS.request);
    assert.equal(server.keepAliveTimeout, TIMEOUTS.keepAlive);
    assert.equal(server.timeout, TIMEOUTS.socket);
    assert.ok(TIMEOUTS.headers <= 30_000 && TIMEOUTS.request <= 60_000);
  }));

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
