// Web 版を、テスト用のリレーとブラウザで自動で動かして確かめる（直したあとに壊れていないかを見る）。
//
//   npm run e2e              … Web 版を作り直してから確かめる
//   npm run e2e -- --no-build … 前に作ったもの（.e2e-dist）で確かめる
//
// はじめてのときだけ、ブラウザを入れる：npx playwright install chromium
// 公開リレーにはつながない（テスト用のリレーだけ）。ブラウザ拡張（NIP-07）は、テストの中で作った鍵で代わりをする
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { gcm } from "@noble/ciphers/aes.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { chromium } from "playwright";
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, nip04, nip17, nip19, nip44, nip59 } from "nostr-tools";
import WebSocket, { WebSocketServer } from "ws";

import { fakeBolt11 } from "../fake-bolt11.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, ".e2e-dist");
const OUT = path.join(ROOT, ".e2e-out");
/** E2E_PORT_OFFSET=100 などで、ポートをまとめてずらす（同じパソコンで 2 つの確認を同時に動かすとき） */
const PORT_OFFSET = Number(process.env.E2E_PORT_OFFSET ?? 0) || 0;
const RELAY_PORT = 7781 + PORT_OFFSET;
const WEB_PORT = 8781 + PORT_OFFSET;
const RELAY = `ws://localhost:${RELAY_PORT}`;
/** 認証（NIP-42）が要る DM 用リレーのまね（AUTH=1 のテスト用リレー） */
const AUTH_RELAY_PORT = 7782 + PORT_OFFSET;
const AUTH_RELAY = `ws://localhost:${AUTH_RELAY_PORT}`;
/** 認証が要り、返事が遅いリレー（遠い公開リレーの DM 用リレーのまね。LATENCY=400） */
const SLOW_AUTH_RELAY_PORT = 7787 + PORT_OFFSET;
const SLOW_AUTH_RELAY = `ws://localhost:${SLOW_AUTH_RELAY_PORT}`;
/** 認証を必ず断り、断った REQ のたびに AUTH を送り直すリレー（会員だけの DM 用リレーのまね。AUTH_REJECT=1・AUTH_ON_REQ=1） */
const MEMBERS_RELAY_PORT = 7788 + PORT_OFFSET;
const MEMBERS_RELAY = `ws://localhost:${MEMBERS_RELAY_PORT}`;
/** だれも待っていないリレー（届かない DM 用リレーのまね） */
const DEAD_RELAY = `ws://localhost:${7799 + PORT_OFFSET}`;
/** つながるけれど何も返さないリレー（公開リレーによくある、返事の遅いリレーのまね） */
const SILENT_RELAY_PORT = 7786 + PORT_OFFSET;
const SILENT_RELAY = `ws://localhost:${SILENT_RELAY_PORT}`;
const BASE = `http://localhost:${WEB_PORT}`;
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
/** --from=名前の一部：その確認から後だけを流す（途中で止まった全体の確認の続きを流すとき） */
const from = process.argv.find((a) => a.startsWith("--from="))?.slice(7);


const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

// ─── 準備：Web 版を作る・配る、テスト用リレーを立てる ────────────────

function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"] });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} が失敗しました（${code}）`))));
  });
}

async function build() {
  log("Web 版を作っています（テスト用リレーにだけつなぐ設定）…");
  await run("npx", ["expo", "export", "--platform", "web", "--output-dir", DIST, "--clear"], {
    EXPO_PUBLIC_RELAY_MODE: "dev",
    EXPO_PUBLIC_DEV_RELAY_URL: RELAY,
  });
}

/**
 * 公開している Web 版と同じヘッダー（vercel.json の "/(.*)" の分：CSP など）。
 * 付けずに確かめていたので、CSP が eval を禁じて画面が止まるのに気づけなかった
 */
const VERCEL_HEADERS = Object.fromEntries(
  JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"))
    .headers.filter((h) => h.source === "/(.*)")
    .flatMap((h) => h.headers.map((x) => [x.key, x.value]))
    // https のときだけ意味があるもの（localhost で付けると、ブラウザが http を https に読みかえることがある）
    .filter(([key]) => key !== "Strict-Transport-Security"),
);

/** Blossom のまねに置いたもの（sha256 → 中身） */
const blobs = new Map();
/** Blossom のまねに届いた認可（kind 24242）を書いた人（置いた順） */
const blobUploaders = [];
/** Blossom のまねに届いた認可（kind 24242）の id（置いた順。何枚かを 1 回の署名で置いたかを見る） */
const blobAuthIds = [];
/** Blossom のまねが返事を遅らせる時間（置いている途中に投稿する確かめ） */
let blossomDelayMs = 0;

/** dist を配る（vercel.json と同じく、ファイルがない URL は index.html。ヘッダーも同じものを付ける） */
function serve() {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ttf": "font/ttf", ".wav": "audio/wav", ".json": "application/json" };
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, BASE).pathname);
    // Blossom サーバーのまね（DM の暗号化した画像を置く。PUT /blossom/upload、GET /blossom/<sha256>）
    // /blossom-onex/upload：認可の x タグを 1 つしか受け付けない、古い作りのサーバーのまね（まとめた認可は 401）
    if ((pathname === "/blossom/upload" || pathname === "/blossom-onex/upload") && req.method === "PUT") {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        const hash = bytesToHex(sha256(new Uint8Array(body)));
        let auth = null;
        try {
          auth = JSON.parse(Buffer.from(String(req.headers.authorization ?? "").replace(/^Nostr /, ""), "base64").toString("utf8"));
        } catch {
          auth = null;
        }
        // 認可の x タグに、このファイルのハッシュがなければ受け取らない（BUD-11）
        const xs = (auth?.tags ?? []).filter((t) => t[0] === "x").map((t) => t[1]);
        const refuse = (xs.length > 0 && !xs.includes(hash)) || (pathname === "/blossom-onex/upload" && xs.length > 1);
        setTimeout(() => {
          if (refuse) {
            res.writeHead(401, { "content-type": "text/plain", "access-control-allow-origin": "*", "x-reason": "x tag" });
            res.end("unauthorized");
            return;
          }
          blobs.set(hash, body);
          blobUploaders.push(auth?.pubkey ?? null);
          blobAuthIds.push(auth?.id ?? null);
          res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
          res.end(JSON.stringify({ sha256: hash, size: body.length, type: req.headers["content-type"] }));
        }, blossomDelayMs);
      });
      return;
    }
    // 受け取らない Blossom サーバーのまね（Amethyst・リスト：アップロードを kind 10063 の一覧の順に試す確認）
    if (pathname === "/blossom-down/upload") {
      res.writeHead(503, { "content-type": "text/plain", "access-control-allow-origin": "*" });
      res.end("down");
      return;
    }
    if (pathname.startsWith("/blossom/") && req.method === "GET") {
      const blob = blobs.get(pathname.slice("/blossom/".length).replace(/\..*$/, ""));
      res.writeHead(blob ? 200 : 404, { "content-type": "application/octet-stream" });
      res.end(blob ?? "");
      return;
    }
    // Amethyst・動画と写真：動画の投稿の確認に使う小さな動画（scripts/e2e/fixtures の clip.webm）
    if (pathname.startsWith("/e2e-media/")) {
      const file = path.join(ROOT, "scripts/e2e/fixtures", path.basename(pathname));
      if (!fs.existsSync(file)) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": pathname.endsWith(".webm") ? "video/webm" : "application/octet-stream", "content-length": fs.statSync(file).size });
      fs.createReadStream(file).pipe(res);
      return;
    }
    // 細かい動き・見る：読めない画像（予備の URL を試す確認。いつも 404）
    if (pathname.startsWith("/e2e-missing/")) {
      res.writeHead(404, { "access-control-allow-origin": "*" });
      res.end();
      return;
    }
    // 投稿に入れる画像（アプリのアイコンを使う）
    if (pathname.startsWith("/e2e/")) {
      res.writeHead(200, { "content-type": "image/png" });
      fs.createReadStream(path.join(ROOT, "assets/icon", path.basename(pathname))).pipe(res);
      return;
    }
    let file = path.join(DIST, pathname);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
    res.writeHead(200, { ...VERCEL_HEADERS, "content-type": types[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(WEB_PORT, () => resolve(server)));
}

async function startRelay(port = RELAY_PORT, env = {}) {
  // テスト用リレーは、署名の壊れたイベントも配る（悪いリレーのまね）。偽物を信じないのはアプリの仕事
  const p = spawn("node", [path.join(ROOT, "scripts/dev-relay.mjs")], { env: { ...process.env, PORT: String(port), ALLOW_BAD_SIG: "1", ...env }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      await new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://localhost:${port}`);
        ws.on("open", () => (ws.close(), resolve()));
        ws.on("error", reject);
      });
      return p;
    } catch {
      await sleep(100);
    }
  }
  throw new Error("テスト用リレーが立ち上がりません");
}

// ─── テスト用の人と、リレーへの書き込み ───────────────────────────

let socket;
let relayProc;
async function openSocket() {
  socket = new WebSocket(RELAY);
  await new Promise((r) => socket.on("open", r));
}
/** テスト用リレーを止めて、少ししてから立て直す（中身は空に戻る） */
async function restartRelay(downMs = 1500) {
  socket.close();
  relayProc.kill();
  await sleep(downMs);
  relayProc = await startRelay();
  await openSocket();
}
/**
 * リレーを止めて戻したあと、アプリがつなぎ直すまで待つ。NDK が自分で戻すこともあれば、
 * 「0/1 リレー」のままのこともある（そのときは「つなぎ直す」を押す）。「N/M リレー」は 5 秒ごとに数え直すので、まず 6 秒待つ
 */
async function reconnected(page) {
  await sleep(6000);
  await until(
    async () => {
      if (await visible(page, "1/1 リレー")) return true;
      if (await visible(page, "0/1 リレー")) {
        // 表示は 5 秒ごとに数え直すので、押したときにはもうつながっていて「つなぎ直す」が出ないことがある
        await page.getByText("0/1 リレー").filter({ visible: true }).first().click();
        const revive = page.getByText("切れているリレーをつなぎ直す").filter({ visible: true }).first();
        if (await revive.isVisible({ timeout: 1500 }).catch(() => false)) await revive.click();
        else await page.keyboard.press("Escape");
        await sleep(500);
      }
      return false;
    },
    "リレーが止まったあと、つなぎ直しても戻らない",
    20_000,
  );
}
function user(name) {
  const sk = generateSecretKey();
  return { name, sk, pk: getPublicKey(sk) };
}
async function publish(u, template) {
  const event = finalizeEvent({ created_at: now(), content: "", tags: [], ...template }, u.sk);
  await new Promise((resolve) => {
    const onMessage = (data) => {
      const msg = JSON.parse(String(data));
      if (msg[0] === "OK" && msg[1] === event.id) {
        socket.off("message", onMessage);
        resolve();
      }
    };
    socket.on("message", onMessage);
    socket.send(JSON.stringify(["EVENT", event]));
  });
  return event;
}
/** リレーにあるイベントを読む */
async function query(filter) {
  const id = `q${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve) => {
    const got = [];
    const onMessage = (data) => {
      const msg = JSON.parse(String(data));
      if (msg[1] !== id) return;
      if (msg[0] === "EVENT") got.push(msg[2]);
      if (msg[0] === "EOSE") {
        socket.off("message", onMessage);
        socket.send(JSON.stringify(["CLOSE", id]));
        resolve(got);
      }
    };
    socket.on("message", onMessage);
    socket.send(JSON.stringify(["REQ", id, filter]));
  });
}
/** テスト用リレーの、いまある接続（このテストの接続のほか）を、閉じないまま黙らせる */
async function blackhole() {
  await new Promise((resolve) => {
    const on = (d) => {
      if (JSON.parse(String(d))[0] === "BLACKHOLE") {
        socket.off("message", on);
        resolve();
      }
    };
    socket.on("message", on);
    socket.send(JSON.stringify(["BLACKHOLE"]));
  });
}
/** テスト用リレーの、いまある接続（このテストの接続のほか）を切る（アプリはつなぎ直す） */
async function dropConnections() {
  await new Promise((resolve) => {
    const on = (d) => {
      if (JSON.parse(String(d))[0] === "DROP") {
        socket.off("message", on);
        resolve();
      }
    };
    socket.on("message", on);
    socket.send(JSON.stringify(["DROP"]));
  });
}
/** テスト用リレーが受け取った REQ の合計 */
async function reqCount() {
  return new Promise((resolve) => {
    const on = (d) => {
      const m = JSON.parse(String(d));
      if (m[0] === "STATS") {
        socket.off("message", on);
        resolve(m[1].reqs);
      }
    };
    socket.on("message", on);
    socket.send(JSON.stringify(["STATS"]));
  });
}
/** 認証の要るテスト用リレーが、認証がないので断った REQ の合計 */
async function refusedReqsAt(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  const n = await new Promise((resolve) => {
    ws.on("message", (d) => {
      const m = JSON.parse(String(d));
      if (m[0] === "STATS") resolve(m[1].refused);
    });
    ws.send(JSON.stringify(["STATS"]));
  });
  ws.close();
  return n;
}
/** 署名済みのイベントをそのまま送る（DM の封筒など） */
async function sendRaw(event) {
  await new Promise((resolve) => {
    const onMessage = (data) => {
      const msg = JSON.parse(String(data));
      if (msg[0] === "OK" && msg[1] === event.id) {
        socket.off("message", onMessage);
        resolve();
      }
    };
    socket.on("message", onMessage);
    socket.send(JSON.stringify(["EVENT", event]));
  });
}
/** 認証の要るリレーに u として認証してから、送る・読む */
async function withAuth(u, fn) {
  const ws = new WebSocket(AUTH_RELAY);
  const inbox = [];
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  await new Promise((r) => ws.on("open", r));
  const wait = async (pred, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = inbox.findIndex(pred);
      if (i >= 0) return inbox.splice(i, 1)[0];
      await sleep(30);
    }
    throw new Error("認証の要るリレーが返事をしない");
  };
  const [, challenge] = await wait((m) => m[0] === "AUTH");
  const auth = finalizeEvent({ kind: 22242, created_at: now(), content: "", tags: [["relay", AUTH_RELAY], ["challenge", challenge]] }, u.sk);
  ws.send(JSON.stringify(["AUTH", auth]));
  await wait((m) => m[0] === "OK" && m[1] === auth.id);
  const api = {
    send: async (event) => {
      ws.send(JSON.stringify(["EVENT", event]));
      const ok = await wait((m) => m[0] === "OK" && m[1] === event.id);
      if (!ok[2]) throw new Error(`認証の要るリレーが受け取らない：${ok[3]}`);
    },
    query: async (filter) => {
      const id = `a${Math.random().toString(36).slice(2)}`;
      ws.send(JSON.stringify(["REQ", id, filter]));
      const got = [];
      for (;;) {
        const m = await wait((x) => x[1] === id);
        if (m[0] === "EVENT") got.push(m[2]);
        else return got;
      }
    },
  };
  try {
    return await fn(api);
  } finally {
    ws.close();
  }
}
/** 署名の偽物を作る：中身は u のものに見えるが、署名は別人のもの（id は中身に合わせる） */
function forge(u, template) {
  const event = { created_at: now(), content: "", tags: [], ...template, pubkey: u.pk };
  event.id = getEventHash(event);
  event.sig = finalizeEvent({ kind: 1, created_at: now(), content: "x", tags: [] }, generateSecretKey()).sig;
  return event;
}
/** DM を受け取るリレー（kind 10050）を出す */
const dmRelays = (u, urls) => publish(u, { kind: 10050, tags: urls.map((r) => ["relay", r]) });
const profile = (u) => publish(u, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: u.name }) });
const contacts = (u, people) => publish(u, { kind: 3, tags: people.map((p) => ["p", p.pk]) });
const note = (u, content, ago = 0) => publish(u, { kind: 1, created_at: now() - ago, content });

/**
 * Zap のサーバー役。#109 から、自分宛ての Zap の受領は「受け取った人の Lightning アドレスのサーバー（LNURL の nostrPubkey）が書いたもの」
 * だけを出す（開発リレーでも確かめる。zapProvider.ts）。受け取る確認では、受け取る人に zapProfile で lud16 を持たせ、
 * 受領は ZAPPER で書く（中の Zap リクエストは、送った人が署名する）。サーバーのまねは open()・openFresh() が置く（zapProviderRoute）
 */
const ZAP_DOMAIN = "zap.e2e.test";
const ZAPPER = user("e2e-zap-provider");
const zapProfile = (u) => publish(u, { kind: 0, created_at: now() - 3000, content: JSON.stringify({ name: u.name, lud16: `zap@${ZAP_DOMAIN}` }) });

// ─── ブラウザ ──────────────────────────────────────────────

let browser;

/** u の鍵をブラウザ拡張（NIP-07）として渡したブラウザで、ログインまで済ませる */
/**
 * リモート署名（NIP-46）の署名アプリのまね。テスト用リレーで kind 24133 の頼みを受け、u の鍵で答える。
 * reconnect() でつなぎ直す（BLACKHOLE で黙らされたあと）。asks に届いた頼みを残す
 */
function fakeBunker(u, { signWith } = {}) {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  // silent：受け取っても答えない頼み（署名アプリが黙っているまね）。authUrl：connect の前に承認のページ（auth_url）を求める
  // delay：その種類の頼みに返事をするまでの時間（署名アプリが遅いまね。Clave は通知で起きて署名するので数秒かかる）
  // rejects：本人が断ったまね（error: "user rejected" で返す）
  const b = { pk, asks: [], ws: null, secret: null, silent: new Set(), authUrl: null, delay: new Map(), rejects: new Set() };
  const decrypt = (from, content) => {
    try {
      return nip44.decrypt(content, nip44.getConversationKey(sk, from));
    } catch {
      return nip04.decrypt(sk, from, content);
    }
  };
  b.reply = (to, body) => {
    const event = finalizeEvent({ kind: 24133, created_at: now(), tags: [["p", to]], content: nip44.encrypt(JSON.stringify(body), nip44.getConversationKey(sk, to)) }, sk);
    b.ws.send(JSON.stringify(["EVENT", event]));
  };
  const answer = (from, { id, method, params }) => {
    b.asks.push({ method, params });
    if (b.silent.has(method)) return;
    if (b.rejects.has(method)) return b.reply(from, { id, result: "", error: "user rejected" });
    const ck = (other) => nip44.getConversationKey(u.sk, other);
    let result;
    if (method === "connect") {
      if (b.secret && params[1] !== b.secret) return b.reply(from, { id, result: "", error: "secret が違います" });
      if (b.authUrl) {
        b.reply(from, { id, result: "auth_url", error: b.authUrl });
        return setTimeout(() => b.reply(from, { id, result: "ack" }), 800);
      }
      result = "ack";
    } else if (method === "get_public_key") result = u.pk;
    else if (method === "switch_relays") result = "null";
    else if (method === "logout") result = "ack";
    // signWith：別の鍵で署名する（別のアカウントにつながった署名アプリのまね）
    else if (method === "sign_event") result = JSON.stringify(finalizeEvent(JSON.parse(params[0]), signWith ?? u.sk));
    else if (method === "nip44_encrypt") result = nip44.encrypt(params[1], ck(params[0]));
    else if (method === "nip44_decrypt") result = nip44.decrypt(params[1], ck(params[0]));
    else if (method === "nip04_encrypt") result = nip04.encrypt(u.sk, params[0], params[1]);
    else if (method === "nip04_decrypt") result = nip04.decrypt(u.sk, params[0], params[1]);
    else return b.reply(from, { id, result: "", error: `unknown method ${method}` });
    const wait = b.delay.get(method);
    if (wait) setTimeout(() => b.reply(from, { id, result }), wait);
    else b.reply(from, { id, result });
  };
  b.reconnect = async () => {
    b.ws?.terminate();
    const ws = new WebSocket(RELAY);
    await new Promise((r) => ws.on("open", r));
    ws.on("message", (data) => {
      const msg = JSON.parse(String(data));
      if (msg[0] !== "EVENT" || msg[1] !== "bunker") return;
      const e = msg[2];
      try {
        const body = JSON.parse(decrypt(e.pubkey, e.content));
        if (body.method) answer(e.pubkey, body);
      } catch {
        // 読めない頼みは捨てる
      }
    });
    ws.send(JSON.stringify(["REQ", "bunker", { kinds: [24133], "#p": [pk], since: now() - 5 }]));
    b.ws = ws;
  };
  b.uri = (secret) => {
    b.secret = secret ?? null;
    return `bunker://${pk}?relay=${encodeURIComponent(RELAY)}${secret ? `&secret=${secret}` : ""}`;
  };
  b.close = () => b.ws?.terminate();
  return b;
}

/**
 * NWC（NIP-47）のウォレットのまね。テスト用リレーで kind 23194 の頼みを受け、kind 23195 で答える。
 * pay：払うときの答え（preimage を返す・違う preimage を返す・答えない）。asks に届いた頼みを残す
 */
function fakeWallet() {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  const clientSk = generateSecretKey();
  const clientPk = getPublicKey(clientSk);
  const w = { pk, clientPk, asks: [], ws: null, preimages: new Map(), delayMs: 0 };
  w.uri = `nostr+walletconnect://${pk}?relay=${encodeURIComponent(RELAY)}&secret=${bytesToHex(clientSk)}`;
  /** 返事を送る（from：返事を書く鍵。なりすましのときはほかの鍵） */
  w.reply = (req, body, from = sk) => {
    const event = finalizeEvent(
      { kind: 23195, created_at: now(), tags: [["p", clientPk], ["e", req.id]], content: nip04.encrypt(from, clientPk, JSON.stringify(body)) },
      from,
    );
    w.ws.send(JSON.stringify(["EVENT", event]));
  };
  w.start = async () => {
    const ws = new WebSocket(RELAY);
    await new Promise((r) => ws.on("open", r));
    ws.on("message", (data) => {
      const msg = JSON.parse(String(data));
      if (msg[0] !== "EVENT" || msg[1] !== "wallet") return;
      const req = msg[2];
      let body;
      try {
        body = JSON.parse(nip04.decrypt(sk, req.pubkey, req.content));
      } catch {
        return;
      }
      w.asks.push({ method: body.method, params: body.params, req });
      w.onAsk?.(body.method, body.params, req);
      const answer = () => {
        if (body.method === "get_info") w.reply(req, { result_type: "get_info", result: { alias: "e2e wallet", methods: ["pay_invoice", "get_balance", "get_info"] } });
        else if (body.method === "get_balance") w.reply(req, { result_type: "get_balance", result: { balance: 21_000_000 } });
        else if (body.method === "pay_invoice") {
          const preimage = w.preimages.get(body.params.invoice);
          if (preimage) w.reply(req, { result_type: "pay_invoice", result: { preimage } });
        }
      };
      if (w.delayMs) setTimeout(answer, w.delayMs);
      else answer();
    });
    ws.send(JSON.stringify(["REQ", "wallet", { kinds: [23194], "#p": [pk], since: now() - 5 }]));
    w.ws = ws;
  };
  w.close = () => w.ws?.terminate();
  return w;
}

/** 開き直さずに、アプリの中で画面を移る（page.goto は読み込み直しになり、メモリにだけ置いたもの（Web 版の NWC）が消える） */
async function goInApp(page, to) {
  await page.evaluate((u) => {
    history.pushState({}, "", u);
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }, to);
}

/**
 * 払える請求書（preimage を知っている）。返すのは [請求書, preimage の 16 進数]。
 * description（Zap リクエストの文字列）を渡すと、その SHA-256 を description_hash に入れる（Zap の請求書の形）
 */
function payableInvoice(sats, description) {
  const preimage = generateSecretKey();
  const dh = typeof description === "string" ? sha256(new TextEncoder().encode(description)) : undefined;
  return [fakeBolt11(sats, now(), sha256(preimage), dh), bytesToHex(preimage)];
}

// locale：ブラウザの言葉（navigator.language）。画面の言葉は「端末に合わせる」が初期値なので、ふだんは日本語で確かめる。
// 英語の画面を確かめるときは locale: "en-US"（または prefs: { language: "en" }）
// reducedMotion: "reduce"：端末の「視差効果を減らす」がオンのブラウザにする
// play：はじめからオンにしておく遊び機能（{ 機能の id: true }。noroshi.play.v1 に入れる）。playOpts：機能ごとの細かい設定（noroshi.play.opts.v1）
/**
 * 読み込み直す（page.goto・page.reload）前に、アプリが暗号化して置いている途中のもの（ログインの記録など。lib/sealedKv.ts）を
 * 置き終わるまで待つ。ページの中の WebCrypto の暗号化の数を数え、0 になってから少し待つ（3 秒まで）。
 * 待たないと、ログインした直後に読み込み直す確認でログインが消える（#109 のあと、main で多くの確認が落ちていた）
 */
/** zap.e2e.test の Lightning アドレス（LNURL）のまね。受領に署名する鍵は ZAPPER。請求書は Zap リクエストの description_hash を持つ */
async function zapProviderRoute(ctx) {
  await ctx.route(`https://${ZAP_DOMAIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const headers = { "content-type": "application/json", "access-control-allow-origin": "*" };
    if (url.pathname.startsWith("/.well-known/lnurlp/")) {
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ tag: "payRequest", callback: `https://${ZAP_DOMAIN}/cb`, minSendable: 1000, maxSendable: 100_000_000_000, metadata: "[]", allowsNostr: true, nostrPubkey: ZAPPER.pk }),
      });
    }
    if (url.pathname === "/cb") {
      const raw = url.searchParams.get("nostr");
      const [pr] = payableInvoice(Number(url.searchParams.get("amount")) / 1000, raw ?? undefined);
      return route.fulfill({ status: 200, headers, body: JSON.stringify({ pr, routes: [] }) });
    }
    return route.fulfill({ status: 404, headers, body: "{}" });
  });
}

async function guardSeals(ctx, page) {
  await ctx.addInitScript(() => {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || subtle.__e2eCounted) return;
    globalThis.__e2eSeals = 0;
    const encrypt = subtle.encrypt.bind(subtle);
    subtle.encrypt = (...args) => {
      globalThis.__e2eSeals += 1;
      const p = encrypt(...args);
      p.then(
        () => setTimeout(() => (globalThis.__e2eSeals -= 1), 0),
        () => setTimeout(() => (globalThis.__e2eSeals -= 1), 0),
      );
      return p;
    };
    subtle.__e2eCounted = true;
  });
  const settle = async () => {
    const end = Date.now() + 3000;
    while (Date.now() < end) {
      const busy = await page.evaluate(() => globalThis.__e2eSeals ?? 0).catch(() => 0);
      if (!busy) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    await new Promise((r) => setTimeout(r, 40));
  };
  for (const name of ["goto", "reload"]) {
    const orig = page[name].bind(page);
    page[name] = async (...args) => {
      await settle();
      return orig(...args);
    };
  }
}

async function open(u, { width = 390, height = 844, prefs, clock = false, locale = "ja-JP", reducedMotion, play, playOpts, touch = false, torStub } = {}) {
  // touch：触る画面のまね（navigator.maxTouchPoints が 1 になる。一覧を横にはらう動き FeedSwipe は、触る画面のときだけ）
  const ctx = await browser.newContext({ viewport: { width, height }, locale, ...(reducedMotion ? { reducedMotion } : {}), ...(touch ? { hasTouch: true } : {}) });
  // clock：あとで時計を進められるようにする（予約送信の確認。時間はふつうに流れる）
  // clock に Date を渡すと、その時刻から始める（深夜の確認など。あとから時計を戻すと、ページのタイマーが止まって見えるため）
  if (clock) await ctx.clock.install(clock instanceof Date ? { time: clock } : undefined);
  await ctx.exposeFunction("__nip07", async (m, a) => {
    if (m === "getPublicKey") return u.pk;
    if (m === "signEvent") return finalizeEvent(a[0], u.sk);
    if (m === "nip04.encrypt") return nip04.encrypt(u.sk, a[0], a[1]);
    if (m === "nip04.decrypt") return nip04.decrypt(u.sk, a[0], a[1]);
    const ck = nip44.getConversationKey(u.sk, a[0]);
    return m === "nip44.encrypt" ? nip44.encrypt(a[1], ck) : nip44.decrypt(a[1], ck);
  });
  await ctx.addInitScript(
    ([p, play, playOpts]) => {
      if (play && !localStorage.getItem("noroshi.play.v1")) localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: play, fxOff: false, modes: {} }, version: 1 }));
      if (playOpts && !localStorage.getItem("noroshi.play.opts.v1")) localStorage.setItem("noroshi.play.opts.v1", JSON.stringify({ state: { opts: playOpts }, version: 1 }));
      // 送信の取り消し（5 秒待ってから上げる）は、確かめるテストのほかでは切っておく（投稿がすぐリレーに届くように）
      // 投稿の見た目（theme/uiStyle.ts）：前からの確かめは、もちもち（カード・枠つきのボタン）で動かす。
      // はじめの値（シンプル）の確かめは、prefs に uiStyle を渡す（「投稿の見た目：…」）
      const design = { post: "design", actions: "design" };
      if (!localStorage.getItem("sats-os-nostr.prefs")) localStorage.setItem("sats-os-nostr.prefs", JSON.stringify({ state: { undoSend: false, simpleMode: "off", uiStyle: design, ...(p ?? {}) }, version: 1 }));
      // E2E_MARMOT_LOG=2：アプリの中の marmot-ts の記録も出す（E2E_CONSOLE=kind-445 と一緒に使う）
      if (p?.__marmotDebug) localStorage.setItem("debug", "marmot-ts:group-crypto");
      // 利用規約には同意したことにする（lib/terms.ts の TERMS_VERSION。同意の画面は「はじめて開くと」の確認で見る）
      if (!localStorage.getItem("noroshi.terms")) localStorage.setItem("noroshi.terms", "1");
      const c = (m) => (...a) => window.__nip07(m, a);
      window.nostr = { getPublicKey: c("getPublicKey"), signEvent: c("signEvent"), nip04: { encrypt: c("nip04.encrypt"), decrypt: c("nip04.decrypt") }, nip44: { encrypt: c("nip44.encrypt"), decrypt: c("nip44.decrypt") } };
    },
    [process.env.E2E_MARMOT_LOG === "2" ? { ...(prefs ?? {}), __marmotDebug: true } : (prefs ?? null), play ?? null, playOpts ?? null],
  );
  // torStub：Tor の窓口のまね（開発リレーで作った Web 版だけが読む。src/nostr/tor/provider.web.ts）
  if (torStub) await ctx.addInitScript((s) => (window.__noroshiTorStub = s), torStub);
  const page = await ctx.newPage();
  await guardSeals(ctx, page);
  await zapProviderRoute(ctx);
  page.errors = [];
  page.dialogs = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy/i.test(m.text()) && !/fonts\.g/.test(m.text())) page.errors.push(m.text());
  });
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
  // E2E_CONSOLE=文字（| で区切っていくつも）：その文字を含む、画面の console の行を出す
  if (process.env.E2E_CONSOLE)
    page.on("console", async (m) => {
      if (!process.env.E2E_CONSOLE.split("|").some((w) => m.text().includes(w))) return;
      // 書式つきの記録（debug の %s など）は、中身を並べて出す
      const args = await Promise.all(m.args().map((a) => a.jsonValue().catch(() => "")));
      log(`      [console] ${args.filter((a) => !/^color:/.test(String(a))).join(" ").replace(/%c/g, "")}`);
    });
  await page.goto(BASE);
  // 英語の画面では、ログインのボタンも英語（src/i18n）
  const english = prefs?.language ? prefs.language === "en" : !locale.startsWith("ja");
  await page.getByText(english ? "Log in with extension" : "拡張機能でログイン").click();
  // ホームの「フォロー」のタブ（英語の画面では Following）が出るまで待つ
  await page.getByText(english ? "Following" : "フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await waitLoginSaved(page);
  return page;
}

/**
 * ログインの記録（NDK のセッション）を読む。Web 版は暗号化して置く（lib/atRest.ts：IndexedDB の鍵・AES-GCM・置き場の名前を
 * 一緒に確かめる）ので、ページの中でその鍵で開いて読む。前の版の平文ならそのまま読む
 */
const readSessions = (page) =>
  page.evaluate(async () => {
    const raw = localStorage.getItem("ndk-saved-sessions");
    if (!raw) return [];
    if (!raw.startsWith("enc1:")) return JSON.parse(raw);
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("noroshi-keys", 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const key = await new Promise((res, rej) => {
      const q = db.transaction("keys", "readonly").objectStore("keys").get("at-rest-v1");
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    db.close();
    const bin = Uint8Array.from(atob(raw.slice(5)), (c) => c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bin.subarray(0, 12), additionalData: new TextEncoder().encode("ndk-saved-sessions") }, key, bin.subarray(12));
    return JSON.parse(new TextDecoder().decode(plain));
  });

/** ログインの記録を書き換える（前の版の平文の形で置く。アプリは次に開いたときに読んで、暗号化して置き直す） */
const writeSessions = (page, list) => page.evaluate((l) => localStorage.setItem("ndk-saved-sessions", JSON.stringify(l)), list);

/**
 * Web 版はログインの記録を暗号化してから置く（lib/sealedKv.ts。暗号化は少しあとで終わる）。
 * ログインした直後に読み込み直す（page.reload・page.goto）と、置き終わる前にページが消えてログインが残らないので、
 * 置き終わるまで待つ。わざと置き場を壊す確かめもあるので、置けなくても 5 秒で先へ進む
 */
async function waitLoginSaved(page) {
  const saved = () =>
    page
      .evaluate(() => ["ndk-saved-sessions", "ndk-active-pubkey"].every((k) => String(localStorage.getItem(k) ?? "").startsWith("enc1:")))
      .catch(() => false);
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    if (await saved()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** ブラウザ拡張なしで、ログイン画面を開く。terms: false で、利用規約にまだ同意していない端末にする */
async function openFresh({ width = 390, height = 844, terms = true, locale = "ja-JP", prefs } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale });
  // prefs：はじめから入れておく設定（足あと・「見ました」のように、はじめはオフのものを確かめるとき）
  if (prefs) await ctx.addInitScript((p) => localStorage.getItem("sats-os-nostr.prefs") || localStorage.setItem("sats-os-nostr.prefs", JSON.stringify({ state: p, version: 1 })), prefs);
  if (terms) await ctx.addInitScript(() => localStorage.getItem("noroshi.terms") || localStorage.setItem("noroshi.terms", "1"));
  const page = await ctx.newPage();
  await guardSeals(ctx, page);
  await zapProviderRoute(ctx);
  page.errors = [];
  page.dialogs = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
  if (process.env.E2E_CONSOLE) page.on("console", (m) => m.text().includes(process.env.E2E_CONSOLE) && log(`      [console] ${m.text()}`));
  await page.goto(BASE);
  return page;
}

/** ログイン画面の「Nostr のアカウントでログイン」を押して、ログインの方法を出す（アカウントの追加・拡張のあるときははじめから出ている） */
async function openLoginMethods(page) {
  const btn = page.getByRole("button", { name: "Nostr のアカウントでログイン", exact: true }).filter({ visible: true });
  await until(async () => (await btn.count()) > 0 || (await visible(page, "読み取り専用")), "ログイン画面に「Nostr のアカウントでログイン」もログインの方法も出ない", 15_000);
  if (await btn.count()) await btn.first().click();
  await until(() => visible(page, "読み取り専用"), "「Nostr のアカウントでログイン」を押しても、ログインの方法が出ない");
}

/** ログイン画面（またはアカウントを追加）の「新しく作る」で作る。返すのは作った人の公開鍵 */
async function createAccount(page, name, password) {
  // 初回は上の入口、アカウント追加は方式の「新しく作る」から入る。
  const start = page.getByText("はじめての方：アカウントを作る").filter({ visible: true }).first();
  await start.or(page.getByRole("button", { name: "新しく作る", exact: true })).first().click();
  const field = page.getByLabel("名前", { exact: true });
  await until(async () => {
    const box = await field.boundingBox().catch(() => null);
    const vp = page.viewportSize();
    return !!box && !!vp && box.y >= 0 && box.y + box.height <= vp.height;
  }, "「アカウントを作る」を押しても、名前の欄が画面に見えない");
  await field.fill(name);
  await page.getByText("鍵を作る").click();
  const npub = await page.getByText(/^npub1/).filter({ visible: true }).first().textContent();
  if (password) {
    await page.getByLabel("鍵を暗号化するパスワード").fill(password);
    await page.getByLabel("パスワードをもう一度").fill(password);
  } else {
    await page.getByRole("checkbox", { name: /このブラウザに保存する/ }).click();
  }
  // 控えたと答えるまでは始められず、押すとそのわけをボタンのそばに出す
  await page.getByRole("button", { name: "このアカウントで始める" }).click();
  await until(() => visible(page, /にチェックを入れてください/), "控える前に押しても、わけを知らせない");
  await page.getByRole("checkbox", { name: /安全な場所に控えました/ }).click();
  await page.getByRole("button", { name: "このアカウントで始める" }).click();
  return nip19.decode(npub.trim()).data;
}

/** 投稿画面の道具を押す（スマホの幅では「そのほかの道具」の中にあるものは、それを開いてから） */
/** 投稿画面の「そのほか」（投稿の設定の一覧）を開く（もう開いていれば何もしない） */
const composeMoreOpen = async (page) => (await page.getByTestId("compose-more-title").filter({ visible: true }).count().catch(() => 0)) > 0;
async function openComposeMore(page) {
  if (await composeMoreOpen(page)) return;
  await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
  await until(() => composeMoreOpen(page), "投稿画面の「そのほか」が開かない", 5000);
}

async function composeTool(page, label) {
  const direct = page.getByRole("button", { name: label, exact: true }).filter({ visible: true });
  if ((await direct.count()) === 0) await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
  await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).first().click();
}

/** 条件が満たされるまで待つ */
async function until(check, label, ms = 10_000) {
  const t0 = Date.now();
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) {
      // E2E_TRACE=1 で、待った時間を出す（遅いところを探すとき）
      if (process.env.E2E_TRACE) log(`      ${((Date.now() - t0) / 1000).toFixed(1)} 秒：${label}`);
      return;
    }
    await sleep(200);
  }
  throw new Error(`${label}（${ms / 1000} 秒待っても）`);
}
/** 画面に見えているか（前の画面が裏に残っていても、見えているものだけを数える） */
const visible = async (page, text) => (await page.getByText(text).filter({ visible: true }).count().catch(() => 0)) > 0;

// ─── テスト ───────────────────────────────────────────────

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("公開と同じ CSP でも、エラーの画面にならない（アカウントを追加・DM・設定）", async () => {
  const me = user("e2e-csp-me");
  const page = await open(me);
  for (const route of ["/account-add", "/dm", "/settings", "/"]) {
    await page.goto(`${BASE}${route}`);
    await sleep(2500);
    if (await visible(page, /画面を表示できませんでした|Couldn.t show this screen/)) throw new Error(`${route} でエラーの画面になった`);
  }
  if (page.errors.length > 0) throw new Error(`CSP で止まった：${page.errors[0]}`);
  return page;
});

test("ログインして、再読み込みしてもログインが残る", async () => {
  const me = user("e2e-login");
  const page = await open(me);
  await page.reload();
  await until(() => visible(page, "フォロー"), "ホームが出ない");
  if (await visible(page, "拡張機能でログイン")) throw new Error("再読み込みでログインが消えた");
  return page;
});

test("保存したログインを読み込めないときも、ボタンを隠さず、わけとログインし直す入り口を出す", async () => {
  const me = user("e2e-lost-signer");
  const page = await open(me);
  // 保存した署名者を、作り直せない形にする（iPhone で起きていた「黙って読み取り専用になる」の再現）
  const list = await readSessions(page);
  for (const s of list) s.signerPayload = JSON.stringify({ type: "e2e-broken", payload: "" });
  await writeSessions(page, list);
  await page.reload();
  await until(() => visible(page, "ログインを読み込めませんでした"), "署名者を読み込めなかったことを知らせない", 15_000);
  await page.goto(`${BASE}/profile`);
  await until(() => visible(page, "ログインを読み込めませんでした"), "マイページでも知らせない");
  // 署名が要るボタンも出ていて、押すとわけを出す
  await page.getByRole("button", { name: "プロフィールを編集", exact: true }).filter({ visible: true }).first().click();
  await until(async () => page.dialogs.some((d) => /読むだけのログイン/.test(d)), "読み取り専用で押したときに、わけを出さない");
  // 確認で「ログインし直す」を選ぶと、アカウントを追加する画面が開く
  await until(() => visible(page, "拡張機能でログイン"), "わけの確認から、ログインし直す画面が開かない");
  return page;
});

test("左上の Noroshi を押すと使い方が開き、プロフィールの QR コードは色の地に丸い点で描かれ、地を押すと色が変わる", async () => {
  const me = user("e2e-help-me");
  await profile(me);
  const page = await open(me);
  await page.getByLabel("Noroshi の使い方を開く").first().click();
  await until(() => visible(page, "よくある質問"), "Noroshi を押しても使い方が開かない");
  await until(() => visible(page, "Kemuri（24 時間で消える）"), "使い方に Kemuri の説明がない");
  await page.goto(`${BASE}/qr/${me.pk}`);
  await until(async () => (await page.getByLabel(/^色：焚き火/).count()) > 0, "QR コードの画面が開かない");
  const stops = () => page.evaluate(() => [...document.querySelectorAll("stop")].map((s) => s.getAttribute("stop-color") ?? s.getAttribute("stopColor")).join(","));
  const before = await stops();
  if (!before.includes("#ff7a2f")) throw new Error(`QR コードが焚き火の色で描かれていない：${before}`);
  await page.getByLabel(/^色：焚き火/).click();
  await until(async () => (await page.getByLabel(/^色：夕暮れ/).count()) > 0, "地を押しても色が変わらない");
  if ((await stops()) === before) throw new Error("色を変えても QR コードの色が変わらない");
  await until(() => visible(page, "e2e-help-me"), "QR コードの下に名前が出ない");
  // 見回り：SHOT=フォルダ で、色ごとの QR を撮る（読めるかは jsQR などで確かめる）
  if (process.env.SHOT)
    for (let i = 0; i < 5; i++) {
      await page.screenshot({ path: path.join(process.env.SHOT, `qr-${i}.png`) });
      await page.getByLabel(/^色：/).click();
      await sleep(300);
    }
  return page;
});

test("はじめて開くと、使い方のガイドを 1 枚ずつ見てから、利用規約への同意を求める（読める・同意すると方法が出る・開き直しても残る）", async () => {
  const page = await openFresh({ terms: false });
  // はじめは使い方のガイド（src/help/guide.json）。次へで 1 枚ずつ、最後は「はじめる」
  await until(async () => (await visible(page, "1 / 6")) && (await visible(page, "Noroshi へようこそ")), "はじめて開いても、使い方のガイドが出ない", 15_000);
  if (await visible(page, "はじめる前に")) throw new Error("ガイドより先に、利用規約への同意が出ている");
  for (const title of ["アカウントは「鍵」", "のろしを上げる（投稿）", "Kemuri（24 時間で消える）", "DM は暗号化", "いつでも見返せます"]) {
    await page.getByRole("button", { name: "次へ", exact: true }).click();
    await until(() => visible(page, title), `ガイドの「${title}」へ進まない`);
  }
  await page.getByRole("button", { name: "はじめる", exact: true }).click();
  await until(() => visible(page, "はじめる前に"), "ガイドのあとに、利用規約への同意を求めない", 15_000);
  if (await visible(page, "6 / 6")) throw new Error("はじめるを押しても、ガイドが閉じない");
  if (await visible(page, "読み取り専用")) throw new Error("同意する前に、ログインの方法が出ている");
  await page.getByText("プライバシーポリシーを読む").click();
  await until(() => visible(page, "端末の中だけに置くもの"), "プライバシーポリシーが開かない");
  await page.goBack();
  await until(() => visible(page, "はじめる前に"), "プライバシーポリシーから戻れない");
  await page.getByRole("button", { name: "同意して始める" }).click();
  // はじめての人には「アカウントを作る」と「Nostr のアカウントでログイン」の 2 つだけ。方法は押してから出す
  await until(() => visible(page, "Nostr のアカウントでログイン"), "同意しても、ログインの入口が出ない");
  if (await visible(page, "読み取り専用")) throw new Error("はじめから、ログインの方法が全部並んでいる（2 択になっていない）");
  await openLoginMethods(page);
  await page.reload();
  await until(() => visible(page, "Nostr のアカウントでログイン"), "開き直すとログインの入口が出ない");
  if (await visible(page, "はじめる前に")) throw new Error("開き直すと、もう一度同意を求める");
  if (await visible(page, "1 / 6")) throw new Error("開き直すと、もう一度ガイドが出る");
  // App Store Connect に入れる URL：アプリの中と同じ文の Web のページ（index.html に化けない）
  for (const [file, text] of [["privacy.html", "端末の中だけに置くもの"], ["terms.html", "不快な内容・悪質な利用は許しません"]]) {
    const html = await (await fetch(`${BASE}/${file}`)).text();
    if (!html.includes(text)) throw new Error(`/${file} に規約の文がない`);
  }
  return page;
});

test("通報すると、その投稿はすぐに隠れ、通報（kind 1984）がリレーに届く", async () => {
  const me = user("e2e-reporter");
  const spammer = user("e2e-spammer");
  await profile(spammer);
  await note(spammer, "ふつうの投稿です", 120);
  await note(spammer, "スパムの投稿です", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${spammer.pk}`);
  await until(async () => (await visible(page, "スパムの投稿です")) && (await visible(page, "ふつうの投稿です")), "投稿が出ない");
  // いちばん上（新しい方）の投稿の「⋯」
  await page.getByLabel("その他の操作", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("通報…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("スパム", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "スパムの投稿です")), "通報しても投稿が見えたまま");
  if (!(await visible(page, "ふつうの投稿です"))) throw new Error("通報していない投稿まで隠れた");
  await until(async () => (await query({ kinds: [1984], authors: [me.pk] })).length > 0, "通報がリレーに届かない");
  // 開き直しても隠したまま
  await page.reload();
  await until(() => visible(page, "ふつうの投稿です"), "開き直すと投稿が出ない");
  await sleep(1000);
  if (await visible(page, "スパムの投稿です")) throw new Error("開き直すと、通報した投稿がまた出た");
  return page;
});

test("読み取り専用は NIP-05（name@domain）でもログインできる（nostr.json を自分で読む）", async () => {
  const me = user("e2e-readonly-nip05");
  await profile(me);
  const page = await openFresh();
  await page.route("https://nip05ro.e2e.example/.well-known/nostr.json**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ names: { bob: me.pk } }) }),
  );
  await openLoginMethods(page);
  await page.getByText("読み取り専用", { exact: true }).first().click();
  await page.getByLabel("npub または NIP-05").fill("bob@nip05ro.e2e.example");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(page, "読み取り専用でログインしています"), "NIP-05 で読み取り専用のログインができない（NDK の getUserFromNip05 は Zap の fetch で nostr.json を捨てる）", 15_000);
  return page;
});

test("npub だけでログインしたら、読み取り専用だと知らせる", async () => {
  const me = user("e2e-readonly");
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("読み取り専用", { exact: true }).first().click();
  await page.getByLabel("npub または NIP-05").fill(nip19.npubEncode(me.pk));
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(page, "読み取り専用でログインしています"), "読み取り専用だと知らせない", 15_000);
  await waitLoginSaved(page);
  await page.goto(`${BASE}/me`);
  // 開き直した直後は、まだ描いていないことがある（待たずに数えると、ときどき 0 になっていた）
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューに「ブックマーク」が出ていない");
  await page.goto(`${BASE}/profile`);
  await until(async () => (await page.getByRole("button", { name: "プロフィールを編集", exact: true }).filter({ visible: true }).count()) > 0, "マイページに「プロフィールを編集」が出ていない");
  await page.getByRole("button", { name: "署名方式でログインし直す" }).filter({ visible: true }).first().click();
  await until(() => visible(page, "拡張機能でログイン"), "知らせの「ログインし直す」で画面が開かない");
  return page;
});

test("投稿して、メニューから削除できる（確認が出る）", async () => {
  const me = user("e2e-post");
  const page = await open(me);
  const text = `自動の確認 ${Date.now()}`;
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill(text);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  // 下の「マイページ」から自分の投稿を開く
  await page.getByRole("tab", { name: /^マイページ/ }).last().click();
  await until(() => visible(page, text), "投稿が自分のプロフィールに出ない");
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("この投稿を削除").click();
  await until(async () => !(await visible(page, text)), "削除しても消えない");
  if (!page.dialogs.some((d) => d.includes("投稿を削除しますか"))) throw new Error("削除の確認が出なかった");
  return page;
});

test("動き：自分の投稿を消すと、ぱっと消えずに少し縮みながら薄くなってから一覧から外れる（タイムライン・スレッド）", async () => {
  const me = user("e2e-vanish-me");
  const o = user("e2e-vanish-other");
  await profile(me);
  await profile(o);
  await contacts(me, [o]);
  await note(me, "そっと消える投稿", 30);
  const root = await note(o, "消える返信のある話", 300);
  await publish(me, { kind: 1, created_at: now() - 200, content: "スレッドでそっと消える返信", tags: [["e", root.id, "", "root"], ["p", o.pk]] });
  const page = await open(me);
  // 消える動き（Vanish.web.tsx の CSS の transition）が、その文の入れもので始まったかを覚えておく
  await page.evaluate(() => {
    window.__fades = [];
    document.addEventListener("transitionrun", (e) => {
      if (e.propertyName === "opacity") window.__fades.push((e.target.textContent || "").slice(0, 200));
    });
  });
  const faded = (text) => page.evaluate((t) => window.__fades.some((x) => x.includes(t)), text);
  await until(() => visible(page, "そっと消える投稿"), "自分の投稿が出ない", 15_000);
  await page.getByText("そっと消える投稿", { exact: true }).filter({ visible: true }).first().click({ delay: 800 });
  await page.getByText("この投稿を削除").filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "そっと消える投稿")), "消しても一覧から外れない");
  if (!(await faded("そっと消える投稿"))) throw new Error("自分の投稿を消したとき、薄くならずにぱっと消えた");
  // スレッドの返信も
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "スレッドでそっと消える返信"), "スレッドに自分の返信が出ない", 15_000);
  await sleep(800);
  await page.getByText("スレッドでそっと消える返信", { exact: true }).filter({ visible: true }).first().click({ delay: 800 });
  await page.getByText("この投稿を削除").filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "スレッドでそっと消える返信")), "消してもスレッドから外れない");
  if (!(await faded("スレッドでそっと消える返信"))) throw new Error("スレッドの返信を消したとき、薄くならずにぱっと消えた");
  if (!(await visible(page, "消える返信のある話"))) throw new Error("返信を消したら、開いた投稿まで消えた");
  return page;
});

test("返信すると、返信の数が 1 になる（2 にならない）", async () => {
  const me = user("e2e-reply");
  const author = user("e2e-author");
  await profile(author);
  const target = await note(author, "返信してください", 60);
  const page = await open(me);
  await page.goto(`${BASE}/compose?reply=${target.id}`);
  // 返信先の投稿が読み込めるまで待つ（読み込む前に押すと「返信先の投稿がまだ読み込めていません」で送らない）
  await until(() => visible(page, "返信してください"), "返信先の投稿が出ない", 15_000);
  await page.locator("textarea").first().fill("返信です");
  await page.getByText("返信する").last().click();
  // 送り終わる前に画面を移ると届かないので、リレーに届くのを待つ
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "返信です"), "返信がリレーに届かない", 15_000);
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "返信です"), "返信がスレッドに出ない");
  await sleep(2500);
  const label = await page.getByLabel(/^返信 \d+件/).first().getAttribute("aria-label");
  if (!label?.startsWith("返信 1件")) throw new Error(`返信の数が違う：${label}`);
  return page;
});

test("人をフォローしても、ホームの読んでいた位置が残り、新しい人の投稿が加わる", async () => {
  const me = user("e2e-follow");
  const a = user("e2e-a");
  const b = user("e2e-b");
  await Promise.all([profile(a), profile(b)]);
  // 前からフォローしている人の投稿をたくさん。どれにも、これからフォローする人へのメンションを入れておく
  // （ページを開き直すとアプリごと読み直しになるので、画面の中のリンクとボタンだけで行き来する）
  for (let i = 1; i <= 16; i++) await note(a, `前からの投稿 ${i} nostr:${nip19.npubEncode(b.pk)}`, 400 + i * 10);
  await note(b, "これからフォローする人の投稿", 100);
  await contacts(me, [a]);
  const page = await open(me);
  await until(() => visible(page, "前からの投稿 1 "), "ホームに投稿が出ない", 15_000);
  // 一覧を下へ読み進める
  const scrollTop = () => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll("div")].map((d) => d.scrollTop)));
  await page.mouse.move(195, 600);
  await page.mouse.wheel(0, 900);
  await sleep(800);
  const before = await scrollTop();
  if (before < 300) throw new Error(`下へ読み進められない（${before}px）`);
  await page.getByText("@e2e-b").filter({ visible: true }).first().click();
  await until(() => visible(page, "これからフォローする人の投稿"), "プロフィールが開かない");
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await sleep(1500);
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await sleep(2500);
  const after = await scrollTop();
  if (after < before / 2) throw new Error(`フォローしたら一覧が読み直しになり、先頭に戻った（${before}px → ${after}px）`);
  // 先頭に戻ると、新しくフォローした人の投稿が加わっている
  // （ほかの画面を開いていたあいだに届いたものは「↑ 新しいのろし」に溜まり、先頭に戻ると加わる）
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, -5000);
  await until(() => visible(page, "これからフォローする人の投稿"), "新しくフォローした人の投稿が加わらない", 12_000);
  return page;
});

test("Zap を受け取ると、空に花火と札が出る", async () => {
  const me = user("e2e-zap");
  const fan = user("e2e-fan");
  await profile(fan);
  await zapProfile(me);
  const mine = await note(me, "Zap してね", 120);
  const page = await open(me);
  await sleep(2500);
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "", tags: [["p", me.pk], ["e", mine.id], ["amount", "2100000"]] }, fan.sk);
  await publish(ZAPPER, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(2100)], ["description", JSON.stringify(request)]] });
  await until(() => visible(page, "2,100 sats"), "花火の札が出ない");
  return page;
});

test("ミュートした人のいいねでは、通知の数が増えない", async () => {
  const me = user("e2e-mute");
  const muted = user("e2e-muted");
  const other = user("e2e-other");
  const mine = await note(me, "反応してね", 120);
  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  await sleep(2500);
  const like = (u) => publish(u, { kind: 7, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
  await like(muted);
  await sleep(2000);
  if ((await page.getByLabel(/通知、未読/).count()) > 0) throw new Error("ミュートした人のいいねで通知の数が増えた");
  await like(other);
  await until(async () => (await page.getByLabel(/通知、未読 1/).count()) > 0, "ふつうの人のいいねで数が増えない");
  return page;
});

test("のろしの広がり：フォローのつながりから、誰から伝わったかを出す", async () => {
  const me = user("e2e-spread");
  const [b, c, d] = [user("ぶんた"), user("ちさと"), user("でんすけ")];
  await Promise.all([b, c, d].map(profile));
  const n = await note(me, "どこまで届くかな", 3600);
  await contacts(b, [me]);
  await contacts(c, [b]);
  await contacts(d, []);
  const repost = (u, ago) => publish(u, { kind: 6, created_at: now() - ago, content: JSON.stringify(n), tags: [["e", n.id, RELAY], ["p", me.pk]] });
  await repost(b, 3000);
  await repost(c, 2000);
  await repost(d, 1000);
  const page = await open(me);
  await page.goto(`${BASE}/spread/${n.id}`);
  await until(() => visible(page, "ぶんた から（2 段目）"), "2 段目のつながりが出ない", 15_000);
  await until(() => visible(page, "つながり不明"), "つながり不明が出ない");
  return page;
});

test("共有できないブラウザでは、コピーして知らせる", async () => {
  const me = user("e2e-share");
  await note(me, "共有してみる", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "共有してみる"), "投稿が出ない");
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("共有…").click();
  await until(() => visible(page, "コピーしました"), "コピーした知らせが出ない");
  return page;
});

test("パソコンの幅：左のメニュー、N で投稿画面、Esc で戻る", async () => {
  const me = user("e2e-wide");
  const page = await open(me, { width: 1280, height: 800 });
  await until(() => visible(page, "マイページ"), "左のメニューが出ない");
  await page.keyboard.press("n");
  await until(() => visible(page, "新しいのろし"), "N で投稿画面が開かない");
  await page.keyboard.press("Escape");
  await until(async () => !(await visible(page, "新しいのろし")), "Esc で戻らない");
  // 「もっと見る」には、ほかの場所から開けるもの・やめた機能を並べない
  await page.getByRole("button", { name: "もっと見る", exact: true }).click();
  if ((await page.getByRole("link", { name: "ブックマーク", exact: true }).count()) === 0) throw new Error("左のメニューに「ブックマーク」がない");
  for (const label of ["足あと", "コミュニティ", "グループ", "イベント", "ライブ", "星座"])
    if ((await page.getByRole("link", { name: label, exact: true }).count()) === 0) throw new Error(`「もっと見る」に「${label}」がない`);
  for (const label of ["おすすめの人", "下書き", "予約送信", "スタンプ", "Kemuri", "親しい友達", "パスポート", "旅のモード", "声を上げる", "Zap ゴール", "コレクション", "フォローパック", "いいね・ブックマーク"])
    if ((await page.getByRole("link", { name: label, exact: true }).count()) > 0) throw new Error(`「もっと見る」に「${label}」が残っている`);
  return page;
});

test("リモート署名（bunker://）：接続文字列でつなぎ、署名アプリに署名を頼んで投稿できる", async () => {
  const me = user("e2e-bunker");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri("s3cret"));
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  // NIP-46：connect の最初の引数は署名アプリの公開鍵、2 つ目が secret
  const connect = bunker.asks.find((a) => a.method === "connect");
  if (connect?.params[0] !== bunker.pk || connect?.params[1] !== "s3cret") throw new Error(`connect の引数が違う：${JSON.stringify(connect?.params?.slice(0, 2))}`);
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("署名アプリで署名した投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "署名アプリで署名した投稿"), "署名アプリに頼んだ投稿がリレーに届かない", 20_000);
  // 開き直しても、署名アプリとつながったまま
  await page.reload();
  await until(() => visible(page, "フォロー"), "開き直すとログインが消えた", 15_000);
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("開き直したあとの投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "開き直したあとの投稿"), "開き直したあと署名できない", 20_000);
  bunker.close();
  return page;
});

test("リモート署名：署名アプリで断ると「拒否されました」と出て、投稿はリレーに届かない", async () => {
  const me = user("e2e-bunker-reject");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri());
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  bunker.rejects.add("sign_event");
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("断られる投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "署名アプリで拒否されました"), "断られたのに「拒否されました」が出ない（英語のまま・黙って失敗）", 20_000);
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "断られる投稿")) throw new Error("断られた投稿がリレーに届いた");
  bunker.close();
  return page;
});

test("リモート署名：署名アプリとのつながりが黙って切れても、つなぎ直して頼み直す", async () => {
  const me = user("e2e-bunker-revive");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri());
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  await sleep(1500);
  // アプリのリレーへの接続（署名アプリとのやり取りの接続も）を、閉じないまま黙らせる。署名アプリは新しくつなぎ直す
  await blackhole();
  await bunker.reconnect();
  const asked = bunker.asks.filter((a) => a.method === "sign_event").length;
  // 開き直さずに（page.goto は読み込み直しになり、接続も作り直される）投稿の画面を開く
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("切れたあとでも届く投稿");
  const pressed = Date.now();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "切れたあとでも届く投稿"), "黙って切れたあと、署名を頼み直さない", 40_000);
  // 頼みをリレーが受け取らなかったら、12 秒の見張りを待たずにつなぎ直して頼み直す（前は 12 秒以上待っていた）。
  // 送信の取り消し（5 秒）は押したときから数えるので、上がるのは押してから 5 秒ほど
  const took = Date.now() - pressed;
  if (process.env.E2E_TRACE) log(`      押してから上がるまで ${took}ms`);
  if (took > 10_000) throw new Error(`黙って切れたあと、頼み直すまで待ちすぎる（${took}ms）`);
  if (bunker.asks.filter((a) => a.method === "sign_event").length <= asked) throw new Error("署名アプリに頼みが届いていない");
  bunker.close();
  return page;
});

test("リモート署名（nostrconnect://）：secret を返した署名アプリだけを受け入れる（ack だけのなりすましは受けない）", async () => {
  const me = user("e2e-nostrconnect");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByRole("button", { name: "接続を作る" }).click();
  const uri = await page.getByText(/^nostrconnect:\/\//).filter({ visible: true }).first().textContent();
  const m = uri.match(/^nostrconnect:\/\/([0-9a-f]{64})\?(.*)$/);
  if (!m) throw new Error(`nostrconnect:// を読めない：${uri}`);
  const client = m[1];
  const params = new URLSearchParams(m[2]);
  if (!params.getAll("relay").includes(RELAY)) throw new Error("nostrconnect:// にリレーが書かれていない");
  const secret = params.get("secret");
  // なりすまし：secret を知らないので "ack" だけを返す
  const impostor = fakeBunker(user("e2e-impostor"));
  await impostor.reconnect();
  impostor.reply(client, { id: "x1", result: "ack" });
  await sleep(2500);
  if (await visible(page, "フォロー")) throw new Error("ack だけのなりすましでログインしてしまった");
  impostor.close();
  // 本物の署名アプリ：secret を返す
  bunker.reply(client, { id: "x2", result: secret });
  await until(() => visible(page, "フォロー"), "secret を返してもログインできない", 20_000);
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("nostrconnect で署名した投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "nostrconnect で署名した投稿"), "nostrconnect の署名アプリで投稿できない", 20_000);
  bunker.close();
  return page;
});

test("秘密鍵を控えるときは、鍵を開いたあとでも必ずパスワードを聞き直す", async () => {
  const page = await openFresh();
  await createAccount(page, "e2e-控える人", "correct horse");
  await until(() => visible(page, "フォロー"), "作ったあとホームが出ない", 15_000);
  // ログインの記録は暗号化して置き終わるまで少しかかる（10-118 章）。置き終わる前に読み込み直すと、ログイン画面に戻る
  await waitLoginSaved(page);
  // 作ったばかりで、鍵は開いたまま。それでも画面に出す前に、パスワードで本人を確かめる（開いたままのパソコンでほかの人が写せないように）
  await page.goto(`${BASE}/settings?section=account`);
  await page.getByRole("button", { name: "秘密鍵を控える" }).click();
  await until(() => visible(page, "鍵のロックを解除"), "パスワードを聞かずに秘密鍵を出した");
  if (page.dialogs.some((d) => /nsec1/.test(d))) throw new Error("パスワードを聞く前に秘密鍵を出した");
  await page.getByLabel("パスワード", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "解除" }).click();
  await until(async () => page.dialogs.some((d) => /nsec1/.test(d)), "パスワードを入れても秘密鍵を出さない");
  return page;
});

test("保存しない鍵（このタブだけ）の秘密鍵を控えるときは、本人を確かめられないことを伝えて、もう一度聞く", async () => {
  const page = await openFresh();
  await createAccount(page, "e2e-控える人（保存しない）", null);
  await until(() => visible(page, "フォロー"), "作ったあとホームが出ない", 15_000);
  // 保存しない鍵は読み込み直すと消えるので、開き直さずに設定へ
  await goInApp(page, "/settings?section=account");
  // 「本人を確かめられません」は断る（ほかの確認には答える）
  page.removeAllListeners("dialog");
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.message().includes("本人を確かめられません") ? d.dismiss() : d.accept()));
  await page.getByRole("button", { name: "秘密鍵を控える" }).click();
  await until(() => page.dialogs.some((d) => d.includes("本人を確かめられません")), "確かめる方法のない鍵なのに、そのことを伝えて聞き直さない");
  await sleep(800);
  if (page.dialogs.some((d) => /nsec1/.test(d))) throw new Error("「やめる」と答えたのに秘密鍵を出した");
  // 「それでも表示する」と答えれば出す
  page.removeAllListeners("dialog");
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
  await page.getByRole("button", { name: "秘密鍵を控える" }).click();
  await until(async () => page.dialogs.some((d) => /nsec1/.test(d)), "答えても秘密鍵を出さない");
  return page;
});

test("ウォレット（NWC）：ウォレット本人の返事だけを受け、支払いは preimage で確かめる（なりすましの「失敗」で払い直させない）", async () => {
  const me = user("e2e-nwc-me");
  const friend = user("e2e-nwc-friend");
  await profile(friend);
  const wallet = fakeWallet();
  await wallet.start();
  const impostorSk = generateSecretKey();
  const [good, goodPre] = payableInvoice(21);
  const [bad] = payableInvoice(42);
  wallet.preimages.set(good, goodPre);
  // 違う請求書の preimage を返す（払ったという証拠にならない）
  wallet.preimages.set(bad, bytesToHex(generateSecretKey()));
  // なりすまし：本物のウォレットより先に、自分の鍵で「失敗」を返す
  wallet.onAsk = (method, _params, req) => {
    if (method === "pay_invoice") wallet.reply(req, { result_type: "pay_invoice", error: { code: "PAYMENT_FAILED", message: "なりすましの失敗" } }, impostorSk);
  };
  wallet.delayMs = 0;
  const first = await publish(friend, { kind: 1, content: `この請求書を払ってください ${good}` });
  const second = await publish(friend, { kind: 1, content: `こちらもお願いします ${bad}` });
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  // 本物の返事はなりすましより遅れて届く
  wallet.delayMs = 1500;
  await goInApp(page, `/thread/${first.id}`);
  await until(() => visible(page, "この請求書を払ってください"), "投稿の画面に移れない", 10_000);
  await page.getByRole("button", { name: "払う", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "支払いました"), "本物のウォレットが払ったのに「支払いました」と出ない（なりすましの返事を受けた？）", 20_000);
  if (await visible(page, "なりすましの失敗")) throw new Error("なりすましの返事を受け取った");
  // 違う preimage：払ったと見なさない
  await goInApp(page, `/thread/${second.id}`);
  await until(() => visible(page, "こちらもお願いします"), "2 つ目の投稿の画面に移れない", 10_000);
  await page.getByRole("button", { name: "払う", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, /この請求書の支払いと合いません/), "請求書と合わない preimage を、払った証拠として受けた", 20_000);
  wallet.close();
  return page;
});

test("ウォレット（NWC）はアカウントごと：あるアカウントでつないだウォレットは、ほかのアカウントでは使わず、戻すとまたつながる", async () => {
  const main = user("e2e-nwcacct-main");
  await profile(main);
  const wallet = fakeWallet();
  await wallet.start();
  wallet.delayMs = 0;
  const page = await open(main);
  await page.goto(`${BASE}/account-add`);
  await createAccount(page, "e2e-nwcacct-sub", "sub password");
  await until(async () => !(await visible(page, "アカウントを追加")), "作ったあと画面が閉じない", 15_000);
  // Web 版の接続文字列はメモリにだけ置くので、ここからは読み込み直さずに画面を移る
  const switchTo = async (name) => {
    await goInApp(page, "/me");
    await page.getByText("アカウントの切り替え", { exact: true }).filter({ visible: true }).first().click();
    await until(() => visible(page, name), `切り替えの一覧に ${name} が出ない`, 10_000);
    await page.getByText(name, { exact: true }).filter({ visible: true }).last().click();
    await until(() => visible(page, `${name} に切り替えました`), `${name} に切り替わらない`, 10_000);
  };
  await switchTo("e2e-nwcacct-main");
  await goInApp(page, "/settings?section=wallet");
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  // ほかのアカウントに切り替えると、そのウォレットは使わない
  await switchTo("e2e-nwcacct-sub");
  await goInApp(page, "/settings?section=wallet");
  await until(() => visible(page, "ウォレットをつなぐ"), "ほかのアカウントでも、前のアカウントのウォレットがつながったまま", 10_000);
  if (await visible(page, "e2e wallet")) throw new Error("ほかのアカウントで、前のアカウントのウォレットが出る");
  // 戻すと、そのアカウントのウォレットにまたつながる
  await switchTo("e2e-nwcacct-main");
  await goInApp(page, "/settings?section=wallet");
  await until(() => visible(page, "e2e wallet"), "元のアカウントに戻しても、そのアカウントのウォレットにつながらない", 20_000);
  wallet.close();
  return page;
});

test("リモート署名：ログアウトしたあと、返事を待っていた頼みを署名アプリへ送り直さない（12 秒の見張りがつなぎ直していた）", async () => {
  const me = user("e2e-bunker-logout");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri());
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  // 署名アプリが返事をしないあいだに、投稿の署名を頼む
  bunker.silent.add("sign_event");
  const asked = () => bunker.asks.filter((a) => a.method === "sign_event" && String(a.params?.[0]).includes("ログアウト前の投稿")).length;
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("ログアウト前の投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => asked() === 1, "署名アプリに頼みが届かない", 10_000);
  // 返事を待っているあいだにログアウトする（開き直さずに設定へ）
  await goInApp(page, "/settings?section=account");
  await page.getByRole("button", { name: "ログアウト", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "はじめての方：アカウントを作る"), "ログアウトしない", 15_000);
  // 返事のない頼みを送り直す見張りは 12 秒。それを過ぎても、署名アプリに頼み直さない
  await sleep(16_000);
  if (asked() !== 1) throw new Error(`ログアウトしたあとに、署名の頼みを署名アプリへ送り直した（${asked()} 回届いた）`);
  // ログアウトしたことを署名アプリに知らせる（NIP-46 の logout）
  if (!bunker.asks.some((x) => x.method === "logout")) throw new Error("ログアウトしたのに、署名アプリに logout を送っていない");
  bunker.close();
  return page;
});

test("リモート署名（NIP-05）：nostr.json に書かれたリレーを確かめてつなぎ、承認のページは https のものだけ開く", async () => {
  const me = user("e2e-nip05-bunker");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  // https でない承認のページ（開いてはいけない）
  bunker.authUrl = "http://e2e-approve.example/approve";
  const page = await openFresh();
  const opened = [];
  page.context().on("page", (p) => opened.push(p.url()));
  const sockets = [];
  page.on("websocket", (ws) => sockets.push(ws.url()));
  await page.route("https://nip05.e2e.example/.well-known/nostr.json**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ names: { alice: bunker.pk }, nip46: { [bunker.pk]: ["ws://e2e-plain.example:7777", "javascript:alert(1)", RELAY] } }),
    }),
  );
  await openLoginMethods(page);
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill("alice@nip05.e2e.example");
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "NIP-05（name@domain）で署名アプリにつなげない", 25_000);
  await sleep(500);
  if (opened.length > 0) throw new Error(`https でない承認のページを開いた：${opened.join("、")}`);
  if (sockets.some((u) => u.includes("e2e-plain.example"))) throw new Error("nostr.json に書かれた ws:// の知らないリレーにつないだ");
  if (!bunker.asks.some((a) => a.method === "connect")) throw new Error("署名アプリに connect を頼んでいない");
  if (page.errors.length > 0) throw new Error(page.errors[0]);
  bunker.close();
  return page;
});

test("リモート署名：署名アプリが別の鍵で署名したら、送らずに知らせる", async () => {
  const me = user("e2e-bunker-wrongkey");
  const bunker = fakeBunker(me, { signWith: generateSecretKey() });
  await bunker.reconnect();
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri());
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("別の鍵の署名");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, /署名アプリが返した署名が、このアカウントのものと合いません/), "署名が合わないことを知らせない", 20_000);
  await sleep(1500);
  const sent = await query({ kinds: [1], authors: [me.pk] });
  if (sent.some((e) => e.content === "別の鍵の署名")) throw new Error("合わない署名の投稿をリレーに送った");
  bunker.close();
  return page;
});

test("通知：署名の正しくない返信（ほかの人のなりすまし）は出さない", async () => {
  const me = user("e2e-forged-alert-me");
  const friend = user("e2e-forged-alert-friend");
  await profile(friend);
  const mine = await publish(me, { kind: 1, content: "なりすましの通知の確認" });
  await sendRaw(forge(friend, { kind: 1, content: "なりすましの返信", tags: [["e", mine.id, "", "root"], ["p", me.pk]] }));
  await publish(friend, { kind: 1, content: "本物の返信", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "本物の返信"), "本物の返信の通知が出ない", 15_000);
  await sleep(1500);
  if (await visible(page, "なりすましの返信")) throw new Error("署名の正しくない返信を通知に出した");
  return page;
});

test("プロフィールの編集：偽の新しいプロフィール（署名が正しくない）を土台にしない", async () => {
  const me = user("e2e-pedit-forged");
  await publish(me, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "本物", display_name: "本物の名前", lud16: "real@example.com" }) });
  // 偽物：Lightning アドレスを差し替えた、より新しいプロフィール
  await sendRaw(forge(me, { kind: 0, created_at: now() - 60, content: JSON.stringify({ name: "偽物", display_name: "偽物の名前", lud16: "evil@example.com" }) }));
  const page = await open(me);
  await page.goto(`${BASE}/profile-edit`);
  await until(async () => (await page.getByLabel("表示名", { exact: true }).inputValue().catch(() => "")) !== "", "プロフィールが読み込まれない", 15_000);
  const shown = await page.getByLabel("表示名", { exact: true }).inputValue();
  if (shown !== "本物の名前") throw new Error(`偽のプロフィールを土台にした（表示名：${shown}）`);
  await page.getByLabel("自己紹介", { exact: true }).fill("本物から編集");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await until(
    async () => (await query({ kinds: [0], authors: [me.pk] })).some((e) => e.content.includes("本物から編集")),
    "保存したプロフィールがリレーに届かない",
    15_000,
  );
  const saved = (await query({ kinds: [0], authors: [me.pk] })).find((e) => e.content.includes("本物から編集"));
  if (JSON.parse(saved.content).lud16 !== "real@example.com") throw new Error("偽のプロフィールの Lightning アドレスで保存した");
  return page;
});

test("プロフィールの編集：いちばん新しい本物の、署名だけ壊した写しが先に届いても、古い版でなくそれを土台にする", async () => {
  const me = user("e2e-pedit-copyfirst");
  await publish(me, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "古い版", display_name: "古い版" }) });
  // いちばん新しい本物（ほかのアプリで書いた、Noroshi の知らない項目つき）
  const latest = await publish(me, { kind: 0, created_at: now() - 60, content: JSON.stringify({ name: "新しい版", display_name: "新しい版", other_app_field: "残す" }) });
  await sendRaw({ ...latest, sig: finalizeEvent({ kind: 1, created_at: now(), content: "x", tags: [] }, generateSecretKey()).sig });
  // テスト用リレーは、同じ id の写しを本物より先に配る
  await configRelay({ fakesFirst: true });
  try {
    const page = await open(me);
    await page.goto(`${BASE}/profile-edit`);
    await until(async () => (await page.getByLabel("表示名", { exact: true }).inputValue().catch(() => "")) !== "", "プロフィールが読み込まれない", 15_000);
    await page.getByLabel("自己紹介", { exact: true }).fill("写しの確かめから編集");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await until(
      async () => (await query({ kinds: [0], authors: [me.pk] })).some((e) => e.content.includes("写しの確かめから編集")),
      "保存したプロフィールがリレーに届かない",
      15_000,
    );
    const saved = JSON.parse((await query({ kinds: [0], authors: [me.pk] })).find((e) => e.content.includes("写しの確かめから編集")).content);
    if (saved.other_app_field !== "残す") throw new Error(`古い版を土台にして、新しい版の項目を消した（${JSON.stringify(saved)}）`);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("DM（Web）：写真・動画・音声でないファイル（text/html など）は、このサイトのページとして開かず保存する", async () => {
  const me = user("e2e-dmhtml-me");
  const friend = user("e2e-dmhtml-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 5, content: "ファイルを送ります", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await sendRaw(fileWrap(friend, me.pk, new TextEncoder().encode("<h1>偽のログイン</h1>"), "text/html"));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "ファイルを送ります"), "DM が出ない", 15_000);
  const file = page.getByLabel("暗号化されたファイル（text/html）").filter({ visible: true }).first();
  await file.waitFor({ timeout: 15_000 });
  let popup = false;
  page.context().once("page", () => (popup = true));
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }), file.click()]);
  if (popup) throw new Error("text/html のファイルを、このサイトのページとして開いた");
  if (!download) throw new Error("ファイルを保存しない");
  return page;
});

test("新しいアカウントを作り、再読み込みしてもパスワードで鍵を開いて投稿できる", async () => {
  const page = await openFresh();
  const pk = await createAccount(page, "e2e-新しい人", "correct horse");
  await until(() => visible(page, "フォロー"), "作ったあとホームが出ない", 15_000);
  await until(async () => (await query({ kinds: [0], authors: [pk] })).some((e) => JSON.parse(e.content).name === "e2e-新しい人"), "プロフィールがリレーに届かない");
  await until(async () => (await query({ kinds: [3, 10002, 10050], authors: [pk] })).length >= 3, "フォロー一覧・リレー一覧が届かない");
  await page.reload();
  await until(() => visible(page, "フォロー"), "再読み込みでログインが消えた");
  // 開き直したあと、最初に鍵を使うところでパスワードを聞く（DM の受信が先に頼むこともある）
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("作ったアカウントで投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "鍵のロックを解除"), "パスワードを聞かれない");
  await page.getByLabel("パスワード", { exact: true }).fill("wrong password");
  await page.getByRole("button", { name: "解除" }).click();
  await until(() => visible(page, "パスワードが違います"), "間違いを知らせない");
  await page.getByLabel("パスワード", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "解除" }).click();
  // 待っていた署名がそのまま続き、投稿される（もう一度押さなくてよい）
  await until(async () => (await query({ kinds: [1], authors: [pk] })).some((e) => e.content === "作ったアカウントで投稿"), "投稿がリレーに届かない", 15_000);
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [pk] })).length !== 1) throw new Error("同じ投稿が 2 回送られた");
  return page;
});

test("2 つ目のアカウントを足しても、投稿画面で選んだアカウントで投稿できる", async () => {
  const me = user("e2e-main");
  await profile(me);
  const page = await open(me);
  await page.goto(`${BASE}/account-add`);
  const second = await createAccount(page, "e2e-sub", "sub password");
  await until(async () => !(await visible(page, "アカウントを追加")), "作ったあと画面が閉じない", 15_000);
  await page.goto(`${BASE}/compose`);
  await until(() => visible(page, "e2e-sub"), "新しいアカウントに切り替わっていない");
  // ほかのアカウント（ブラウザ拡張）で投稿するので、e2e-sub の鍵のパスワードは要らない
  await page.getByLabel("投稿するアカウントを選ぶ").click();
  await page.getByText("e2e-main", { exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "ほかのアカウントで投稿"), "選んだアカウントにならない");
  await page.getByLabel("投稿の本文").fill("切り替えずに投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "切り替えずに投稿"), "選んだアカウントで投稿されない", 15_000);
  if ((await query({ kinds: [1], authors: [second] })).length > 0) throw new Error("使用中のアカウントで投稿された");
  if (await visible(page, "鍵のロックを解除")) throw new Error("使っていない鍵のパスワードを聞かれた");
  return page;
});

test("画像の全画面表示で Esc を押すと、全画面だけが閉じる（下の画面には戻らない）", async () => {
  const me = user("e2e-gallery");
  const author = user("e2e-photo");
  await profile(author);
  const target = await note(author, `写真です ${BASE}/e2e/icon-192.png ${BASE}/e2e/icon-512.png`, 60);
  const page = await open(me, { width: 1280, height: 800 });
  await page.goto(`${BASE}/thread/${target.id}`);
  // スレッド → プロフィールへは画面の中で進む（戻る先があるように）
  await page.getByText("e2e-photo", { exact: true }).filter({ visible: true }).first().click();
  await until(() => page.url().includes("/user/"), "プロフィールが開かない");
  await page.getByLabel(/^画像 1\/2/).filter({ visible: true }).first().click();
  await until(() => visible(page, "1/2"), "全画面にならない");
  await page.keyboard.press("ArrowRight");
  await until(() => visible(page, "2/2"), "→ で次の画像にならない");
  await page.keyboard.press("Escape");
  await until(async () => !(await visible(page, "2/2")), "Esc で全画面が閉じない");
  await sleep(600);
  if (!page.url().includes("/user/")) throw new Error(`Esc で下の画面まで戻った（${page.url()}）`);
  return page;
});

test("けむり：フォローの人の写真つき投稿が自動で並び、♥・投稿を開くが使え、見ると灰色の輪になる（写真なし・返信・ミュート・フォロー外は出ない）", async () => {
  const me = user("e2e-photo-me");
  const friend = user("e2e-photo-friend");
  const later = user("e2e-photo-later");
  const plain = user("e2e-photo-plain");
  const replier = user("e2e-photo-reply");
  const muted = user("e2e-photo-muted");
  const stranger = user("e2e-photo-stranger");
  for (const u of [friend, later, plain, replier, muted, stranger]) await profile(u);
  await contacts(me, [friend, later, plain, replier, muted]);
  const img = (n) => `${BASE}/e2e/icon-${n}.png`;
  const first = await note(friend, `朝の空 ${img(192)} ${img(512)}`, 600);
  const second = await note(friend, `夕方の空 ${img(192)}`, 300);
  await note(plain, "写真のない投稿", 200);
  await publish(replier, { kind: 1, created_at: now() - 200, content: `返信の写真 ${img(192)}`, tags: [["e", first.id, "", "root"], ["p", friend.pk]] });
  await note(muted, `ミュートした人の写真 ${img(192)}`, 200);
  await note(stranger, `フォロー外の写真 ${img(192)}`, 200);
  await publish(friend, { kind: 1, created_at: now() - 100, content: `閲覧注意の写真 ${img(192)}`, tags: [["content-warning", "nsfw"]] });
  // 24 時間より前の写真は並ばない
  await note(later, `きのうの写真 ${img(192)}`, 90_000);

  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  const ring = (u) => page.getByLabel(new RegExp(`^${u.name} の Kemuri`));
  await until(async () => (await ring(friend).count()) > 0, "写真つきの投稿がけむりに並ばない", 15_000);
  const label = await ring(friend).first().getAttribute("aria-label");
  if (!label?.startsWith("e2e-photo-friend の Kemuri 3 件（まだ見ていない）")) throw new Error(`けむりの数・輪が違う：${label}`);
  await sleep(1500);
  for (const u of [plain, replier, muted, stranger, later]) {
    if ((await ring(u).count()) > 0) throw new Error(`${u.name} がけむりに並んだ`);
  }

  // 押すと全画面で、古い写真から。投稿の写真には ♥（元の投稿へのリアクション）がある
  await ring(friend).first().click();
  await until(() => visible(page, "朝の空"), "けむりを開いても本文が出ない");
  await until(() => visible(page, "写真の投稿"), "投稿から来たけむりの印が出ない");
  // 全画面に広がっている（Animated.View に className が効かず、125px に縮んでいたことがある）
  const box = await page.getByLabel("Kemuri", { exact: true }).first().boundingBox();
  if (!box || box.height < 600) throw new Error(`けむりの画面が画面いっぱいに広がらない（高さ ${box?.height}）`);
  await page.getByLabel("この投稿にいいね").click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [first.id] })).length > 0, "けむりの ♥ が元の投稿に届かない");
  // 6 秒で自動で進むので、まだ「夕方の空」でなければ → で進める
  for (let i = 0; i < 3 && !(await visible(page, "夕方の空")); i++) {
    await page.keyboard.press("ArrowRight");
    await sleep(300);
  }
  await until(() => visible(page, "夕方の空"), "→ で次の投稿の写真にならない");
  if (await visible(page, "閲覧注意の写真")) throw new Error("閲覧注意の写真がけむりに出た");
  await page.getByLabel("投稿を開く", { exact: true }).click();
  await until(() => page.url().includes(`/thread/${second.id}`), "「投稿を開く」で元の投稿が開かない");

  // 全部見たので灰色の輪に。開いているあいだに写真の投稿（NIP-68 の kind 20）が届いたら、そのまま列に加わる
  await page.goto(BASE);
  await until(async () => (await page.getByLabel(/^e2e-photo-friend の Kemuri 3 件$/).count()) > 0, "見終わっても灰色の輪にならない", 15_000);
  await publish(later, { kind: 20, content: "いまの写真", tags: [["imeta", `url ${img(512)}`, "m image/png"], ["title", "いま"]] });
  await until(async () => (await page.getByLabel(/^e2e-photo-later の Kemuri 1 件（まだ見ていない）/).count()) > 0, "新しい写真の投稿が列に加わらない");
  return page;
});

test("プロフィールの「いいね」タブ（自分もほかの人も。取り消したいいねは出さない）と、ブックマーク", async () => {
  const me = user("e2e-saved-me");
  const friend = user("e2e-saved-friend");
  await profile(me);
  await profile(friend);
  const liked = await note(friend, "いいねした投稿", 300);
  const unliked = await note(friend, "いいねを取り消した投稿", 200);
  const marked = await note(friend, "ブックマークした投稿", 100);
  const friendLiked = await note(me, "友だちがいいねした自分の投稿", 250);
  await publish(me, { kind: 7, content: "+", tags: [["e", liked.id], ["p", friend.pk]] });
  const undone = await publish(me, { kind: 7, content: "+", tags: [["e", unliked.id], ["p", friend.pk]] });
  await publish(me, { kind: 5, content: "", tags: [["e", undone.id], ["k", "7"]] });
  await publish(me, { kind: 10003, content: "", tags: [["e", marked.id]] });
  await publish(friend, { kind: 7, content: "+", tags: [["e", friendLiked.id], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await page.getByRole("tab", { name: "いいね", exact: true }).click();
  await until(() => visible(page, "いいねした投稿"), "自分のいいねのタブに、いいねした投稿が出ない", 15_000);
  await sleep(1000);
  if (await visible(page, "いいねを取り消した投稿")) throw new Error("取り消したいいねの投稿が出た");
  if (await visible(page, "ブックマークした投稿")) throw new Error("いいねのタブにブックマークが混ざった");
  // ほかの人が何をいいねしているか
  await page.goto(`${BASE}/user/${friend.pk}`);
  await page.getByRole("tab", { name: "いいね", exact: true }).click();
  await until(() => visible(page, "友だちがいいねした自分の投稿"), "ほかの人のいいねのタブに、その人がいいねした投稿が出ない", 15_000);
  // ブックマークだけの画面
  await page.goto(`${BASE}/saved`);
  await until(() => visible(page, "ブックマークした投稿"), "ブックマークした投稿が出ない", 15_000);
  if (await visible(page, "いいねした投稿")) throw new Error("ブックマークの画面に、いいねが混ざった");
  return page;
});

test("プロフィールの「返信」タブは返信だけ、「投稿」タブは返信を除く", async () => {
  const me = user("e2e-replytab-me");
  const friend = user("e2e-replytab-friend");
  await profile(friend);
  const root = await note(me, "返信される元の投稿", 400);
  // 返信は古いところにだけある（新しい投稿がたくさんあっても、さかのぼって探す）
  await publish(friend, { kind: 1, created_at: now() - 300, content: "これは友だちの返信です", tags: [["e", root.id, "", "root"], ["p", me.pk]] });
  for (let i = 0; i < 25; i++) await note(friend, `ふつうの投稿 ${i}`, 200 - i);
  const page = await open(me);
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "ふつうの投稿 24"), "投稿のタブに投稿が出ない", 15_000);
  if (await visible(page, "これは友だちの返信です")) throw new Error("投稿のタブに返信が出た");
  await page.getByRole("tab", { name: "返信", exact: true }).click();
  await until(() => visible(page, "これは友だちの返信です"), "返信のタブに返信が出ない", 20_000);
  if (await visible(page, "ふつうの投稿 24")) throw new Error("返信のタブに、返信でない投稿が出た");
  return page;
});

test("足あと：ほかの人のプロフィールを見ると、相手にだけ届き、相手の足あとに出る（通知サーバーには DM と見えない）", async () => {
  const visitor = user("e2e-foot-visitor");
  const owner = user("e2e-foot-owner");
  await profile(visitor);
  await profile(owner);
  await contacts(visitor, [owner]);
  await publish(owner, { kind: 10050, content: "", tags: [["relay", RELAY]] });
  await note(owner, "足あとの相手の投稿", 30);
  const footprintsTo = async (pk) => (await query({ kinds: [1059], "#p": [pk] })).filter((e) => e.tags.some((t) => t[0] === "k" && t[1] === "2771"));
  // 足あとを残すのは、署名の確認が出ないとき（秘密鍵でログイン）だけ。ページを開き直すと鍵が消えるので、画面の中で動く。
  // 足あとは、はじめはオフ（本人が選んだときだけ送る）なので、オンにして開く
  const page = await openFresh({ prefs: { leaveFootprints: true } });
  await openLoginMethods(page);
  await page.getByText("秘密鍵を入れる").first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(visitor.sk));
  await page.getByText("保存せずにログイン").first().click();
  await until(() => visible(page, "足あとの相手の投稿"), "フォローの人の投稿が出ない", 15_000);
  const openOwner = async () => {
    await page.getByText("e2e-foot-owner", { exact: true }).filter({ visible: true }).first().click();
    await until(() => visible(page, "フォロワー"), "プロフィールが開かない");
  };
  await openOwner();
  await until(async () => (await footprintsTo(owner.pk)).length > 0, "足あとの封筒が届かない", 15_000);
  const wraps = await footprintsTo(owner.pk);
  if (wraps.some((e) => e.pubkey === visitor.pk)) throw new Error("封筒に見た人の公開鍵が出ている");
  if (!wraps.every((e) => e.tags.some((t) => t[0] === "expiration"))) throw new Error("足あとの封筒に expiration がない");
  // 同じ人をすぐ見直しても、続けては残さない
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await openOwner();
  await sleep(4500);
  if ((await footprintsTo(owner.pk)).length !== 1) throw new Error("6 時間たたないうちに、もう一度足あとを残した");
  // 見られた人の画面
  const ownerPage = await open(owner);
  await ownerPage.goto(`${BASE}/user/${owner.pk}`);
  await until(async () => (await ownerPage.getByLabel(/^足あと（新しく 1 人）を見る/).count()) > 0, "自分のプロフィールに新しい足あとの数が出ない", 20_000);
  await ownerPage.getByLabel(/^足あと（新しく 1 人）を見る/).first().click();
  await until(() => visible(ownerPage, "e2e-foot-visitor"), "足あとに、見た人が出ない", 15_000);
  await until(() => visible(ownerPage, "NEW"), "新しい足あとに印が付かない");
  // ブラウザ拡張でログインしている人は（そのたびに確認が出るので）残さない
  const ext = user("e2e-foot-ext");
  const extPage = await open(ext);
  await extPage.goto(`${BASE}/user/${owner.pk}`);
  await sleep(4500);
  if ((await footprintsTo(owner.pk)).length !== 1) throw new Error("ブラウザ拡張のログインで足あとを残した（確認が出てしまう）");
  await ownerPage.close();
  await extPage.close();
  return page;
});

test("投稿画面：予約とライブ配信が小さな iPhone でもすぐ押せ、ライブ配信を知らせて終えられる（NIP-53）", async () => {
  const me = user("e2e-live-me");
  await profile(me);
  const page = await open(me, { width: 375, height: 667 });
  await page.goto(`${BASE}/compose`);
  // 予約・ライブ配信は「そのほか」の一覧にある（2026-11-19。札を横に並べると、はみ出して切れていた）
  await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
  for (const label of ["予約して送る", "ライブ配信"])
    await until(
      async () => (await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) > 0,
      `「そのほか」に「${label}」がない`,
      5000,
    );
  await page.getByRole("button", { name: "ライブ配信", exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel("配信の題").fill("ノードを立てる配信");
  // URL がないときは、わけを出す（押せないままにしない）
  await page.getByText("配信を始める").last().click();
  await until(() => visible(page, "配信の URL（https:// から始まるもの）を入れてください"), "URL がないときのわけが出ない");
  await page.getByLabel("配信の URL").fill("https://example.com/live.m3u8");
  await page.getByText("配信を始める").last().click();
  let live;
  await until(
    async () => {
      live = (await query({ kinds: [30311], authors: [me.pk] }))[0];
      return !!live;
    },
    "ライブ配信のお知らせ（kind 30311）が上がらない",
    15_000,
  );
  const tag = (e, k) => e.tags.find((t) => t[0] === k)?.[1];
  if (tag(live, "status") !== "live" || tag(live, "streaming") !== "https://example.com/live.m3u8" || tag(live, "title") !== "ノードを立てる配信")
    throw new Error(`ライブ配信のお知らせの中身が違う：${JSON.stringify(live.tags)}`);
  const d = tag(live, "d");
  await until(
    async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.includes("ノードを立てる配信") && e.content.includes("nostr:naddr1")),
    "タイムラインへのお知らせ（配信のカードつきの投稿）が上がらない",
    15_000,
  );
  // ライブの一覧に自分の配信が出て、終えられる
  await until(() => visible(page, "ノードを立てる配信"), "ライブの一覧に自分の配信が出ない", 15_000);
  await page.getByLabel("配信を終える").first().click();
  await until(
    async () => (await query({ kinds: [30311], authors: [me.pk], "#d": [d] })).some((e) => tag(e, "status") === "ended" && tag(e, "ends")),
    "配信を終えても status が ended にならない",
    15_000,
  );
  return page;
});

test("ミュートした人のプロフィールでは投稿を隠し、「表示する」で見られる", async () => {
  const me = user("e2e-muter");
  const other = user("e2e-noisy");
  await profile(other);
  await note(other, "うるさい投稿", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, "うるさい投稿"), "投稿が出ない");
  // ミュートは「⋯」の中
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("ミュート", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("ずっと", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ミュート中なので投稿を隠しています"), "ミュートしても投稿が見えたまま");
  await page.getByText("表示する", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "うるさい投稿"), "「表示する」で投稿が出ない");
  return page;
});

test("隠れた通知の一覧が減っても、エラーの画面にならない（ミュートで通知が消える）", async () => {
  const me = user("e2e-hidden-shrink");
  const fans = [user("e2e-hs-a"), user("e2e-hs-b"), user("e2e-hs-c")];
  await Promise.all(fans.map(profile));
  const mine = await note(me, "反応してね", 600);
  await Promise.all(fans.map((u, i) => publish(u, { kind: 1, created_at: now() - 60 * (i + 1), content: `返信 ${i}`, tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] })));
  const page = await open(me);
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(async () => (await visible(page, "返信 0")) && (await visible(page, "返信 2")), "通知が出ない");
  // 通知の一覧は裏に隠れたまま、いちばん下の通知を出した人をミュートする（一覧が 1 つ減る）
  // 画面の中で移る（page.goto だと読み直しになり、通知の一覧が作り直される）
  await page.getByText("e2e-hs-c", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "今週の投稿"), "プロフィールが開かない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("ミュート", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("ずっと", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ミュート中なので投稿を隠しています"), "ミュートできない");
  await sleep(1500);
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("隠れた通知の一覧が減って、エラーの画面になった");
  await page.goBack();
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "返信 0"), "通知に戻ると出ない");
  if (await visible(page, "返信 2")) throw new Error("ミュートした人の通知が残った");
  return page;
});

test("形の崩れたタグ（16 進数でない id・p）のリポスト・返信が届いても、エラーの画面にならない（ホーム・スレッド・通知）", async () => {
  const me = user("e2e-badtag-me");
  const friend = user("e2e-badtag-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "ふつうの投稿（壊れたタグの確認）", 30);
  // 16 進数でない e タグのリポスト・書いた人の欄が壊れたリポスト（nevent にできない）
  await publish(friend, { kind: 6, created_at: now() - 20, content: "", tags: [["e", "zz", "wss://x.example"], ["p", friend.pk]] });
  await publish(friend, { kind: 6, created_at: now() - 15, content: "", tags: [["e", "a".repeat(64), "", "", "notHex"], ["p", friend.pk]] });
  // root の e タグが壊れた返信（スレッドの購読の条件にすると NDK が投げる）・壊れた p タグ（プロフィールのまとめ読み）
  const reply = await publish(friend, {
    kind: 1,
    created_at: now() - 10,
    content: "壊れた root への返信",
    tags: [["e", "zz", "", "root"], ["p", me.pk], ["p", "zz"]],
  });
  const page = await open(me);
  await until(() => visible(page, "ふつうの投稿（壊れたタグの確認）"), "ホームに投稿が出ない", 15_000);
  await sleep(1500);
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("壊れたタグのリポストで、ホームがエラーの画面になった");
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "壊れた root への返信"), "壊れたタグの返信が通知に出ない");
  await goInApp(page, `/thread/${reply.id}`);
  await until(() => visible(page, "壊れた root への返信"), "壊れたタグの返信のスレッドが開かない");
  await sleep(1500);
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("壊れたタグの返信のスレッドで、エラーの画面になった");
  const bad = page.errors.filter((e) => /Invalid filter|hex string expected/.test(e));
  if (bad.length > 0) throw new Error(`壊れたタグで例外が出た：${bad[0].slice(0, 160)}`);
  return page;
});

test("DM の本文のリンクを押せる", async () => {
  const me = user("e2e-dm-me");
  const peer = user("e2e-dm-peer");
  await profile(peer);
  await sendRaw(nip17.wrapEvent(peer.sk, { publicKey: me.pk }, "これ見て https://example.com/page"));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await until(() => visible(page, "これ見て"), "DM が出ない", 15_000);
  if ((await page.getByRole("link", { name: /example\.com/ }).count()) === 0) throw new Error("リンクになっていない");
  return page;
});

test("フィードを切り替えても、テスト用リレーの接続が切れない", async () => {
  const me = user("e2e-relay");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await page.getByText("日本語", { exact: true }).filter({ visible: true }).first().click();
  await sleep(1500);
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).first().click();
  await sleep(2500);
  if (!(await visible(page, "1/1 リレー"))) throw new Error("日本語フィードから戻るとリレーが切れた");
  return page;
});

test("＋ を長押しするとすぐ ❤️、もう一度長押しすると取り消し（確認や絵文字の画面を出さない）", async () => {
  const me = user("e2e-liker");
  const author = user("e2e-liked");
  await profile(author);
  const target = await note(author, "いいねしてね", 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "いいねしてね"), "投稿が出ない");
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).some((e) => e.content === "+"), "長押しでいいねが送られない");
  if (await visible(page, "よく使う")) throw new Error("長押しで絵文字の画面が開いた");
  await page.getByLabel(/でリアクション済み。押すと絵文字・スタンプを足す/).filter({ visible: true }).first().click({ delay: 800 });
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).length > 0, "もう一度長押ししても取り消されない");
  return page;
});

test("手ざわり：いいねは届くのを待たずに押した瞬間に手ごたえ（届くまでは淡く）、ボタンは沈んでばねで戻る、メニューは下へはらって閉じる、タブの並べ替えはカチッ", async () => {
  const me = user("e2e-feel");
  const author = user("e2e-feel-author");
  await profile(author);
  const target = await note(author, "さわってみて", 60);
  const page = await open(me);
  // Web 版には触覚がないので、手ごたえの名前を記録させる（lib/feedback.ts の record。読み込み直すと消えるので、画面の中で移る）
  await page.evaluate(() => (window.__noroshiFeel = []));
  const feels = () => page.evaluate(() => [...window.__noroshiFeel]);
  const reset = () => page.evaluate(() => (window.__noroshiFeel.length = 0));
  await goInApp(page, `/thread/${target.id}`);
  await until(() => visible(page, "さわってみて"), "投稿が出ない");
  await sleep(800);

  // リレーへの接続を黙らせても、＋ の長押しの手ごたえ（付けた）はすぐ返る（前は、リレーが受け取ってから震えていた）
  await blackhole();
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  const right = await feels();
  if (!right.includes("pop")) throw new Error(`押した瞬間に「付けた」の手ごたえがない（${right.join(",")}）`);
  if ((await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0) throw new Error("リレーが黙っているのに、もう届いている（確かめになっていない）");
  // リレーが受け取るまでは、付けたスタンプを淡く出す（押した瞬間に足しただけ）。受け取ったら濃くなる
  const chip = page.getByLabel(/^♥ 1件、自分も反応済み/).filter({ visible: true }).first();
  const faint = () => chip.evaluate((el) => [...el.querySelectorAll("*")].some((e) => { const o = Number(getComputedStyle(e).opacity); return o > 0.3 && o < 0.6; }));
  await chip.waitFor();
  await sleep(800);
  if (!(await faint())) throw new Error("リレーが受け取る前なのに、スタンプが淡くない（届いたように見える）");
  // 届くのはつなぎ直してから（10-25 章）。届いたあとに「付けた」をもう一度返さない
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0, "つなぎ直したあとも、いいねが届かない", 30_000);
  await until(async () => !(await faint()), "リレーが受け取っても、スタンプが淡いまま", 5000);
  if ((await feels()).filter((f) => f === "pop").length !== 1) throw new Error(`届いたあとにも手ごたえを返した（${(await feels()).join(",")}）`);

  // 「その他の操作」のメニュー：少し引いただけでは閉じず、境目を越えて離すと閉じる（越えた瞬間に「コトッ」）
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  const close = page.getByLabel("閉じる", { exact: true }).filter({ visible: true }).last();
  await close.waitFor();
  const drag = async (dy) => {
    const b = await close.boundingBox();
    const [x, y] = [b.x - 120, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + dy, { steps: 10 });
    await page.mouse.up();
  };
  await reset();
  await drag(40);
  await sleep(500);
  if (!(await visible(page, "共有・コピー"))) throw new Error("少し引いただけで、メニューが閉じた");
  if ((await feels()).includes("snap")) throw new Error("境目を越えていないのに「コトッ」と返した");
  await drag(160);
  await until(async () => !(await visible(page, "共有・コピー")), "下へはらっても、メニューが閉じない", 3000);
  if (!(await feels()).includes("snap")) throw new Error("境目を越えたときに手ごたえがない");

  // ボタンは押しているあいだ沈み、離すとばねで元の大きさに戻る（押せる範囲は沈まない）
  await goInApp(page, "/settings?section=look");
  const button = page.getByRole("radio", { name: "テーマ：ライト", exact: true }).filter({ visible: true }).first();
  await button.waitFor();
  const scaleOf = () => button.evaluate((el) => new DOMMatrix(getComputedStyle(el.firstElementChild).transform).a);
  const box = await button.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(200);
  const sunk = await scaleOf();
  // 押したときの大きさは 0.97（components/motion.tsx の MOTION.press）
  if (!(sunk < 0.985)) throw new Error(`押しているのにボタンが沈まない（${sunk}）`);
  const outer = await button.boundingBox();
  if (Math.abs(outer.width - box.width) > 0.5) throw new Error("押せる範囲まで縮んだ");
  await page.mouse.up();
  await sleep(900);
  const back = await scaleOf();
  if (Math.abs(back - 1) > 0.005) throw new Error(`離しても元の大きさに戻らない（${back}）`);
  // すばやく押して離しても、沈んだのが見えてから戻る（MOTION.minPressMs・sinkMs。前は押して離すのが速いと、ほとんど沈まなかった）
  await page.mouse.down();
  await page.mouse.up();
  await sleep(55);
  const tapped = await scaleOf();
  if (!(tapped < 0.99)) throw new Error(`すばやく押すと、沈んだのが見えない（${tapped}）`);
  await sleep(900);
  if (Math.abs((await scaleOf()) - 1) > 0.005) throw new Error("すばやく押したあと、元の大きさに戻らない");

  // スイッチのつまみは、ばねで横にすべる。音の設定の説明に、鳴るときを書いてある。Web 版には触覚の強さを出さない
  await goInApp(page, "/settings?section=effects");
  const sw = page.getByRole("switch", { name: "効果音" });
  await sw.waitFor();
  const thumbX = () => sw.evaluate((el) => new DOMMatrix(getComputedStyle(el.lastElementChild.firstElementChild).transform).e);
  if (Math.abs((await thumbX()) - 20) > 1) throw new Error(`オンなのに、つまみが右にない（${await thumbX()}）`);
  await reset();
  await sw.click();
  await sleep(900);
  if (Math.abs(await thumbX()) > 1) throw new Error(`オフにしても、つまみが左へすべらない（${await thumbX()}）`);
  if (!(await feels()).includes("tick")) throw new Error("スイッチを切り替えても手ごたえがない");
  if (!(await visible(page, "送ったとき・Zap・通知のときだけ鳴ります"))) throw new Error("効果音の説明に、鳴るときが書いていない");
  if (await visible(page, "しっかり")) throw new Error("触覚のない Web 版に、触覚の強さを出している");

  // 下のメニューの並べ替え：となりのタブの上に来るたびにカチッ、置いたらコトッ
  await goInApp(page, "/");
  const tab = (name) => page.getByRole("tab", { name: new RegExp(`^${name}`) }).last();
  // 左に 2 つ以上タブがあるもの（DM は左から 3 つ目）を、左へ 2 つ分動かす
  await tab("DM").waitFor();
  await reset();
  const tb = await tab("DM").boundingBox();
  const [cx, cy] = [tb.x + tb.width / 2, tb.y + tb.height / 2];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await sleep(700);
  // 指の速さで動かす（一度に動かすと、2 つの「カチッ」が同じ瞬間に重なって 1 つにまとまる）
  for (let i = 1; i <= 14; i++) {
    await page.mouse.move(cx - (tb.width * 2 * i) / 14, cy);
    await sleep(30);
  }
  await page.mouse.up();
  await sleep(300);
  const moved = await feels();
  if (moved.filter((f) => f === "tick").length < 2) throw new Error(`となりのタブを越えても、カチッと返さない（${moved.join(",")}）`);
  if (!moved.includes("snap")) throw new Error(`置いたときに、コトッと返さない（${moved.join(",")}）`);

  // 触覚をオフにした人には、何も返さない
  const quiet = await open(user("e2e-feel-off"), { prefs: { haptics: "off" } });
  await quiet.evaluate(() => (window.__noroshiFeel = []));
  await goInApp(quiet, `/thread/${target.id}`);
  await until(() => visible(quiet, "さわってみて"), "投稿が出ない（触覚オフ）");
  await quiet.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  await sleep(300);
  const off = await quiet.evaluate(() => [...window.__noroshiFeel]);
  if (off.length > 0) throw new Error(`触覚をオフにしても手ごたえを返した（${off.join(",")}）`);
  return page;
});

test("手ざわり：リレーに断られたリアクションは、押した瞬間に足した札がふわっと消えて数が戻り、＋ のボタンが小さく首を振る", async () => {
  const me = user("e2e-feel-fail");
  const author = user("e2e-feel-fail-author");
  await profile(author);
  const target = await note(author, "とどかないかも", 60);
  const page = await open(me);
  await watchAnims(page);
  // 消える動き（Vanish）は CSS の transition なので、始まった transition も控える
  await page.evaluate(() => {
    window.__noroshiFeel = [];
    window.__fades = [];
    document.addEventListener("transitionrun", (e) => window.__fades.push({ prop: e.propertyName, text: (e.target.textContent || "").slice(0, 40) }), true);
  });
  await goInApp(page, `/thread/${target.id}`);
  await until(() => visible(page, "とどかないかも"), "投稿が出ない");
  // 札の出入りを動かすのは、投稿が出てしばらくたってから（読み込みで並んだ札は動かさない）
  await sleep(2500);
  await configRelay({ rejectKinds: [7] });
  try {
    await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
    // 押した瞬間に付けた札（楽観的に足したもの）は、断られたら少し縮みながら薄くなって消える（ぱっと消えない）。
    // テスト用リレーはすぐ断るので、札が出ていたのは一瞬。消える動き（transition）が始まったかで確かめる
    await until(
      async () => (await page.evaluate(() => window.__fades)).some((f) => f.prop === "opacity" && f.text.includes("❤️")),
      "断られた札が、ふわっと消えない（ぱっと消えた・札が出なかった）",
      15_000,
    );
    // 消えたあとは札がなく、＋ の数も戻る
    await until(async () => (await page.getByLabel(/^♥ \d+件/).count()) === 0, "リレーに断られても、付けた札が消えない", 5000);
    if ((await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0) throw new Error("断ったはずのリアクションがリレーにある（確かめになっていない）");
    if ((await page.getByLabel(/^リアクション 0件。押すと絵文字/).filter({ visible: true }).count()) === 0) throw new Error("断られたのに、＋ の数が戻らない");
    const shook = (await anims(page)).some((a) => a.frames.includes("translateX(-5px)"));
    if (!shook) throw new Error("断られても、＋ のボタンが首を振らない（元に戻ったことが見えない）");
    const feels = await page.evaluate(() => [...window.__noroshiFeel]);
    if (!feels.includes("error")) throw new Error(`断られたのに「ブブッ」がない（${feels.join(",")}）`);
    // 知らせには「もう一度」が付く
    await until(async () => (await page.getByRole("button", { name: "もう一度", exact: true }).count()) > 0, "断られた知らせに「もう一度」がない", 5000);
  } finally {
    await configRelay(null);
  }
  // 受け取るリレーに戻ったら、同じ操作で付けられ、首は振らない
  await page.evaluate(() => (window.__anims.length = 0));
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0, "受け取るリレーに戻っても、リアクションが届かない", 15_000);
  await sleep(600);
  if ((await anims(page)).some((a) => a.frames.includes("translateX(-5px)"))) throw new Error("届いたのに、＋ のボタンが首を振った");
  if ((await page.getByLabel(/^♥ 1件、自分も反応済み/).filter({ visible: true }).count()) === 0) throw new Error("届いたのに、札が出ていない");
  return page;
});

test("プロフィールの編集：写真を選んでアイコンを変え、誕生日・ボット・Web サイトを入れ、見え方を確かめて保存する（知らない項目は残す）", async () => {
  const me = user("e2e-pedit");
  await publish(me, {
    kind: 0,
    created_at: now() - 3600,
    content: JSON.stringify({ name: "pedit", display_name: "前の名前", custom_field: "残してね" }),
    tags: [["emoji", "kao", "https://example.com/kao.png"]],
  });
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/profile-edit`);
  await until(async () => (await page.getByLabel("表示名", { exact: true }).inputValue().catch(() => "")) === "前の名前", "今のプロフィールが読み込まれない", 15_000);
  const saveTop = page.getByRole("button", { name: "保存", exact: true });
  if ((await saveTop.getAttribute("aria-disabled")) !== "true") throw new Error("変えていないのに、保存が押せる");
  await page.getByLabel("表示名", { exact: true }).fill("のろし太郎");
  await page.getByLabel("自己紹介", { exact: true }).fill("丘の上から #のろし");
  // ユーザー名に空白を入れると注意が出て、「元に戻す」で戻る
  await page.getByLabel("ユーザー名", { exact: true }).fill("pe dit");
  await until(() => visible(page, "空白を入れないことをおすすめします"), "ユーザー名の空白に注意が出ない");
  await page.getByLabel("ユーザー名を元に戻す").click();
  if ((await page.getByLabel("ユーザー名", { exact: true }).inputValue()) !== "pedit") throw new Error("元に戻すで戻らない");
  // Web サイトは https:// を付ける
  await page.getByLabel("Web サイト", { exact: true }).fill("example.com/nr");
  await page.getByLabel("誕生日の月").click();
  await until(async () => (await page.getByLabel("Web サイト", { exact: true }).inputValue()) === "https://example.com/nr", "Web サイトに https:// が付かない");
  await page.getByLabel("誕生日の月").fill("3");
  await page.getByLabel("誕生日の日").fill("14");
  await page.getByRole("switch", { name: "ボットのアカウント" }).click();
  // NIP-05 は形を確かめる
  await page.getByLabel("本人確認のアドレス（NIP-05）", { exact: true }).fill("あいう");
  await until(() => visible(page, "名前@ドメイン の形で入れてください（例：name@example.com）"), "NIP-05 の形の間違いを知らせない");
  await page.getByLabel("本人確認のアドレス（NIP-05）", { exact: true }).fill("");
  // アイコン：押すとメニュー →「写真を選ぶ」
  await page.getByLabel("アイコンを変える").click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByText("写真を選ぶ", { exact: true }).click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await until(async () => {
    await page.getByLabel("画像の URL を開く").click().catch(() => {});
    return (await page.getByLabel("アイコン画像の URL", { exact: true }).inputValue().catch(() => "")).startsWith(`${BASE}/blossom/`);
  }, "選んだ写真がアイコンにならない", 15_000);
  // 見え方
  await page.getByRole("tab", { name: "見え方" }).click();
  await until(() => visible(page, "のろし太郎"), "見え方に新しい名前が出ない");
  for (const t of ["3月14日", "ボット", "example.com/nr"]) if (!(await visible(page, t))) throw new Error(`見え方に「${t}」が出ない`);
  await saveTop.click();
  const latest = async () => (await query({ kinds: [0], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
  await until(async () => JSON.parse((await latest()).content).display_name === "のろし太郎", "保存しても kind 0 が変わらない", 15_000);
  const ev = await latest();
  const c = JSON.parse(ev.content);
  if (c.custom_field !== "残してね") throw new Error("知らない項目が消えた");
  if (!ev.tags.some((t) => t[0] === "emoji" && t[1] === "kao")) throw new Error("kind 0 のタグが消えた");
  if (c.website !== "https://example.com/nr" || c.about !== "丘の上から #のろし" || c.name !== "pedit") throw new Error(`中身が違う：${ev.content}`);
  if (c.bot !== true || c.birthday?.month !== 3 || c.birthday?.day !== 14 || "year" in c.birthday) throw new Error(`誕生日・ボットが違う：${ev.content}`);
  if (!String(c.picture).startsWith(`${BASE}/blossom/`)) throw new Error("アイコンの URL が入っていない");
  // プロフィールに誕生日とボットが出る
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "3月14日"), "プロフィールに誕生日が出ない", 15_000);
  if (!(await visible(page, "ボット"))) throw new Error("プロフィールにボットの印が出ない");
  return page;
});

test("バッジ：もらったバッジは飾る前からプロフィールに出て、編集で飾ると並びが決まり、自分のバッジを作ってフォローの人に贈る", async () => {
  const me = user("e2e-badge-me");
  const issuer = user("e2e-badge-issuer");
  const friend = user("e2e-badge-friend");
  for (const u of [issuer, friend]) await profile(u);
  await profile(me);
  await contacts(me, [friend]);
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "e2e-meetup"], ["name", "のろし会 参加"], ["description", "来てくれてありがとう"]] });
  const award = await publish(issuer, { kind: 8, content: "", tags: [["a", `30009:${issuer.pk}:e2e-meetup`], ["p", me.pk]] });
  const page = await open(me);
  // 飾る前でも、もらったバッジはプロフィールに出る（もらった順）
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(async () => (await page.getByLabel("バッジ：のろし会 参加").count()) > 0, "飾る前に、もらったバッジがプロフィールに出ない", 15_000);
  if (!(await visible(page, "1 個（もらった順）"))) throw new Error("飾っていないバッジに「もらった順」と出ない");
  await page.goto(`${BASE}/profile-edit`);
  await until(async () => (await page.getByLabel(/^バッジ：のろし会 参加（新しい）/).count()) > 0, "もらったバッジが NEW つきで出ない", 15_000);
  await page.getByLabel("のろし会 参加 を飾る").click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await until(
    async () =>
      (await query({ kinds: [30008], authors: [me.pk] })).some(
        (e) => e.tags.some((t) => t[0] === "a" && t[1] === `30009:${issuer.pk}:e2e-meetup`) && e.tags.some((t) => t[0] === "e" && t[1] === award.id),
      ),
    "飾ったバッジ（kind 30008）が保存されない",
    15_000,
  );
  if ((await query({ kinds: [0], authors: [me.pk] })).length > 1) throw new Error("バッジだけ変えたのに、プロフィール（kind 0）まで上げ直した");
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(async () => (await page.getByLabel("バッジ：のろし会 参加").count()) > 0, "プロフィールにバッジが出ない", 15_000);
  // 自分のバッジを作って贈る（まとめの画面の「作った」）
  await page.goto(`${BASE}/badges`);
  await page.getByRole("tab", { name: "作った" }).click();
  await page.getByText("バッジを作る", { exact: true }).click();
  await page.getByLabel("バッジの名前").fill("e2e 手作り");
  await page.getByText("作る", { exact: true }).click();
  await until(async () => (await query({ kinds: [30009], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "name" && t[1] === "e2e 手作り")), "バッジ（kind 30009）が作られない", 15_000);
  await until(async () => (await page.getByLabel("「e2e 手作り」を贈る").count()) > 0, "作ったバッジが一覧に出ない", 15_000);
  await page.getByLabel("「e2e 手作り」を贈る").click();
  await page.getByText("フォローの人から選ぶ").click();
  await page.getByLabel("贈る人を名前でさがす").fill(friend.name);
  await page.getByRole("checkbox", { name: friend.name, exact: true }).click();
  await page.getByText("1 人に贈る").click();
  await until(async () => (await query({ kinds: [8], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === friend.pk)), "バッジを贈れない（kind 8）", 15_000);
  await until(() => visible(page, "1 人に贈りました"), "贈った人数が出ない", 15_000);
  return page;
});

test("スタンプはひとつの投稿にいくつも付けられ、付けたものだけを取り消せる", async () => {
  const me = user("e2e-multi-react");
  const author = user("e2e-multi-reacted");
  await profile(author);
  const target = await note(author, "いくつでもどうぞ", 60);
  // 文字スタンプは、はじめて使うときに画像を自分の画像サーバーへ置く（テストの Blossom のまね）
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "いくつでもどうぞ"), "投稿が出ない");
  const mine = async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).map((e) => e.content);
  const plus = () => page.getByLabel(/^リアクション \d+件/).filter({ visible: true }).first();
  // ❤️ → 🔥 → 文字スタンプ「えらい」を順に付ける（付け替えにならない）
  await plus().click();
  await page.getByLabel("❤️ いいね").first().click();
  await until(async () => (await mine()).includes("+"), "❤️ が送られない");
  await plus().click();
  await page.getByLabel("🔥", { exact: true }).first().click();
  await until(async () => (await mine()).includes("🔥"), "2 つ目（🔥）が送られない");
  await plus().click();
  await page.getByLabel("文字スタンプ えらい", { exact: true }).first().click();
  await until(async () => (await mine()).includes(":noroshi_moji_erai:"), "3 つ目（文字スタンプ）が送られない", 15_000);
  if ((await query({ kinds: [5], authors: [me.pk] })).length > 0) throw new Error("スタンプを足したのに、前のリアクションを取り消した");
  for (const label of [/^♥ 1件、自分も反応済み/, /^🔥 1件、自分も反応済み/, /^:noroshi_moji_erai: 1件、自分も反応済み/])
    await until(async () => (await page.getByLabel(label).count()) > 0, `付けたスタンプ（${label}）が投稿の下に並ばない`);
  // 🔥 だけを取り消す
  const fire = (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).find((e) => e.content === "🔥");
  await page.getByLabel(/^🔥 1件、自分も反応済み/).first().click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((d) => d.tags.some((t) => t[0] === "e" && t[1] === fire.id)), "🔥 だけを取り消せない");
  const del = (await query({ kinds: [5], authors: [me.pk] }))[0];
  if (del.tags.filter((t) => t[0] === "e").length !== 1) throw new Error("🔥 のほかのリアクションまで取り消した");
  if ((await page.getByLabel(/^♥ 1件、自分も反応済み/).count()) === 0) throw new Error("🔥 を取り消したら ❤️ まで消えた");
  // 残りを全部取り消す
  await plus().click();
  await page.getByText("付けたリアクションを全部取り消す（2）").click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((d) => d.tags.filter((t) => t[0] === "e").length === 2), "全部取り消すで、残りの 2 つが取り消されない");
  return page;
});

test("新しく作ったアカウントで、そのまま投稿・いいね・フォロー・DM ができる（小さな画面）", async () => {
  const friend = user("e2e-friend");
  await profile(friend);
  const hello = await note(friend, "はじめまして、の相手", 60);
  const page = await openFresh({ width: 375, height: 667 });
  const pk = await createAccount(page, "e2e-はじめて", "first password");
  await until(() => visible(page, "フォロー"), "作ったあとホームが出ない", 15_000);
  await until(() => visible(page, "アカウントを作りました"), "作ったことを知らせない");
  // 投稿
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("はじめての投稿");
  // 開き直したので、鍵のパスワードを聞かれたら答える
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  const unlock = async () => {
    if (await visible(page, "鍵のロックを解除")) {
      await page.getByLabel("パスワード", { exact: true }).fill("first password");
      await page.getByRole("button", { name: "解除" }).click();
    }
  };
  await sleep(500);
  await unlock();
  await until(async () => (await query({ kinds: [1], authors: [pk] })).some((e) => e.content === "はじめての投稿"), "新しいアカウントで投稿できない", 15_000);
  // いいね・フォロー（相手のプロフィールから）
  await page.goto(`${BASE}/user/${friend.pk}`);
  await unlock();
  await until(() => visible(page, "はじめまして、の相手"), "相手の投稿が出ない");
  // 新しく作ったアカウントは、はじめの見た目（シンプル）：ハートを押すと ❤️（2026-11-19。長押しは絵文字を選ぶ）
  // プロフィールの名刺（バッジ・のろしの記録）が読み込み終わって、投稿の位置が落ち着いてから押す
  const likeButton = page.getByLabel(/^いいね \d+件。押すと/).filter({ visible: true }).first();
  await likeButton.scrollIntoViewIfNeeded();
  await sleep(1500);
  await likeButton.scrollIntoViewIfNeeded();
  await likeButton.click();
  await sleep(300);
  await unlock();
  await until(async () => (await query({ kinds: [7], authors: [pk], "#e": [hello.id] })).length > 0, "新しいアカウントでいいねできない");
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await sleep(300);
  await unlock();
  await until(async () => (await query({ kinds: [3], authors: [pk] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === friend.pk)), "新しいアカウントでフォローできない");
  // DM
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await unlock();
  await page.getByLabel("メッセージ", { exact: true }).fill("よろしくお願いします");
  await page.getByLabel("送信", { exact: true }).click();
  await sleep(300);
  await unlock();
  await until(async () => (await query({ kinds: [1059], "#p": [friend.pk] })).length > 0, "新しいアカウントで DM を送れない", 15_000);
  return page;
});

test("フォロー一覧（kind 3）がまだないアカウントでも、確かめてからフォローできる", async () => {
  const me = user("e2e-nofollows");
  const other = user("e2e-first-follow");
  await profile(other);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, "e2e-first-follow"), "プロフィールが出ない");
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [3], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === other.pk)), "フォローできない");
  if (!page.dialogs.some((d) => d.includes("フォロー一覧を新しく作りますか"))) throw new Error("空から作る前に確かめていない");
  return page;
});

test("反応がたくさんある投稿が並んでも、ホームが固まらない", async () => {
  const me = user("e2e-busy");
  const author = user("e2e-popular");
  await profile(author);
  await contacts(me, [author]);
  // 20 件の投稿に、それぞれ 80 件のいいね（ちがう人から）
  const fans = Array.from({ length: 80 }, () => generateSecretKey());
  for (let i = 0; i < 20; i++) {
    const n = await note(author, `人気の投稿 ${i}`, 600 + i * 30);
    await Promise.all(fans.map((sk) => sendRaw(finalizeEvent({ kind: 7, created_at: now() - 60, tags: [["e", n.id], ["p", author.pk]], content: "+" }, sk))));
  }
  const page = await open(me);
  // 描画のすき間（固まっていた時間）を数える
  await page.evaluate(() => {
    window.__gaps = [];
    let last = performance.now();
    const loop = (t) => {
      if (t - last > 100) window.__gaps.push(t - last);
      last = t;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await until(() => visible(page, "人気の投稿 0"), "投稿が出ない", 15_000);
  await sleep(4000);
  const gaps = await page.evaluate(() => window.__gaps);
  const total = gaps.reduce((a, b) => a + b, 0);
  if (total > 900 || Math.max(0, ...gaps) > 500) throw new Error(`画面が固まった（合計 ${Math.round(total)}ms、最長 ${Math.round(Math.max(0, ...gaps))}ms）`);
  return page;
});

// リレーを止めるので、いちばん最後に置く（止めるとリレーの中身は空になる）
test("リレーが止まって戻ったら、「つなぎ直す」ですぐにつながる", async () => {
  const me = user("e2e-reconnect");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await restartRelay();
  await reconnected(page);
  return page;
});

// ─── 実行 ─────────────────────────────────────────────────

test("ここまで読んだ：開き直すと、前に読んだところに印が付く", async () => {
  const me = user("e2e-mark");
  const a = user("e2e-mark-a");
  await profile(a);
  for (let i = 1; i <= 3; i++) await note(a, `前に読んだ投稿 ${i}`, 600 + i * 10);
  await contacts(me, [a]);
  const page = await open(me);
  await until(() => visible(page, "前に読んだ投稿 1"), "ホームに投稿が出ない", 15_000);
  await sleep(1200);
  // 閉じているあいだに新しい投稿が 2 つ
  await note(a, "あとから来た投稿 1", 30);
  await note(a, "あとから来た投稿 2", 20);
  await page.reload();
  await until(() => visible(page, "あとから来た投稿 2"), "開き直しても新しい投稿が出ない", 15_000);
  await until(() => visible(page, "ここまで読んだ · この上に 2 件"), "「ここまで読んだ」の印が出ない");
  return page;
});

test("焚き火：フォローの 2 人が同じハッシュタグで話すと、ホームに火が付く", async () => {
  const me = user("e2e-fire");
  const a = user("e2e-fire-a");
  const b = user("e2e-fire-b");
  await Promise.all([profile(a), profile(b)]);
  await publish(a, { kind: 1, created_at: now() - 300, content: "今日は #e2efire の日", tags: [["t", "e2efire"]] });
  await publish(b, { kind: 1, created_at: now() - 200, content: "わたしも #e2efire", tags: [["t", "e2efire"]] });
  await contacts(me, [a, b]);
  const page = await open(me);
  await until(() => visible(page, "#e2efire"), "焚き火が出ない", 15_000);
  // 焚き火は、タグの付いた投稿の署名を確かめてから数える（verifyShown.ts。一覧の行より少しあとに付く）
  await until(() => visible(page, "2 人"), "焚き火の人数が出ない", 10_000);
  await page.getByLabel("#e2efire、2人").click();
  await until(() => visible(page, "わたしも #e2efire"), "焚き火を押しても話題の投稿が開かない");
  return page;
});

test("空の合図：上げるとリレーに届き、フォローの人の合図は空に灯る", async () => {
  const me = user("e2e-status");
  const friend = user("e2e-status-f");
  await profile(friend);
  await publish(friend, { kind: 30315, content: "💻 作業中", tags: [["d", "general"], ["expiration", String(now() + 3600)]] });
  await contacts(me, [friend]);
  const page = await open(me);
  await until(() => visible(page, "💻 作業中"), "フォローの人の合図が空に出ない", 15_000);
  await page.getByLabel("空に合図を上げる").click();
  await page.getByLabel("☕ 休憩中（30 分）").click();
  await until(async () => (await query({ kinds: [30315], authors: [me.pk] })).some((e) => e.content === "☕ 休憩中"), "合図がリレーに届かない");
  const [ev] = await query({ kinds: [30315], authors: [me.pk] });
  if (!ev.tags.some((t) => t[0] === "expiration")) throw new Error("合図に消える時刻（expiration）が付いていない");
  await until(() => visible(page, "☕ 休憩中"), "自分の合図が空に出ない");
  return page;
});

test("今日のハイライト：反応の多い投稿から並ぶ", async () => {
  const me = user("e2e-hl");
  const a = user("e2e-hl-a");
  const fans = [user("e2e-hl-1"), user("e2e-hl-2"), user("e2e-hl-3")];
  await profile(a);
  const quiet = await note(a, "ハイライト：少し反応", 3000);
  const loud = await note(a, "ハイライト：大人気", 2000);
  await note(a, "ハイライト：反応なし", 1000);
  for (const f of fans) await publish(f, { kind: 7, content: "+", tags: [["e", loud.id], ["p", a.pk]] });
  await publish(fans[0], { kind: 7, content: "+", tags: [["e", quiet.id], ["p", a.pk]] });
  await contacts(me, [a]);
  const page = await open(me);
  // ホームの上のボタンではなく、フィードのタブ「ハイライト」（初めから出ている）
  await until(() => visible(page, "ハイライト：反応なし"), "フォローのタイムラインが出ない", 15_000);
  if ((await page.getByLabel("今日のハイライト").count()) > 0) throw new Error("ホームの上に、タブと重なる「今日のハイライト」のボタンが残っている");
  await page.getByRole("tab", { name: "ハイライト", exact: true }).click();
  // タブを押してから一覧が替わるのは次のフレーム（#111）。替わる前のフォローの一覧にも同じ投稿があるので、
  // 反応のない投稿（ハイライトには出ない）が消えて、反応のある 2 つが出るまで待つ
  await until(async () => (await visible(page, "ハイライト：少し反応")) && (await visible(page, "ハイライト：大人気")) && !(await visible(page, "ハイライト：反応なし")), "ハイライトが出ない", 15_000);
  const order = await page.evaluate(() => {
    const t = document.body.innerText;
    return [t.indexOf("ハイライト：大人気"), t.indexOf("ハイライト：少し反応"), t.indexOf("ハイライト：反応なし")];
  });
  if (!(order[0] >= 0 && order[0] < order[1])) throw new Error(`反応の多い順に並んでいない（${order}）`);
  if (order[2] >= 0) throw new Error("反応のない投稿までハイライトに出ている");
  return page;
});

test("キーワード通知：決めた言葉を含む投稿が、知らない人のものでも通知に出る", async () => {
  const me = user("e2e-kw");
  const stranger = user("e2e-kw-s");
  await profile(stranger);
  const page = await open(me, { prefs: { alertWords: ["のろしテスト語"] } });
  await sleep(1500);
  await note(stranger, "今日は のろしテスト語 について話します");
  await note(stranger, "関係のない投稿");
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "今日は のろしテスト語 について話します"), "言葉を含む投稿が通知に出ない");
  await page.getByText("言葉", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "が「のろしテスト語」について"), "「言葉」の絞り込みに出ない");
  if (await visible(page, "関係のない投稿")) throw new Error("言葉を含まない投稿まで通知に出た");
  return page;
});

test("連投：長い文を分けて、返信でつなげて上げる", async () => {
  const me = user("e2e-thread");
  const page = await open(me);
  const long = Array.from({ length: 4 }, (_, i) => `第${i + 1}段落。` + "のろしは丘から丘へ運ばれていく。".repeat(10)).join("\n\n");
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill(long);
  await page.getByRole("switch", { name: /連投にする/ }).click();
  const button = page.getByText(/^\d つ連投する$/).filter({ visible: true }).first();
  const label = await button.textContent();
  const n = Number(label.match(/\d/)[0]);
  if (n < 2) throw new Error(`分ける数がおかしい：${label}`);
  await button.click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).length === n, `${n} つの投稿がリレーに届かない`, 20_000);
  const events = (await query({ kinds: [1], authors: [me.pk] })).sort((a, b) => a.created_at - b.created_at || 0);
  const first = events.find((e) => e.content.includes(`(1/${n})`));
  if (!first || first.tags.some((t) => t[0] === "e")) throw new Error("1 つ目が返信になっている");
  for (let i = 2; i <= n; i++) {
    const ev = events.find((e) => e.content.includes(`(${i}/${n})`));
    const prev = events.find((e) => e.content.includes(`(${i - 1}/${n})`));
    if (!ev?.tags.some((t) => t[0] === "e" && t[1] === prev?.id)) throw new Error(`${i} つ目が ${i - 1} つ目への返信になっていない`);
  }
  if (events.some((e) => [...e.content].length > 320)) throw new Error("長すぎる投稿がある");
  return page;
});

test("星座：よく反応しあう人が、星として出る", async () => {
  const me = user("e2e-star");
  const close = user("e2e-star-close");
  const far = user("e2e-star-far");
  await Promise.all([profile(close), profile(far)]);
  const c = await note(close, "仲よし", 500);
  const f = await note(far, "たまに", 500);
  for (let i = 0; i < 3; i++) await publish(me, { kind: 7, content: "+", created_at: now() - 100 - i, tags: [["e", c.id], ["p", close.pk]] });
  await publish(me, { kind: 7, content: "+", tags: [["e", f.id], ["p", far.pk]] });
  await publish(close, { kind: 7, content: "+", tags: [["e", (await note(me, "わたしの投稿", 400)).id], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/constellation`);
  await until(() => visible(page, "あなたから 3 · あなたへ 1"), "よく反応しあう人が星座に出ない", 15_000);
  // 名前は読み込めたものから出るので、両方の名前が出てから並びを見る
  await until(async () => {
    const t = await page.evaluate(() => document.body.innerText);
    return t.includes("e2e-star-far") && t.indexOf("e2e-star-close") < t.indexOf("e2e-star-far");
  }, "反応の多い人が先に並んでいない");
  return page;
});

test("のろしの記録：プロフィールに、曜日ごと・時間帯ごと・曜日 × 時間帯の投稿の数が出る（日記のタブはない）", async () => {
  const me = user("e2e-diary");
  await profile(me);
  /** いちばん近い過去の「その曜日（月曜が 0）の h 時 m 分」（端末の時刻）が何秒前か */
  const agoAt = (weekday, h, m) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    while ((d.getDay() + 6) % 7 !== weekday || d.getTime() > Date.now() - 60_000) d.setDate(d.getDate() - 1);
    return Math.floor((Date.now() - d.getTime()) / 1000);
  };
  await note(me, "水曜の夜 1", agoAt(2, 21, 10));
  await note(me, "水曜の夜 2", agoAt(2, 21, 40));
  await note(me, "月曜の朝", agoAt(0, 7, 15));
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "のろしの記録"), "のろしの記録が出ない", 15_000);
  await until(() => visible(page, "20 週で 3 投稿"), "投稿した数が出ない");
  await page.getByRole("button", { name: "のろしの記録を開く", exact: true }).click();
  await until(() => visible(page, "水曜日"), "よく投稿する曜日が出ない");
  await until(() => visible(page, "21 時台"), "よく投稿する時間が出ない");
  await until(() => visible(page, "2 / 140 日"), "投稿した日の数が出ない");
  for (const l of ["水曜日：2 投稿", "月曜日：1 投稿", "日曜日：0 投稿", "21 時台：2 投稿", "7 時台：1 投稿", "水曜の夜おそく：2 投稿", "月曜の朝：1 投稿"])
    if ((await page.getByLabel(l, { exact: true }).count()) === 0) throw new Error(`「${l}」がない`);
  await page.getByText("曜日 × 時間帯", { exact: true }).first().scrollIntoViewIfNeeded();
  await shotIf(page, "noroshi-record");
  if ((await page.getByRole("tab", { name: "日記" }).count()) > 0) throw new Error("のろしの記録と重なる「日記」のタブが残っている");
  return page;
});

test("DM：相手の DM 用リレーが認証（NIP-42）を求めても送れる", async () => {
  const me = user("e2e-dmauth-me");
  const peer = user("e2e-dmauth-peer");
  await profile(peer);
  await dmRelays(peer, [AUTH_RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill("認証の要るリレーへ");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    () =>
      withAuth(peer, async (r) =>
        (await r.query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "認証の要るリレーへ"),
      ),
    "相手の DM 用リレー（認証が要る）に DM が届かない",
    20_000,
  );
  await until(() => visible(page, "送信済み"), "送れたのに「送信済み」にならない");
  return page;
});

test("DM：先にほかの用途でつないで認証を断ったリレーでも、相手の DM 用リレーなら認証し直して送れる", async () => {
  // 公開リレーでは、相手の DM 用リレーに、フィード・アウトボックスなどで先につないでいることがよくある。
  // そのときに届いた認証の求めは（DM 用だとまだわからないので）断る。NDK は断ったリレーを「認証中」のまま止め、
  // 二度と認証しないので、そこへ送った DM は「auth-required」で受け取られず、20 秒待って「届きませんでした」になっていた
  const me = user("e2e-dmdeclined-me");
  const peer = user("e2e-dmdeclined-peer");
  await profile(peer);
  await dmRelays(peer, [AUTH_RELAY]);
  const page = await open(me, { prefs: { globalRelay: AUTH_RELAY, homeFeeds: ["relay"] } });
  // 「リレー」フィードで、相手の DM 用リレーを先につなぐ（ここで認証の求めを断る）
  await page.getByText("リレー", { exact: true }).filter({ visible: true }).first().click();
  await sleep(2500);
  // ホームを開いたまま（リレーをつないだまま）、DM の画面へ
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await page.getByLabel("新しいメッセージ").filter({ visible: true }).first().click();
  await page.getByLabel("送り先（名前・npub・NIP-05）").fill(nip19.npubEncode(peer.pk));
  await page.keyboard.press("Enter");
  await page.getByLabel("メッセージ", { exact: true }).fill("断ったあとの認証");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    () =>
      withAuth(peer, async (r) =>
        (await r.query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "断ったあとの認証"),
      ),
    "先に認証を断ったリレーへ DM が届かない",
    15_000,
  );
  await until(() => visible(page, "送信済み"), "送れたのに「送信済み」にならない");
  return page;
});

test("DM：会話を開いておけば、遠くて認証の要る相手の DM 用リレーにも、押してすぐ届く", async () => {
  // 押してからつなぎ・認証していると、遠いリレーでは「送信中」が長く続いた（往復のたびに待つ）。
  // 会話を開いたときにつなぎ、鍵がアプリの中にあれば認証も済ませておく
  const me = user("e2e-dmquick-me");
  const peer = user("e2e-dmquick-peer");
  await profile(me);
  await profile(peer);
  await dmRelays(peer, [SLOW_AUTH_RELAY]);
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("秘密鍵を入れる").first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(me.sk));
  await page.getByText("保存せずにログイン").first().click();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  // ページを開き直すと鍵が消えるので、画面の中で会話を開く
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await page.getByLabel("新しいメッセージ").filter({ visible: true }).first().click();
  await page.getByLabel("送り先（名前・npub・NIP-05）").fill(nip19.npubEncode(peer.pk));
  await page.keyboard.press("Enter");
  // 会話を読んでいるあいだ
  await sleep(3000);
  await page.getByLabel("メッセージ", { exact: true }).fill("すぐ届く DM");
  const t0 = Date.now();
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "送信済み"), "「送信済み」にならない", 8000);
  const took = Date.now() - t0;
  if (process.env.E2E_TRACE) log(`      押してから送信済みまで：${took}ms`);
  // 返事に 0.4 秒かかるリレーなので、1 往復（受け取り）だけなら 1 秒かからない。つなぐ・認証するのを待つと 1.2 秒以上
  if (took > 1000) throw new Error(`押してから「送信済み」まで ${took}ms かかった`);
  return page;
});

test("DM：自分の DM 用リレーが認証を求めても、届いた DM を読める", async () => {
  const me = user("e2e-dminbox-me");
  const friend = user("e2e-dminbox-friend");
  await profile(friend);
  await dmRelays(me, [AUTH_RELAY]);
  await withAuth(friend, (r) => r.send(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "認証の要るリレーから届いた DM")));
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "認証の要るリレーから届いた DM"), "自分の DM 用リレー（認証が要る）の DM が読めない", 20_000);
  return page;
});

test("DM：認証を断る DM 用リレーがあっても、購読を作り直し続けない（固まらない）", async () => {
  // 会員だけのリレー（nostr.wine など）は認証を断り、REQ のたびに AUTH を送り直す。NDK は AUTH が来るたびに
  // 「認証できた」を知らせるので、それで購読を作り直すと、REQ → AUTH → 作り直し…が止まらず、10 秒で 1 万回を超えていた
  const me = user("e2e-dmmembers-me");
  await dmRelays(me, [RELAY, MEMBERS_RELAY]);
  const before = await refusedReqsAt(MEMBERS_RELAY);
  const page = await open(me);
  // 開いてすぐは、DM・ほかの読み込みの REQ がいくつか断られる。そのあとは増えない
  await sleep(4000);
  const early = (await refusedReqsAt(MEMBERS_RELAY)) - before;
  if (early > 30) throw new Error(`認証を断るリレーに、開いてから 4 秒で認証の要る REQ を ${early} 回送った`);
  await sleep(5000);
  const later = (await refusedReqsAt(MEMBERS_RELAY)) - before - early;
  if (later > 2) throw new Error(`認証を断るリレーに、そのあとの 8 秒でも認証の要る REQ を ${later} 回送った（作り直し続けている）`);
  const alive = await Promise.race([page.evaluate(() => true), sleep(3000).then(() => false)]);
  if (!alive) throw new Error("画面が固まっている");
  return page;
});

test("DM：返事をしないリレーが混ざっていても、相手の DM 用リレーを調べて送れる", async () => {
  const me = user("e2e-dmsilent-me");
  const peer = user("e2e-dmsilent-peer");
  const listed = user("e2e-dmsilent-listed");
  await profile(peer);
  await profile(listed);
  await dmRelays(listed, [RELAY]);
  // peer は DM 用リレーの一覧を出していない（ほかのリレーが「ない」と答えきるまで待つと、返事をしないリレーのせいで時間切れになる）
  // 自分の DM 用リレーに、返事をしないリレーを入れる（つないだままになり、問い合わせがそこにも行く）
  await dmRelays(me, [RELAY, SILENT_RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await sleep(1500);
  await page.getByLabel("メッセージ", { exact: true }).fill("返事の遅いリレーがあっても");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "返事の遅いリレーがあっても"),
    "返事をしないリレーが混ざると、相手に届かない",
    25_000,
  );
  if (await visible(page, /調べられませんでした/)) throw new Error("相手の DM 用リレーを「調べられなかった」ことにしている");
  await until(() => visible(page, "送信済み"), "届いたのに「送信済み」にならない");
  await until(() => visible(page, /公開していません/), "一覧のない相手なのに、注意が出ない");
  // 一覧を出している人には、その一覧のリレーへ送れる
  await page.goto(`${BASE}/dm/${listed.pk}`);
  await sleep(1500);
  await page.getByLabel("メッセージ", { exact: true }).fill("一覧のある相手へ");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await query({ kinds: [1059], "#p": [listed.pk] })).some((w) => nip17.unwrapEvent(w, listed.sk).content === "一覧のある相手へ"),
    "一覧のある相手に届かない",
    25_000,
  );
  return page;
});

test("一時的につないで外したリレーがまたつながっても、購読を全部作り直さない（使うほど重くならない）", async () => {
  // 公開リレーでは、NDK がほかの人のリレーを一時的につないで 30 秒で外し、また必要になるとつなぐ。
  // それを「つなぎ直し」と取りちがえると、タイムライン・通知・DM の購読を何度も作り直して重くなる。
  // ここでは、DM の送り先（自分のふだんのリレーにない相手の DM 用リレー）で同じことを起こす
  const me = user("e2e-storm-me");
  const peer = user("e2e-storm-peer");
  await profile(peer);
  await dmRelays(peer, [AUTH_RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  const sendOne = async (text) => {
    await page.getByLabel("メッセージ", { exact: true }).fill(text);
    await page.getByLabel("送信", { exact: true }).click();
    await until(
      () => withAuth(peer, async (r) => (await r.query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === text)),
      "DM が届かない",
      20_000,
    );
  };
  await sendOne("1 通目");
  // 送り終わると、送り先のリレーは外される
  await sleep(3000);
  const before = Date.now();
  await sendOne("2 通目（外したリレーにまたつなぐ）");
  await sleep(6000);
  const extra = await resubscribedSince(before, me.pk);
  if (process.env.E2E_TRACE) log(`      作り直しで増えた REQ：${extra}`);
  // 直す前は、通知と DM の購読を作り直して 3 つ増えていた（ホームを開いていればもっと）。直したあとは 0
  if (extra > 1) throw new Error(`送り先のリレーにまたつないだだけで、ふだんのリレーに ${extra} 個の購読を作り直した`);
  return page;
});

test("DM：前に届いた DM と、閉じていたあいだに届いた DM が、開き直しても出る", async () => {
  const me = user("e2e-dmkeep-me");
  const friend = user("e2e-dmkeep-friend");
  const other = user("e2e-dmkeep-other");
  await profile(friend);
  await profile(other);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "前からある DM"));
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-dmkeep-friend"), "前からある DM が一覧に出ない", 15_000);
  // 閉じているあいだに、別の人から届く
  await sendRaw(nip17.wrapEvent(other.sk, { publicKey: me.pk }, "閉じていたあいだの DM"));
  await page.reload();
  await until(() => visible(page, "e2e-dmkeep-friend"), "開き直すと、前からある DM が消える", 15_000);
  await until(() => visible(page, "e2e-dmkeep-other"), "開き直したあと、閉じていたあいだの DM が出ない", 15_000);
  await page.getByText("e2e-dmkeep-other").filter({ visible: true }).first().click();
  await until(() => visible(page, "閉じていたあいだの DM"), "会話を開いても本文が出ない", 10_000);
  return page;
});

test("DM：自分の DM 用リレーを変えたあとも、前のリレーに届いた DM を読める", async () => {
  const me = user("e2e-dmmove-me");
  const friend = user("e2e-dmmove-friend");
  const late = user("e2e-dmmove-late");
  await profile(friend);
  await profile(late);
  await dmRelays(me, [AUTH_RELAY]);
  await withAuth(friend, (r) => r.send(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "前のリレーの DM")));
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-dmmove-friend"), "DM 用リレーの DM が読めない", 20_000);
  // DM 用リレーを変える。前のリレーには、変えたことを知らない人からまだ届く
  await sleep(1100);
  await dmRelays(me, [RELAY]);
  await withAuth(late, (r) => r.send(nip17.wrapEvent(late.sk, { publicKey: me.pk }, "変えたあとに前のリレーへ届いた DM")));
  await page.reload();
  await until(() => visible(page, "e2e-dmmove-late"), "DM 用リレーを変えたあと、前のリレーに届いた DM を読まない", 20_000);
  return page;
});

test("DM：開いたあとに DM 用リレーの一覧が届いても、調べ直してそのリレーの DM を読む（作ったばかりのアカウントで DM が届かなかった）", async () => {
  const me = user("e2e-dmlate-me");
  const friend = user("e2e-dmlate-friend");
  await profile(friend);
  // 開いたときには、まだ DM 用リレーの一覧がない（作った直後で、リレーに届いていないのと同じ形）
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await sleep(1500);
  // あとから一覧が届き、DM はその一覧のリレー（認証の要るリレー）にだけ置かれる
  await dmRelays(me, [AUTH_RELAY]);
  await withAuth(friend, (r) => r.send(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "あとから届いた一覧のリレーの DM")));
  await until(() => visible(page, "e2e-dmlate-friend"), "一覧があとから届くと、DM 用リレーを読まない（調べ直さない）", 25_000);
  return page;
});

test("新しく作ったアカウントは、出した DM 用リレーをすぐ覚えて読み、控えもそこへ送る", async () => {
  const page = await openFresh();
  const pk = await createAccount(page, "e2e-dmnew", "pass-1234-word");
  await until(() => visible(page, "フォロー"), "作ったあと、ホームが出ない", 20_000);
  const remembered = await page.evaluate((p) => JSON.parse(localStorage.getItem(`noroshi.dm.inboxRelays.${p}`) ?? "[]"), pk);
  if (remembered.length === 0) throw new Error("出した DM 用リレーを覚えていない（リレーに届くまで DM を読まない）");
  return page;
});

test("DM：「読んだ」と記録だけ残った DM を、「最初から読み直す」で取り戻せる", async () => {
  const me = user("e2e-dmreread-me");
  const friend = user("e2e-dmreread-friend");
  await profile(friend);
  const wrap = nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "記録だけ残っていた DM");
  await sendRaw(wrap);
  // 以前の版の不具合のあと：封筒は「読んだ」と記録されているのに、本文は保存されていない
  const page = await open(me);
  await page.evaluate(([owner, id]) => localStorage.setItem(`noroshi.dm.${owner}`, JSON.stringify({ messages: [], processed: [id] })), [me.pk, wrap.id]);
  await page.reload();
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "前の DM が見つからないとき：最初から読み直す"), "「最初から読み直す」が出ない", 15_000);
  if (await visible(page, "e2e-dmreread-friend")) throw new Error("記録だけ残った DM が、読み直す前から出ている（再現できていない）");
  await page.getByText("前の DM が見つからないとき：最初から読み直す").filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-dmreread-friend"), "最初から読み直しても、DM が出ない", 15_000);
  if (!page.dialogs.some((d) => d.includes("復号の確認"))) throw new Error("読み直す前に確認を出していない");
  return page;
});

test("DM：送れなかったメッセージは消えずに残り、押すと送り直せる", async () => {
  const me = user("e2e-dmfail-me");
  const peer = user("e2e-dmfail-peer");
  await profile(peer);
  await dmRelays(peer, [DEAD_RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill("届かないかもしれない DM");
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "届かないかもしれない DM"), "送った文が吹き出しに出ない", 3000);
  await until(() => visible(page, "送信中"), "送っているあいだ「送信中」と出ない", 3000);
  await until(() => visible(page, /送れませんでした/), "届かなかったことを吹き出しに出さない", 30_000);
  if (page.dialogs.length > 0) throw new Error(`ダイアログで知らせている：${page.dialogs[0]}`);
  // 相手が DM 用リレーを直したら、送り直すと届く
  await dmRelays(peer, [RELAY]);
  await page.getByText(/送れませんでした/).filter({ visible: true }).first().click();
  await page.getByText("もう一度送る", { exact: true }).filter({ visible: true }).first().click();
  await until(
    async () => (await query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "届かないかもしれない DM"),
    "送り直しても届かない",
    20_000,
  );
  await until(() => visible(page, "送信済み"), "送り直して届いたのに「送信済み」にならない");
  return page;
});

test("DM：相手の DM 用リレーに届かないものがあっても、1 つに届けばすぐ「送信済み」になる", async () => {
  const me = user("e2e-dmfast-me");
  const peer = user("e2e-dmfast-peer");
  await profile(peer);
  await dmRelays(peer, [DEAD_RELAY, RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill("速く届く DM");
  const t0 = Date.now();
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "送信済み"), "届いたリレーがあるのに「送信済み」にならない", 8000);
  const took = Date.now() - t0;
  if (took > 6000) throw new Error(`届かないリレーの返事を待っていた（${took}ms）`);
  return page;
});

test("DM：送っている途中でログアウトしても、送り終わったあとに本文を端末に書き戻さない", async () => {
  const me = user("e2e-dmlogout-me");
  const peer = user("e2e-dmlogout-peer");
  await profile(peer);
  // 相手の DM 用リレーは、返事に 5 秒かかる（そのあいだにログアウトする）
  const slowUrl = EXTRA_RELAY(4);
  const slow = await startRelay(portOf(slowUrl), { LATENCY: "5000" });
  try {
    await dmRelays(peer, [slowUrl]);
    const page = await open(me);
    await page.goto(`${BASE}/dm/${peer.pk}`);
    await page.getByLabel("メッセージ", { exact: true }).fill("ログアウトの直前に送った DM");
    await page.getByLabel("送信", { exact: true }).click();
    await until(() => visible(page, "送信中"), "送っているあいだ「送信中」と出ない", 5000);
    await goInApp(page, "/settings?section=account");
    await page.getByRole("button", { name: "ログアウト", exact: true }).filter({ visible: true }).first().click();
    await until(() => visible(page, "拡張機能でログイン"), "ログアウトしない", 15_000);
    // 相手のリレーが受け取ったあと（5 秒）も、消した DM を端末に書き戻さない
    await sleep(8000);
    const leaked = await page.evaluate(() => Object.keys(localStorage).filter((k) => (localStorage.getItem(k) ?? "").includes("ログアウトの直前に送った DM")));
    if (leaked.length > 0) throw new Error(`ログアウトしたあとに、DM の本文を端末に書き戻した（${leaked.join("、")}）`);
    return page;
  } finally {
    slow.kill();
  }
});

test("フォローの一覧は、返事の遅いリレーを待たずに送り終わる（続けて 2 人フォローしても待たされない）", async () => {
  const me = user("e2e-fastlist-me");
  const a = user("e2e-fastlist-a");
  const b = user("e2e-fastlist-b");
  await Promise.all([profile(a), profile(b)]);
  await contacts(me, []);
  // 自分の DM 用リレーは、返事に 6 秒かかる（遠い・混んでいる公開リレーのまね）。DM を読むためにつないでいるリレーで、
  // 前の送り方（NDK の publish）は、つながっているリレー全部にフォロー一覧を送り、その返事を待っていた
  const slowUrl = EXTRA_RELAY(15);
  const slow = await startRelay(portOf(slowUrl), { LATENCY: "6000" });
  try {
    await dmRelays(me, [slowUrl]);
    const page = await open(me);
    await page.goto(`${BASE}/user/${a.pk}`);
    await until(() => visible(page, "e2e-fastlist-a"), "プロフィールが開かない");
    // DM 用リレーにつながるのを待つ
    await sleep(2500);
    const t0 = Date.now();
    await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
    await goInApp(page, `/user/${b.pk}`);
    await until(() => visible(page, "e2e-fastlist-b"), "2 人目のプロフィールが開かない");
    await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
    // 2 人目のフォローは 1 人目の送信が終わるのを待つ。前は 1 人目が DM 用リレーの返事（6 秒）を待っていた
    await until(
      async () => (await query({ kinds: [3], authors: [me.pk] })).some((e) => [a.pk, b.pk].every((pk) => e.tags.some((t) => t[1] === pk))),
      "続けて 2 人をフォローできない",
      15_000,
    );
    const took = Date.now() - t0;
    if (took > 5000) throw new Error(`返事の遅いリレーを待ってから送り終わっていた（${took}ms）`);
    return page;
  } finally {
    slow.kill();
  }
});

test("偽の署名のフォロー一覧を信じず、本物を土台にフォローする", async () => {
  const me = user("e2e-forge-me");
  const friend = user("e2e-forge-friend");
  const old = user("e2e-forge-old");
  const attacker = user("e2e-forge-attacker");
  await Promise.all([profile(friend), profile(old)]);
  // 本物のフォロー一覧（old をフォロー）と、そのあとの時刻の偽物（attacker だけをフォロー）
  await publish(me, { kind: 3, created_at: now() - 100, tags: [["p", old.pk]] });
  await sendRaw(forge(me, { kind: 3, created_at: now() - 10, tags: [["p", attacker.pk]] }));
  const page = await open(me);
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "e2e-forge-friend"), "プロフィールが開かない");
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [3], authors: [me.pk] })).some((e) => e.tags.some((t) => t[1] === friend.pk)), "フォローできない", 15_000);
  const latest = (await query({ kinds: [3], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
  const people = latest.tags.filter((t) => t[0] === "p").map((t) => t[1]);
  if (people.includes(attacker.pk)) throw new Error("偽の一覧を土台にして、知らない人をフォローした");
  if (!people.includes(old.pk)) throw new Error("本物の一覧にいた人が消えた");
  return page;
});

test("偽の署名の投稿は、タイムラインに残らない", async () => {
  const me = user("e2e-forge2-me");
  const friend = user("e2e-forge2-friend");
  await profile(friend);
  await note(friend, "本物の投稿", 120);
  await sendRaw(forge(friend, { kind: 1, created_at: now() - 60, content: "偽物の投稿" }));
  await contacts(me, [friend]);
  const page = await open(me);
  await until(() => visible(page, "本物の投稿"), "本物の投稿が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "偽物の投稿")) throw new Error("署名の偽物がタイムラインに出ている");
  return page;
});

test("通知：読んだ通知（開いたときに届く昔のもの）は、通知の一覧を開くまで署名を確かめず、開くと出る", async () => {
  const me = user("e2e-readalerts-me");
  const fan = user("e2e-readalerts-fan");
  const mine = await note(me, "前に反応をもらった投稿", 7200);
  const old = now() - 3600;
  for (let i = 0; i < 20; i++) await publish(user(`e2e-readalerts-liker${i}`), { kind: 7, created_at: old + i, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
  const request = finalizeEvent({ kind: 9734, created_at: old, content: "前の Zap", tags: [["p", me.pk], ["e", mine.id], ["amount", "21000"]] }, fan.sk);
  await publish(ZAPPER, { kind: 9735, created_at: old, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(21)], ["description", JSON.stringify(request)]] });
  await zapProfile(me);
  const page = await open(me);
  // 通知は 30 分前まで読んだことにして開き直す
  await page.evaluate((k) => localStorage.setItem(k, String(Math.floor(Date.now() / 1000) - 1800)), `sats-os-nostr.alerts.lastSeen.${me.pk}`);
  await page.context().addInitScript(() => {
    window.__noroshiVerifyTally = { n: 0 };
  });
  await page.goto(page.url());
  await sleep(5000);
  const before = await page.evaluate(() => window.__noroshiVerifyTally.n);
  if (before >= 15) throw new Error(`通知の一覧を開く前に、読んだ通知の署名まで確かめている（${before} 件）`);
  if ((await page.getByLabel(/通知、未読/).count()) > 0) throw new Error("読んだ通知が未読に数えられた");
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "21 sats"), "通知の一覧を開いても、読んだ Zap が出ない", 15_000);
  await until(async () => (await page.evaluate(() => window.__noroshiVerifyTally.n)) - before >= 20, "通知の一覧を開いても、読んだいいねを確かめない", 15_000);
  return page;
});

test("偽の Zap の受領（中のリクエストの署名が別人）は、通知に出ない", async () => {
  const me = user("e2e-fakezap-me");
  const fan = user("e2e-fakezap-fan");
  const liar = user("e2e-fakezap-liar");
  await Promise.all([profile(fan), profile(liar), zapProfile(me)]);
  const mine = await note(me, "Zap してね", 120);
  const page = await open(me);
  await sleep(2000);
  // fan からに見せかけた、署名の合わないリクエストを中に入れた受領
  const fake = forge(fan, { kind: 9734, tags: [["p", me.pk], ["e", mine.id], ["amount", "1000000000"]] });
  await publish(ZAPPER, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(1_000_000)], ["description", JSON.stringify(fake)]] });
  // 本物の小さな Zap（これは出る）
  const real = finalizeEvent({ kind: 9734, created_at: now(), content: "本物", tags: [["p", me.pk], ["e", mine.id], ["amount", "21000"]] }, fan.sk);
  await publish(ZAPPER, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(21)], ["description", JSON.stringify(real)]] });
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "21 sats"), "本物の Zap が通知に出ない", 15_000);
  if (await visible(page, "1,000,000 sats")) throw new Error("偽の Zap の受領が通知に出ている");
  return page;
});

test("本物のイベントの id のまま中身を差し替えた偽物（なりすまし）は、タイムラインに出ない", async () => {
  const me = user("e2e-sameid-me");
  const friend = user("e2e-sameid-friend");
  const attacker = user("e2e-sameid-attacker");
  await profile(friend);
  // 攻撃する人の本物のプロフィール。アプリが読んで署名を確かめると、NDK はこの id を「確かめ済み」と覚える
  const real = await publish(attacker, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "e2e-sameid-attacker" }) });
  await note(friend, "友だちの本物の投稿", 120);
  await note(attacker, "攻撃する人のふつうの投稿", 100);
  await contacts(me, [friend, attacker]);
  const page = await open(me);
  await until(() => visible(page, "友だちの本物の投稿"), "本物の投稿が出ない", 15_000);
  await until(() => visible(page, "e2e-sameid-attacker"), "攻撃する人の名前が読み込まれない", 15_000);
  await sleep(1000);
  // id と署名は本物のプロフィールのまま、友だちが書いた投稿のふりをする
  await sendRaw({ ...real, kind: 1, pubkey: friend.pk, created_at: now() - 60, tags: [], content: "なりすましの投稿" });
  // 開いたまま（NDK が id を覚えているうちに）友だちのページへ。リレーは本物の投稿と一緒に偽物も返す
  await page.getByText("e2e-sameid-friend").filter({ visible: true }).first().click();
  await until(async () => page.url().includes("/user/"), "友だちのページに移らない", 10_000);
  await until(() => visible(page, "友だちの本物の投稿"), "友だちのページが開かない", 15_000);
  await sleep(2500);
  if (await visible(page, "なりすましの投稿")) throw new Error("id を使い回したなりすましの投稿が出ている");
  return page;
});

test("本物の投稿の署名だけ壊した写しが届いても、本物は消えない", async () => {
  const me = user("e2e-badcopy-me");
  const friend = user("e2e-badcopy-friend");
  await profile(friend);
  const real = await note(friend, "消されたくない投稿", 120);
  await contacts(me, [friend]);
  const page = await open(me);
  await until(() => visible(page, "消されたくない投稿"), "本物の投稿が出ない", 15_000);
  await sleep(1500);
  const garbage = finalizeEvent({ kind: 1, created_at: now(), content: "x", tags: [] }, generateSecretKey()).sig;
  await sendRaw({ ...real, sig: garbage });
  // 友だちのページを開くと、リレーは本物と署名だけ壊した写しの両方を返す
  await page.getByText("e2e-badcopy-friend").filter({ visible: true }).first().click();
  await until(async () => page.url().includes("/user/"), "友だちのページに移らない", 10_000);
  await sleep(3000);
  if (!(await visible(page, "消されたくない投稿"))) throw new Error("署名だけ壊した写しで、本物の投稿が消えた");
  return page;
});

test("自分の一覧：偽の署名の新しいフォロー一覧・ミュート一覧が届いても、本物の一覧でホームを出す", async () => {
  // NDK のセッション（@nostr-dev-kit/react）は、自分の一覧のいちばん新しいものを署名を見ずに使っていた。
  // 偽のフォロー一覧で知らない人が「フォローしている人」になり、偽のミュート一覧で本物のミュートが外れていた
  const me = user("e2e-sesslist-me");
  const friend = user("e2e-sesslist-friend");
  const noisy = user("e2e-sesslist-noisy");
  const attacker = user("e2e-sesslist-attacker");
  await Promise.all([profile(friend), profile(noisy), profile(attacker)]);
  await note(friend, "本物のフォローの人の投稿", 300);
  await note(noisy, "ミュートした人の投稿", 290);
  await note(attacker, "偽の一覧の人の投稿", 280);
  await publish(me, { kind: 3, created_at: now() - 100, tags: [["p", friend.pk], ["p", noisy.pk]] });
  await publish(me, { kind: 10000, created_at: now() - 100, tags: [["p", noisy.pk]] });
  await sendRaw(forge(me, { kind: 3, created_at: now() - 10, tags: [["p", attacker.pk]] }));
  await sendRaw(forge(me, { kind: 10000, created_at: now() - 10, tags: [] }));
  const page = await open(me);
  await until(() => visible(page, "本物のフォローの人の投稿"), "本物のフォロー一覧の人の投稿がホームに出ない（偽の一覧を使った）", 15_000);
  await sleep(2500);
  if (await visible(page, "偽の一覧の人の投稿")) throw new Error("偽の署名のフォロー一覧の人の投稿をホームに出した");
  if (await visible(page, "ミュートした人の投稿")) throw new Error("偽の署名のミュート一覧で、本物のミュートが外れた");
  return page;
});

/** スレッドの確かめ：自分の投稿・本物の返信・なりすましの返信（署名の偽物） */
async function forgedThread(tag) {
  const me = user(`e2e-${tag}-me`);
  const friend = user(`e2e-${tag}-friend`);
  await profile(friend);
  const root = await note(me, `スレッドの元（${tag}）`, 300);
  await publish(friend, { kind: 1, created_at: now() - 200, content: `本物の返信（${tag}）`, tags: [["e", root.id, "", "root"], ["p", me.pk]] });
  await sendRaw(forge(friend, { kind: 1, created_at: now() - 100, content: `なりすましの返信（${tag}）`, tags: [["e", root.id, "", "root"], ["p", me.pk]] }));
  return { me, friend, root };
}

test("スレッド：署名の正しくない返信（なりすまし）は出さない", async () => {
  const { me, root } = await forgedThread("tforge");
  const page = await open(me);
  await page.goto(`${BASE}/thread/${root.id}`);
  await until(() => visible(page, "本物の返信（tforge）"), "スレッドに本物の返信が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "なりすましの返信（tforge）")) throw new Error("署名の正しくない返信を、スレッドに出した");
  return page;
});

test("会話マップ：署名の正しくない返信（なりすまし）は木に入れない", async () => {
  const { me, root } = await forgedThread("mforge");
  const page = await open(me);
  await page.goto(`${BASE}/map/${root.id}`);
  await until(async () => (await page.getByLabel(/本物の返信（mforge）/).count()) > 0, "会話マップに本物の返信が出ない", 15_000);
  await sleep(2500);
  if ((await page.getByLabel(/なりすましの返信（mforge）/).count()) > 0) throw new Error("署名の正しくない返信を、会話マップに出した");
  return page;
});

test("反応した人：署名の正しくないいいね・リポスト（なりすまし）は一覧に出さない", async () => {
  const me = user("e2e-rforge-me");
  const fan = user("e2e-rforge-fan");
  const fake = user("e2e-rforge-fake");
  await Promise.all([profile(fan), profile(fake)]);
  const mine = await note(me, "反応した人の確かめ", 300);
  await publish(fan, { kind: 7, created_at: now() - 200, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
  await sendRaw(forge(fake, { kind: 7, created_at: now() - 100, content: "+", tags: [["e", mine.id], ["p", me.pk]] }));
  await sendRaw(forge(fake, { kind: 6, created_at: now() - 90, content: "", tags: [["e", mine.id], ["p", me.pk]] }));
  const page = await open(me);
  await page.goto(`${BASE}/reactions/${mine.id}`);
  await until(() => visible(page, "e2e-rforge-fan"), "本物のいいねの人が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "e2e-rforge-fake")) throw new Error("署名の正しくないいいねの人を、反応した人に出した");
  await page.getByText(/^リポスト/).filter({ visible: true }).first().click();
  await sleep(2000);
  if (await visible(page, "e2e-rforge-fake")) throw new Error("署名の正しくないリポストの人を、反応した人に出した");
  return page;
});

test("押した人の顔：署名の正しくないリアクション（なりすまし）のカスタム絵文字の絵は使わない", async () => {
  // 反応の数は署名を確かめずに数える（stats.ts）。前は押した人の顔・名前とカスタム絵文字の画像まで、そのまま出していた
  const me = user("e2e-faceforge-me");
  const author = user("e2e-faceforge-author");
  const fan = user("e2e-faceforge-fan");
  const fake = user("e2e-faceforge-fake");
  await Promise.all([profile(author), profile(fan), profile(fake)]);
  await contacts(me, [author]);
  const post = await note(author, "押した人の顔の確かめ", 300);
  await publish(fan, { kind: 7, created_at: now() - 200, content: "🔥", tags: [["e", post.id], ["p", author.pk]] });
  await publish(fan, { kind: 7, created_at: now() - 190, content: ":okok:", tags: [["e", post.id], ["p", author.pk], ["emoji", "okok", `${BASE}/e2e/icon-192.png`]] });
  await sendRaw(forge(fake, { kind: 7, created_at: now() - 100, content: "🔥", tags: [["e", post.id], ["p", author.pk]] }));
  await sendRaw(forge(fake, { kind: 7, created_at: now() - 90, content: ":evil:", tags: [["e", post.id], ["p", author.pk], ["emoji", "evil", `${BASE}/e2e/icon-512.png`]] }));
  const page = await open(me);
  await until(() => visible(page, "押した人の顔の確かめ"), "投稿がホームに出ない", 15_000);
  // 本物のカスタム絵文字は、確かめたあとに絵で出る。偽物のカスタム絵文字の絵は使わない
  await until(async () => (await page.locator('img[src*="/e2e/icon-192"]').count()) > 0, "本物のカスタム絵文字の絵が出ない", 15_000);
  await sleep(2000);
  if ((await page.locator('img[src*="/e2e/icon-512"]').count()) > 0) throw new Error("署名の正しくないリアクションの、カスタム絵文字の絵を使った");
  return page;
});

test("請求書の QR：とても長い請求書の文字を含む投稿でもエラーの画面にならず、ふつうの長さなら QR が出る", async () => {
  // QR にできる長さには上限がある（2,300 文字ほど）。前は長い請求書の QR を出そうとして、アプリ全体がエラーの画面になっていた
  const me = user("e2e-longpr-me");
  const author = user("e2e-longpr-author");
  await profile(author);
  const long = await note(author, `長い請求書の文字 lnbc210n1${"q".repeat(2600)}`, 120);
  const fine = await note(author, `ふつうの請求書の文字 lnbc210n1${"q".repeat(1900)}`, 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${long.id}`);
  await until(() => visible(page, /長い請求書の文字/), "長い請求書の文字の投稿が出ない", 15_000);
  const qr = () => page.getByLabel("請求書の QR コードを出す").filter({ visible: true });
  if ((await qr().count()) > 0) {
    await qr().first().click();
    await sleep(1500);
  }
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("長い請求書の文字で、エラーの画面になった");
  await page.goto(`${BASE}/thread/${fine.id}`);
  await until(async () => (await qr().count()) > 0, "ふつうの長さの請求書に QR のボタンが出ない", 15_000);
  await qr().first().click();
  await until(() => visible(page, /ほかの端末のウォレットで読み取って払えます/), "請求書の QR が出ない");
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("請求書の QR を出したら、エラーの画面になった");
  return page;
});

test("引用：一度画面に出た偽の署名の投稿を、ほかの人の引用の中に本人の投稿として出さない", async () => {
  const me = user("e2e-qforge-me");
  const friend = user("e2e-qforge-friend");
  const quoter = user("e2e-qforge-quoter");
  await Promise.all([profile(friend), profile(quoter)]);
  await note(friend, "友だちの本物の投稿（引用の確かめ）", 200);
  const fake = forge(friend, { kind: 1, created_at: now() - 60, content: "なりすましの引用元の本文" });
  await sendRaw(fake);
  await contacts(me, [friend, quoter]);
  const page = await open(me);
  await until(() => visible(page, "友だちの本物の投稿（引用の確かめ）"), "本物の投稿が出ない", 15_000);
  // 偽物は一覧に一度描かれてから、確かめて隠れる（そのときメモリに覚えたものを、引用に使わない）
  await sleep(2500);
  await publish(quoter, { kind: 1, content: `これ見て nostr:${nip19.noteEncode(fake.id)}`, tags: [["q", fake.id]] });
  await until(() => visible(page, "これ見て"), "引用した投稿が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "なりすましの引用元の本文")) throw new Error("偽の署名の投稿を、引用の中に本人の投稿として出した");
  return page;
});

test("DM：相手の偽の署名の新しい DM 用リレー一覧を使わず、本物の一覧のリレーへ送る", async () => {
  const me = user("e2e-dmforge-me");
  const peer = user("e2e-dmforge-peer");
  await profile(peer);
  await publish(peer, { kind: 10050, created_at: now() - 100, tags: [["relay", AUTH_RELAY]] });
  // あとの時刻の偽物（だれも待っていないリレー）。前は偽物を見て「一覧がない人」にし、代わりのリレーへ送っていた
  await sendRaw(forge(peer, { kind: 10050, created_at: now() - 10, tags: [["relay", DEAD_RELAY]] }));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill("本物の一覧のリレーへ");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    () =>
      withAuth(peer, async (r) =>
        (await r.query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "本物の一覧のリレーへ"),
      ),
    "相手の本物の DM 用リレーに DM が届かない（偽の一覧を信じた）",
    20_000,
  );
  return page;
});

/** 署名だけ壊した写し（同じ id・同じ中身） */
const brokenCopy = (event) => ({ ...event, sig: finalizeEvent({ kind: 1, created_at: now(), content: "x", tags: [] }, generateSecretKey()).sig });

test("署名だけ壊した写しが本物より先に届いても、本物の投稿はホームに出る", async () => {
  const me = user("e2e-copyfirst-me");
  const friend = user("e2e-copyfirst-friend");
  await profile(friend);
  const real = await note(friend, "先に偽の写しが届く投稿", 120);
  await contacts(me, [friend]);
  await sendRaw(brokenCopy(real));
  // テスト用リレーは、同じ id の写しを本物より先に配る（ほかのリレーが先に偽の写しを届けたのと同じ形）
  await configRelay({ fakesFirst: true });
  try {
    const page = await open(me);
    await until(() => visible(page, "先に偽の写しが届く投稿"), "偽の写しが先に届いた本物の投稿が、ホームに出ない", 15_000);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("署名だけ壊した写しが本物より先に届いても、本物の返信は通知に出る", async () => {
  const me = user("e2e-copyfirst2-me");
  const friend = user("e2e-copyfirst2-friend");
  await profile(friend);
  const mine = await note(me, "写しの確かめの元", 300);
  const reply = await publish(friend, { kind: 1, created_at: now() - 100, content: "先に偽の写しが届く返信", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  await sendRaw(brokenCopy(reply));
  await configRelay({ fakesFirst: true });
  try {
    const page = await open(me);
    await page.goto(`${BASE}/alerts`);
    await until(() => visible(page, "先に偽の写しが届く返信"), "偽の写しが先に届いた本物の返信が、通知に出ない", 15_000);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("偽の署名を 3 つ送ってきたリレーは切る（同じ偽物を何度数えても 1 つ）", async () => {
  const me = user("e2e-forger-me");
  const friend = user("e2e-forger-friend");
  await profile(friend);
  await contacts(me, [friend]);
  // 1 つ目の偽物はホーム・のろし・プロフィールの購読がそれぞれ受け取るが、1 つと数える（上の「署名だけ壊した写し」で切らないことを確かめている）
  for (let i = 0; i < 3; i++) await sendRaw(forge(friend, { kind: 1, created_at: now() - 60 - i, content: `偽物 ${i} ${BASE}/e2e/icon-192.png` }));
  const page = await open(me);
  await until(() => visible(page, "偽の署名のイベントを送ってきたので"), "偽物を 3 つ送ってきたリレーを切らない", 15_000);
  return page;
});

test("Zap の受領：同じリクエストを包み直した受領は 1 回だけ、請求書のない受領は出さない", async () => {
  const me = user("e2e-zapdup-me");
  const fan = user("e2e-zapdup-fan");
  await profile(fan);
  await zapProfile(me);
  const mine = await note(me, "Zap してね", 120);
  // 花火の札にも額が出るので、通知の一覧だけで数えられるよう花火は止める
  const page = await open(me, { prefs: { zapFireworks: false } });
  await sleep(2000);
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "一度だけ", tags: [["p", me.pk], ["e", mine.id], ["amount", "777000"]] }, fan.sk);
  const receipt = (extra = []) => publish(ZAPPER, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ...extra, ["description", JSON.stringify(request)]] });
  await receipt([["bolt11", fakeBolt11(777)]]);
  await receipt([["bolt11", fakeBolt11(777)], ["x", "包み直し"]]);
  // 請求書のない受領（中のリクエストの amount だけで額を決めさせない）
  const big = finalizeEvent({ kind: 9734, created_at: now(), content: "", tags: [["p", me.pk], ["e", mine.id], ["amount", "999000000"]] }, fan.sk);
  await publish(ZAPPER, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["description", JSON.stringify(big)]] });
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "777 sats"), "Zap が通知に出ない", 15_000);
  await sleep(1500);
  const shown = await page.getByText("777 sats").filter({ visible: true }).count();
  if (shown !== 1) throw new Error(`同じ Zap が ${shown} 回出ている`);
  if (await visible(page, "999,000 sats")) throw new Error("請求書のない受領が通知に出ている");
  return page;
});

/**
 * 時刻を決めた封筒（kind 1059）を作る。nostr-tools の wrapEvent は封筒の時刻をランダムにずらすので、
 * 「新しい 500 件より前」を確かめるときはこちらで時刻を決める
 */
function wrapAt(sender, recipientPk, content, rumorAt, wrapCreatedAt) {
  const rumor = nip59.createRumor({ kind: 14, created_at: rumorAt, content, tags: [["p", recipientPk]] }, sender.sk);
  const seal = nip59.createSeal(rumor, sender.sk, recipientPk);
  const rk = generateSecretKey();
  const ck = nip44.getConversationKey(rk, recipientPk);
  return finalizeEvent({ kind: 1059, created_at: wrapCreatedAt, tags: [["p", recipientPk]], content: nip44.encrypt(JSON.stringify(seal), ck) }, rk);
}

test("DM：相手が DM 用リレー（kind 10050）を公開していないと、会話に注意が出る", async () => {
  const me = user("e2e-noinbox-me");
  const peer = user("e2e-noinbox-peer");
  const listed = user("e2e-inbox-peer");
  await profile(peer);
  await profile(listed);
  await dmRelays(listed, [RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await until(() => visible(page, /DM を受け取るリレーを公開していません/), "一覧のない相手に注意が出ない", 15_000);
  // 公開している相手には出ない
  await page.goto(`${BASE}/dm/${listed.pk}`);
  await until(() => visible(page, "暗号化された会話"), "会話が開かない");
  await sleep(1500);
  if (await visible(page, /公開していません/)) throw new Error("一覧のある相手にも注意が出ている");
  return page;
});

test("DM：購読で読める数より前の DM は「もっと前の DM を読む」で読める", async () => {
  const me = user("e2e-older-me");
  const a = user("e2e-older-a");
  const b = user("e2e-older-b");
  await profile(a);
  await profile(b);
  // 新しい 519 件は a から、いちばん古い 1 件だけ b から（購読の limit 500 には入らない）
  const base = now() - 60;
  for (let i = 0; i < 519; i++) await sendRaw(wrapAt(a, me.pk, `msg ${i}`, base - i * 60, base - i * 60 - 5));
  await sendRaw(wrapAt(b, me.pk, "いちばん古い DM", base - 519 * 60, base - 519 * 60 - 5));
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-older-a"), "DM の一覧に a が出ない", 30_000);
  await until(async () => (await page.getByLabel(/^e2e-older-a/).first().getAttribute("aria-label"))?.includes("msg 0"), "a の会話がいちばん新しい文になっていない", 30_000);
  if (await visible(page, "e2e-older-b")) throw new Error("購読だけで b の古い DM まで読めている（limit が効いていない）");
  await page.getByLabel("もっと前の DM を読む").click();
  await until(() => visible(page, "e2e-older-b"), "「もっと前の DM を読む」で古い DM が出ない", 30_000);
  return page;
});

/** 封筒を開いて中身（rumor）を読む（開けなければ null） */
const unwrapOr = (w, sk) => {
  try {
    return nip59.unwrapEvent(w, sk);
  } catch {
    return null;
  }
};
/** u 宛ての封筒のうち、条件に合う中身 */
async function rumorsFor(u, pred) {
  return (await query({ kinds: [1059], "#p": [u.pk] })).map((w) => unwrapOr(w, u.sk)).filter((r) => r && pred(r));
}

test("グループ DM：作って送ると参加者全員に届き、届いたグループの DM も一覧に出る", async () => {
  const me = user("e2e-grp-me");
  const a = user("e2e-grp-a");
  const b = user("e2e-grp-b");
  await profile(a);
  await profile(b);
  await contacts(me, [a, b]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/new-group`);
  await page.getByLabel("グループの名前").fill("のろし会");
  for (const u of [a, b]) {
    await page.getByLabel("参加者を探す").fill(u.name);
    await page.getByLabel(`${u.name} を足す`).click();
  }
  await page.getByText("3 人で始める").click();
  await page.getByLabel("メッセージ", { exact: true }).fill("グループのテスト");
  await page.getByLabel("送信", { exact: true }).click();
  for (const u of [a, b]) {
    await until(
      async () =>
        (await rumorsFor(u, (r) => r.content === "グループのテスト")).some((r) => {
          const ps = r.tags.filter((t) => t[0] === "p").map((t) => t[1]);
          return ps.includes(a.pk) && ps.includes(b.pk) && r.tags.some((t) => t[0] === "subject" && t[1] === "のろし会");
        }),
      `${u.name} にグループの DM が届かない（宛先・名前つき）`,
      20_000,
    );
  }
  // a が、自分（me）と b に送ったグループの DM：一覧に 1 つのグループとして出る
  const c = user("e2e-grp-c");
  await profile(c);
  // NIP-17：中身（rumor）の p タグに参加者全員を入れ、1 人ずつ封筒に入れる
  // （nostr-tools の wrapManyEvents は、それぞれの封筒に宛先 1 人の p タグしか入れないので使わない）
  const groupRumor = { kind: 14, content: "べつのグループから", created_at: now(), tags: [["p", me.pk], ["p", a.pk], ["subject", "焚き火の会"]] };
  for (const to of [me, a]) await sendRaw(nip59.wrapEvent(groupRumor, c.sk, to.pk));
  await page.goto(`${BASE}/dm`);
  await until(() => visible(page, "焚き火の会"), "受け取ったグループの DM が、グループとして一覧に出ない", 15_000);
  await page.getByText("焚き火の会").first().click();
  await until(() => visible(page, "べつのグループから"), "グループの会話にメッセージが出ない");
  await until(() => visible(page, "e2e-grp-c"), "グループで、送った人の名前が出ない");
  return page;
});

/** グループ（me・a・b）の中身（rumor）を、送った人から me に届ける。届けた rumor（id つき）を返す */
let groupClock = 0;
async function groupSay(from, others, content, extra = []) {
  const tags = [...others.filter((u) => u.pk !== from.pk).map((u) => ["p", u.pk]), ["subject", "週末の会"], ...extra];
  // 届いた順に並ぶよう、1 秒ずつ進める（はじめて開いたときより後の時刻にして、未読にする）
  groupClock = Math.max(groupClock + 1, now() + 2);
  const rumor = { kind: 14, content, created_at: groupClock, tags };
  const me = others.find((u) => u.name.endsWith("-me"));
  const wrap = nip59.wrapEvent(rumor, from.sk, me.pk);
  await sendRaw(wrap);
  return nip59.unwrapEvent(wrap, me.sk);
}

test("グループ DM（LINE・Discord のような機能）：投票・メンション・編集・送信取消・アナウンス・アイコン・呼び名。他人のメッセージは取り消せない", async () => {
  const me = user("e2e-gx-me");
  const a = user("e2e-gx-a");
  const b = user("e2e-gx-b");
  for (const u of [me, a, b]) await profile(u);
  const all = [me, a, b];
  // はじめて読み込むときは、それまでの DM を既読として始めるので、開いてから届ける
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  await sleep(1500);
  const first = await groupSay(a, all, "みんなで決めよう");
  const poll = await groupSay(a, all, "📊 いつにする？\n1. 土曜\n2. 日曜", [["noroshi-poll", "いつにする？", "single"], ["noroshi-option", "土曜"], ["noroshi-option", "日曜"]]);
  await groupSay(b, all, "📊 「日曜」に投票しました", [["noroshi-vote", poll.id, "1"]]);
  await groupSay(a, all, `nostr:${nip19.npubEncode(me.pk)} 見てね`);
  // b が a のメッセージを取り消そう・書き換えようとしても効かない
  await groupSay(b, all, "メッセージの送信を取り消しました", [["noroshi-unsend", first.id]]);
  await groupSay(b, all, "のっとり", [["noroshi-edit", first.id]]);
  await groupSay(a, all, "このグループでの呼び名を「あーちゃん」にしました", [["noroshi-nick", "あーちゃん"]]);
  await until(() => visible(page, "週末の会"), "グループが一覧に出ない", 15_000);
  // 一覧に、メンションの印
  await until(async () => (await page.getByLabel(/^週末の会.*あなたへのメンションあり/).count()) > 0, "一覧にメンションの印が出ない");
  await page.getByText("週末の会").first().click();
  await until(() => visible(page, "あなたへのメンションがあります"), "メンションへ移る帯が出ない", 15_000);
  // 他人の送信取消・編集は効かない
  await until(() => visible(page, "みんなで決めよう"), "他人の送信取消で、ほかの人のメッセージが消えた");
  if (await visible(page, "のっとり")) throw new Error("他人の編集が、ほかの人のメッセージを書き換えた（または裏の知らせが吹き出しに出た）");
  if (await visible(page, "e2e-gx-b がメッセージの送信を取り消しました")) throw new Error("ほかの人のメッセージを指した送信取消の知らせが出ている");
  // 呼び名
  await until(() => visible(page, /呼び名を「あーちゃん」にしました/), "呼び名の知らせが出ない");
  // 投票：b の答えが数に入り、押すと自分の答えを送る
  await until(async () => (await page.getByLabel(/^日曜、1 票/).count()) > 0, "投票のカードに、ほかの人の答えが数えられていない");
  await page.getByLabel(/^土曜、0 票/).first().click();
  await until(
    async () => (await rumorsFor(a, (r) => r.tags.some((t) => t[0] === "noroshi-vote" && t[1] === poll.id && t[2] === "0"))).length > 0,
    "投票の答えが参加者に届かない",
    20_000,
  );
  await until(async () => (await page.getByLabel(/^土曜、1 票、選んでいます/).count()) > 0, "自分の答えが数に入らない");
  // メンション：「@」で参加者の候補、選ぶと nostr:npub… で送る
  const box = page.getByLabel("メッセージ", { exact: true });
  await box.fill("@e2e-gx");
  await page.getByLabel("@e2e-gx-b を入れる").click();
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await rumorsFor(a, (r) => r.content.includes(`nostr:${nip19.npubEncode(b.pk)}`))).length > 0,
    "メンションが nostr:npub… で送られない",
    20_000,
  );
  // 編集：自分のメッセージを書き直す
  await box.fill("まちがい");
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "まちがい"), "送ったメッセージが出ない");
  await page.getByLabel(/：まちがい$/).first().click({ delay: 700 });
  await page.getByText("編集", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "メッセージを編集中"), "編集の帯が出ない");
  await box.fill("なおした");
  await page.getByLabel("送信", { exact: true }).click();
  await until(async () => (await visible(page, "なおした")) && (await visible(page, "編集済み")), "書き直した文と「編集済み」が出ない");
  if (await visible(page, "まちがい")) throw new Error("書き直したあとも、前の文が出ている");
  await until(async () => (await rumorsFor(a, (r) => r.content === "なおした" && r.tags.some((t) => t[0] === "noroshi-edit"))).length > 0, "編集が参加者に届かない", 20_000);
  // 送信取消
  await page.getByLabel(/：なおした$/).first().click({ delay: 700 });
  await page.getByText("送信を取り消す", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, /がメッセージの送信を取り消しました/), "送信取消の知らせが出ない");
  await until(async () => !(await visible(page, "なおした")), "取り消したメッセージが消えない");
  // アナウンス
  await page.getByLabel(/：みんなで決めよう$/).first().click({ delay: 700 });
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("アナウンスする（みんなの上に出す）", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel(/^アナウンス：みんなで決めよう/).count()) > 0, "アナウンスの帯が出ない");
  await until(async () => (await rumorsFor(a, (r) => r.tags.some((t) => t[0] === "noroshi-announce" && t[1] === first.id))).length > 0, "アナウンスが参加者に届かない", 20_000);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "group-chat.png") });
  // グループの設定：アイコン
  await page.getByLabel("グループの設定").first().click();
  await page.getByLabel("アイコン 🔥").click();
  await until(async () => (await rumorsFor(a, (r) => r.tags.some((t) => t[0] === "noroshi-icon" && t[1] === "🔥"))).length > 0, "アイコンが参加者に届かない", 20_000);
  await until(async () => (await page.getByLabel("グループのアイコン 🔥").count()) > 0, "グループのアイコンが変わらない");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "group-settings.png") });
  return page;
});

test("DM：吹き出しの長押しで返信でき、相手のリアクションが吹き出しの下に出る", async () => {
  const me = user("e2e-dmrr-me");
  const friend = user("e2e-dmrr-friend");
  await profile(friend);
  const wrap = nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "返信してね");
  await sendRaw(wrap);
  const target = nip59.unwrapEvent(wrap, me.sk);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "返信してね"), "届いた DM が出ない", 15_000);
  await page.getByLabel(/：返信してね$/).first().click({ delay: 700 });
  await page.getByText("返信", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, /に返信$/), "返信先が入力欄の上に出ない");
  await page.getByLabel("メッセージ", { exact: true }).fill("これが返信");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await rumorsFor(friend, (r) => r.content === "これが返信")).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === target.id)),
    "返信に、返信先（e タグ）が入っていない",
    15_000,
  );
  // 相手が付けたリアクション（kind 7 を封筒に入れて送る）
  await sendRaw(nip59.wrapEvent({ kind: 7, content: "🔥", created_at: now(), tags: [["p", me.pk], ["e", target.id]] }, friend.sk, me.pk));
  await until(() => visible(page, "🔥"), "相手のリアクションが吹き出しの下に出ない", 15_000);
  return page;
});

test("DM：開いているあいだに届いた吹き出しだけが下からふわっと浮かび（前からあるものは動かない）、送れなかったときは「送れませんでした」がふわっと出て小さく首を振る", async () => {
  const me = user("e2e-dmmotion-me");
  const friend = user("e2e-dmmotion-friend");
  await profile(friend);
  // 1 時間前に届いていた DM（開いたときに並んでいるもの。動かさない）
  await sendRaw(nip59.wrapEvent({ kind: 14, content: "前からあるメッセージ", created_at: now() - 3600, tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await watchAnims(page);
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "前からあるメッセージ"), "前に届いた DM が出ない", 15_000);
  await sleep(1200);
  const rose = async (text) => (await anims(page)).some((a) => a.frames.includes("translateY(12px)") && a.text.includes(text));
  if (await rose("前からあるメッセージ")) throw new Error("開いたときに並んでいた吹き出しまで浮かび上がった");
  // 開いているあいだに届いた DM は、下からふわっと浮かぶ
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "いま届いたよ"));
  await until(() => visible(page, "いま届いたよ"), "開いているあいだに届いた DM が出ない", 15_000);
  await until(() => rose("いま届いたよ"), "届いた吹き出しが浮かび上がらない", 3000);
  // 送れなかったとき：「送信中」から「送れませんでした」へ、ぱっと替わらずふわっと出て、小さく首を振る
  await configRelay({ rejectKinds: [1059] });
  try {
    await page.getByLabel("メッセージ", { exact: true }).fill("とどかないメッセージ");
    await page.getByLabel("送信", { exact: true }).click();
    await until(() => visible(page, "送れませんでした · 押して送り直す"), "断られても「送れませんでした」が出ない", 30_000);
    await sleep(600);
    const list = await anims(page);
    if (!list.some((a) => a.frames.includes("translateX(-5px)") && a.text.includes("送れませんでした"))) throw new Error("送れなかったのに、小さく首を振らない");
    if (!list.some((a) => /0% \{ opacity: 0(\.01)?; \}/.test(a.frames) && a.text.includes("送れませんでした"))) throw new Error("「送れませんでした」がぱっと出た（ふわっと出ない）");
  } finally {
    await configRelay(null);
  }
  return page;
});

// ─── DM の既読と入力中（nostr/dm/receipts.ts・receiptMath.ts。kind 2781・2782、印は noroshi-receipts） ───

/** 時刻と kind を決めた rumor（相手の Noroshi のまね）。id は nostr-tools が中身から計算する */
const receiptRumor = (from, kind, tags, content = "", at = now()) => nip59.createRumor({ kind, created_at: at, content, tags }, from.sk);
/** rumor を封をして、宛先にだけ届く封筒にする（NIP-59） */
const wrapRumorFor = (rumor, from, toPk) => nip59.createWrap(nip59.createSeal(rumor, from.sk, toPk), toPk);
/** 既読・入力中に対応している印（Noroshi の DM の rumor に付くもの） */
const RECEIPT_CAPS = ["noroshi-receipts", "read", "typing"];
/** その人宛ての、k タグが kind の封筒 */
const signalsTo = async (who, kind) => (await query({ kinds: [1059], "#p": [who.pk] })).filter((w) => w.tags.some((t) => t[0] === "k" && t[1] === String(kind)));
/** その人宛ての封筒を開いて、kind 14 の中身を探す */
const dmRumorsTo = async (who) =>
  (await query({ kinds: [1059], "#p": [who.pk] }))
    .map((w) => {
      try {
        return nip59.unwrapEvent(w, who.sk);
      } catch {
        return null;
      }
    })
    .filter((r) => r && r.kind === 14);
/** 秘密鍵でログインする（既読・入力中を送るのは、署名の確認が出ないときだけ。ページを開き直すと鍵が消える） */
async function loginWithNsec(page, u) {
  await openLoginMethods(page);
  await page.getByText("秘密鍵を入れる").first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(u.sk));
  await page.getByText("保存せずにログイン").first().click();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await waitLoginSaved(page);
}

test("DM の既読と入力中：開くと相手にだけ既読が届き、打つと入力中が届く。相手の既読・入力中も出る（印のない相手には送らない）", async () => {
  const me = user("e2e-receipt-me");
  const friend = user("e2e-receipt-friend");
  const plain = user("e2e-receipt-plain");
  for (const u of [me, friend, plain]) {
    await profile(u);
    await dmRelays(u, [RELAY]);
  }
  await contacts(me, [friend, plain]);
  // 相手（Noroshi）からの、対応の印つきの DM。印のない相手（ほかのアプリ）からも 1 通
  const hello = receiptRumor(friend, 14, [["p", me.pk], RECEIPT_CAPS], "既読を確かめる DM", now() - 5);
  await sendRaw(wrapRumorFor(hello, friend, me.pk));
  await sendRaw(nip17.wrapEvent(plain.sk, { publicKey: me.pk }, "印のない DM"));

  const page = await openFresh();
  await loginWithNsec(page, me);
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "既読を確かめる DM"), "届いた DM が出ない", 15_000);
  // 開くと、相手にだけ既読が届く（最後に読んだ相手のメッセージの id）
  await until(async () => (await signalsTo(friend, 2781)).length > 0, "既読の封筒が相手に届かない", 15_000);
  const reads = await signalsTo(friend, 2781);
  if (reads.some((w) => w.pubkey === me.pk)) throw new Error("封筒に自分の公開鍵が出ている");
  if (!reads.every((w) => w.tags.some((t) => t[0] === "expiration"))) throw new Error("既読の封筒に expiration がない");
  const read = nip59.unwrapEvent(reads[0], friend.sk);
  if (read.kind !== 2781 || read.pubkey !== me.pk) throw new Error("既読の中身の kind・差出人が違う");
  if (!read.tags.some((t) => t[0] === "e" && t[1] === hello.id)) throw new Error("既読が、読んだ相手のメッセージを指していない");
  if ((await signalsTo(me, 2781)).length > 0) throw new Error("既読の、自分宛ての控えを送った");
  // 同じメッセージの既読は 2 度送らない
  await sleep(3500);
  if ((await signalsTo(friend, 2781)).length !== 1) throw new Error("同じメッセージの既読を 2 度送った");

  // 打つと「入力中」が届く（1 分で消える印つき）
  await page.getByLabel("メッセージ", { exact: true }).fill("返事を打っています");
  await until(async () => (await signalsTo(friend, 2782)).length > 0, "入力中の封筒が相手に届かない", 10_000);
  const typing = (await signalsTo(friend, 2782))[0];
  const exp = Number(typing.tags.find((t) => t[0] === "expiration")?.[1]);
  if (!(exp > now() && exp <= now() + 61)) throw new Error(`入力中の封筒の expiration が 1 分でない（${exp - now()} 秒）`);
  if (nip59.unwrapEvent(typing, friend.sk).kind !== 2782) throw new Error("入力中の中身の kind が違う");
  // 送った DM には、対応している印が付く
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "送信済み"), "「送信済み」にならない", 10_000);
  let mine;
  await until(async () => (mine = (await dmRumorsTo(friend)).find((r) => r.content === "返事を打っています")), "送った DM が相手に届かない", 10_000);
  if (!mine.tags.some((t) => t[0] === "noroshi-receipts" && t.includes("read") && t.includes("typing"))) throw new Error("送った DM に、既読・入力中の印がない");

  // 相手の既読が届くと、自分の最後のメッセージの下が「既読」になる
  await sendRaw(wrapRumorFor(receiptRumor(friend, 2781, [["p", me.pk], ["e", mine.id]]), friend, me.pk));
  await until(async () => (await page.getByTestId("dm-read").filter({ visible: true }).count()) > 0, "相手の既読が出ない", 15_000);
  if (await visible(page, "送信済み")) throw new Error("既読になっても「送信済み」が残っている");
  // 相手が打っていると「入力中…」が出て、しばらくして消える
  await sendRaw(wrapRumorFor(receiptRumor(friend, 2782, [["p", me.pk]]), friend, me.pk));
  await until(async () => (await page.getByTestId("dm-typing").filter({ visible: true }).count()) > 0, "相手の入力中が出ない", 15_000);
  await shotIf(page, "dm-receipts-simple");
  await until(async () => (await page.getByTestId("dm-typing").count()) === 0, "相手の入力中が消えない", 15_000);
  // 古い入力中（20 秒より前）は出さない
  await sendRaw(wrapRumorFor(receiptRumor(friend, 2782, [["p", me.pk]], "", now() - 120), friend, me.pk));
  await sleep(2500);
  if ((await page.getByTestId("dm-typing").count()) > 0) throw new Error("古い入力中を出した");
  // 既読・入力中は吹き出しにならない（会話の吹き出しは、届いた DM と送った DM の 2 つだけ）
  const bubbles = await page.getByLabel(/^(相手|あなた)、/).filter({ visible: true }).count();
  if (bubbles !== 2) throw new Error(`既読・入力中が吹き出しになった（吹き出し ${bubbles} 個）`);

  // 印のない相手（ほかのアプリ）には、読んでも打っても送らない
  await goInApp(page, `/dm/${plain.pk}`);
  await until(() => visible(page, "印のない DM"), "印のない相手の DM が出ない", 15_000);
  await page.getByLabel("メッセージ", { exact: true }).fill("ほかのアプリの人へ");
  await sleep(4000);
  if ((await signalsTo(plain, 2781)).length > 0) throw new Error("印のない相手に既読を送った");
  if ((await signalsTo(plain, 2782)).length > 0) throw new Error("印のない相手に入力中を送った");
  return page;
});

test("DM の既読と入力中：設定でオフにすると送らず、印も付けず、相手の既読・入力中も見えない。ブラウザ拡張のログインでも出る", async () => {
  const me = user("e2e-receipt-off-me");
  const friend = user("e2e-receipt-off-friend");
  for (const u of [me, friend]) {
    await profile(u);
    await dmRelays(u, [RELAY]);
  }
  await contacts(me, [friend]);
  const hello = receiptRumor(friend, 14, [["p", me.pk], RECEIPT_CAPS], "オフで読む DM", now() - 5);
  await sendRaw(wrapRumorFor(hello, friend, me.pk));
  const page = await openFresh();
  await loginWithNsec(page, me);
  // 設定 →「DM の既読と入力中」で 2 つともオフにする
  await goInApp(page, "/settings?section=dm");
  await page.getByRole("switch", { name: "既読を送る・見る" }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await shotIf(page, "dm-receipts-settings");
  for (const name of ["既読を送る・見る", "入力中を送る・見る"]) {
    const sw = page.getByRole("switch", { name }).filter({ visible: true }).first();
    await sw.waitFor({ timeout: 10_000 });
    if ((await sw.getAttribute("aria-checked")) !== "true") throw new Error(`${name} がはじめからオンでない`);
    await sw.click();
    await until(async () => (await sw.getAttribute("aria-checked")) === "false", `${name} がオフにならない`);
  }
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "オフで読む DM"), "届いた DM が出ない", 15_000);
  await page.getByLabel("メッセージ", { exact: true }).fill("オフのまま返事");
  await sleep(4000);
  if ((await signalsTo(friend, 2781)).length > 0) throw new Error("オフなのに既読を送った");
  if ((await signalsTo(friend, 2782)).length > 0) throw new Error("オフなのに入力中を送った");
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "送信済み"), "「送信済み」にならない", 10_000);
  let mine;
  await until(async () => (mine = (await dmRumorsTo(friend)).find((r) => r.content === "オフのまま返事")), "送った DM が相手に届かない", 10_000);
  if (mine.tags.some((t) => t[0] === "noroshi-receipts")) throw new Error("オフなのに、送った DM に対応の印を付けた");
  await sendRaw(wrapRumorFor(receiptRumor(friend, 2781, [["p", me.pk], ["e", mine.id]]), friend, me.pk));
  await sendRaw(wrapRumorFor(receiptRumor(friend, 2782, [["p", me.pk]]), friend, me.pk));
  await sleep(3000);
  if ((await page.getByTestId("dm-read").count()) > 0) throw new Error("オフなのに相手の既読が見えた");
  if ((await page.getByTestId("dm-typing").count()) > 0) throw new Error("オフなのに相手の入力中が見えた");

  // ブラウザ拡張のログイン：送らないが、受け取ったものは見せる
  const pop = user("e2e-receipt-pop");
  await profile(pop);
  await dmRelays(pop, [RELAY]);
  await contacts(pop, [friend]);
  const popPage = await open(pop);
  await sendRaw(wrapRumorFor(receiptRumor(friend, 14, [["p", pop.pk], RECEIPT_CAPS], "ポップの会話"), friend, pop.pk));
  await goInApp(popPage, `/dm/${friend.pk}`);
  await until(() => visible(popPage, "ポップの会話"), "届いた DM が出ない", 15_000);
  await popPage.getByLabel("メッセージ", { exact: true }).fill("ポップから返事");
  await popPage.getByLabel("送信", { exact: true }).click();
  await until(() => visible(popPage, "送信済み"), "「送信済み」にならない", 10_000);
  let popMine;
  await until(async () => (popMine = (await dmRumorsTo(friend)).find((r) => r.content === "ポップから返事")), "送った DM が相手に届かない", 10_000);
  await sleep(1500);
  // ブラウザ拡張は、読むたびに確認が出るので送らない
  if ((await signalsTo(friend, 2781)).length > 0) throw new Error("ブラウザ拡張のログインで既読を送った");
  if ((await signalsTo(friend, 2782)).length > 0) throw new Error("ブラウザ拡張のログインで入力中を送った");
  await sendRaw(wrapRumorFor(receiptRumor(friend, 2781, [["p", pop.pk], ["e", popMine.id]]), friend, pop.pk));
  await sendRaw(wrapRumorFor(receiptRumor(friend, 2782, [["p", pop.pk]]), friend, pop.pk));
  await until(async () => (await popPage.getByTestId("dm-read").filter({ visible: true }).count()) > 0, "ポップで相手の既読が出ない", 15_000);
  await until(async () => (await popPage.getByTestId("dm-typing").filter({ visible: true }).count()) > 0, "ポップで相手の入力中が出ない", 15_000);
  await shotIf(popPage, "dm-receipts-pop");
  await popPage.close();
  return page;
});

test("DM：吹き出しを左へはらうと返信（少しだけでは返信にならない・境目を越えると「コトッ」・右へは動かない）", async () => {
  const me = user("e2e-dmswipe-me");
  const friend = user("e2e-dmswipe-friend");
  await profile(friend);
  const wrap = nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "はらって返信してね");
  await sendRaw(wrap);
  const target = nip59.unwrapEvent(wrap, me.sk);
  const page = await open(me);
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "はらって返信してね"), "届いた DM が出ない", 15_000);
  // 手ごたえの名前を記録させる（lib/feedback.ts の record）
  await page.evaluate(() => (window.__noroshiFeel = []));
  const bubble = page.getByLabel(/：はらって返信してね$/).first();
  const swipe = async (dx) => {
    const b = await bubble.boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x + (dx * i) / 12, y);
      await sleep(16);
    }
    await page.mouse.up();
    await sleep(500);
  };
  const replying = () => visible(page, /に返信$/);
  await swipe(-30);
  if (await replying()) throw new Error("少しはらっただけで返信になった");
  await swipe(120);
  if (await replying()) throw new Error("右へはらって返信になった（iPhone の「戻る」と重なる）");
  await swipe(-120);
  await until(replying, "左へはらっても、返信先が入力欄の上に出ない", 3000);
  if (!(await page.evaluate(() => window.__noroshiFeel.includes("snap")))) throw new Error("境目を越えたときに手ごたえがない");
  // はらったあと、吹き出しは元の位置に戻る
  const back = await bubble.evaluate((el) => {
    let e = el;
    while (e && !getComputedStyle(e).transform.startsWith("matrix")) e = e.parentElement;
    return e ? new DOMMatrix(getComputedStyle(e).transform).e : 0;
  });
  if (Math.abs(back) > 1) throw new Error(`はらったあと、吹き出しが元の位置に戻らない（${back}）`);
  await page.getByLabel("メッセージ", { exact: true }).fill("はらって返信した");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await rumorsFor(friend, (r) => r.content === "はらって返信した")).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === target.id)),
    "はらって返信したのに、返信先（e タグ）が入っていない",
    15_000,
  );
  return page;
});

test("DM：ふつうのメッセージアプリと同じく、ダブルタップで ❤️・転送・自分の画面から消す・下書きが残る", async () => {
  const me = user("e2e-dmapp-me");
  const friend = user("e2e-dmapp-friend");
  const other = user("e2e-dmapp-other");
  await profile(friend);
  await profile(other);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 60, content: "ほかの会話", tags: [["p", me.pk]] }, other.sk, me.pk));
  const first = nip59.wrapEvent({ kind: 14, created_at: now() - 30, content: "ダブルタップしてね", tags: [["p", me.pk]] }, friend.sk, me.pk);
  await sendRaw(first);
  const target = nip59.unwrapEvent(first, me.sk);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 20, content: "これは消すもの", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "これは消すもの"), "届いた DM が出ない", 15_000);
  // ダブルタップで ❤️（相手に kind 7 が届く）
  await page.getByLabel(/：ダブルタップしてね$/).first().dblclick();
  await until(
    async () => (await rumorsFor(friend, (r) => r.kind === 7 && r.content === "❤️")).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === target.id)),
    "ダブルタップで ❤️ が付かない",
    15_000,
  );
  // 長押し → 転送 → ほかの会話へ
  await page.getByLabel(/：ダブルタップしてね$/).first().click({ delay: 700 });
  await page.getByText("転送", { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel(`${other.name} に転送`).click();
  await until(async () => (await rumorsFor(other, (r) => r.kind === 14 && r.content === "ダブルタップしてね")).length > 0, "転送したメッセージが、ほかの会話の相手に届かない", 15_000);
  // 長押し → 自分の画面から消す（確かめてから）。開き直しても出ない
  await page.getByLabel(/：これは消すもの$/).first().click({ delay: 700 });
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("自分の画面から消す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => page.dialogs.some((d) => d.includes("自分の画面から消しますか")), "消す前に確かめていない");
  await until(async () => !(await visible(page, "これは消すもの")), "消したメッセージが残っている");
  // 書きかけは、ほかの画面へ行って戻っても残る
  await page.getByLabel("メッセージ", { exact: true }).fill("書きかけの文");
  await sleep(300);
  await page.goto(`${BASE}/dm`);
  await until(async () => (await page.getByLabel(new RegExp(`^${other.name}(、未読|。)`)).count()) > 0, "一覧が出ない", 10_000);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "ダブルタップしてね"), "会話が出ない", 15_000);
  if (await visible(page, "これは消すもの")) throw new Error("開き直すと、消したメッセージがまた出る");
  await until(async () => (await page.getByLabel("メッセージ", { exact: true }).inputValue()) === "書きかけの文", "書きかけ（下書き）が残っていない");
  return page;
});

test("DM：入力欄に打っているあいだ、吹き出しを描き直さない（前は 1 文字ごとに会話の吹き出しを全部描き直していた）", async () => {
  const me = user("e2e-dmtype-me");
  const friend = user("e2e-dmtype-friend");
  await profile(friend);
  for (let i = 0; i < 12; i++) {
    await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 120 + i, content: `打つあいだのメッセージ ${i}`, tags: [["p", me.pk]] }, friend.sk, me.pk));
  }
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "打つあいだのメッセージ 11"), "届いた DM が出ない", 15_000);
  // 読み込み・既読の印が落ち着いてから数える
  await sleep(1500);
  await page.evaluate(() => (window.__noroshiRenderTally = {}));
  const typed = "こんにちは、元気ですか";
  await page.getByLabel("メッセージ", { exact: true }).pressSequentially(typed, { delay: 40 });
  const n = await page.evaluate(() => window.__noroshiRenderTally?.DmBubble ?? 0);
  // 1 文字ごとに 12 個の吹き出しを描き直すと 100 回を超える。届いたものなどで 1 回描き直すくらいは許す
  if (n > 12) throw new Error(`打っているあいだに吹き出しを ${n} 回描き直した（${typed.length} 文字）`);
  if ((await page.getByLabel("メッセージ", { exact: true }).inputValue()) !== typed) throw new Error("打った文が入力欄に残っていない");
  // 打った文は、そのまま送れる（入力欄も空になる）
  await page.getByLabel("送信", { exact: true }).click();
  await until(async () => (await rumorsFor(friend, (r) => r.kind === 14 && r.content === typed)).length > 0, "打った文が相手に届かない", 15_000);
  await until(async () => (await page.getByLabel("メッセージ", { exact: true }).inputValue()) === "", "送ったあと入力欄が空にならない");
  return page;
});

test("DM：投稿を「DM で送る」で会話に送れ、届いた投稿・プロフィールは中身ごとカードで出る（X の DM 共有）", async () => {
  const me = user("e2e-dmshare-me");
  const friend = user("e2e-dmshare-friend");
  const author = user("e2e-dmshare-author");
  await profile(friend);
  await profile(author);
  const post = await note(author, "DM で共有する投稿の本文", 120);
  // 最近の会話に friend がいる
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 60, content: "やあ", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  await until(async () => (await page.getByLabel(new RegExp(`^${friend.name}(、未読|。)`)).count()) > 0, "一覧が出ない", 15_000);
  // 投稿の「⋯」→「DM で送る」→ 相手を選び、ひとこと添えて送る
  await page.goto(`${BASE}/thread/${post.id}`);
  await until(() => visible(page, "DM で共有する投稿の本文"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("DM で送る", { exact: true }).filter({ visible: true }).first().click();
  await until(() => page.getByLabel("添えるひとこと").isVisible(), "DM で送る画面が開かない");
  await page.getByLabel("添えるひとこと").fill("これ見て！");
  await page.getByRole("checkbox", { name: friend.name, exact: true }).first().click();
  await page.getByRole("button", { name: "送る", exact: true }).click();
  let sent;
  await until(
    async () => {
      sent = (await rumorsFor(friend, (r) => r.kind === 14 && r.pubkey === me.pk && r.content.startsWith("これ見て！")))[0];
      return !!sent;
    },
    "DM で送った投稿が相手に届かない",
    15_000,
  );
  const ref = sent.content.match(/nostr:(nevent1[0-9a-z]+|note1[0-9a-z]+)/)?.[1];
  if (!ref || nip19.decode(ref).data.id !== post.id && nip19.decode(ref).data !== post.id) throw new Error(`送った DM に投稿の参照がない：${sent.content}`);
  if (!sent.tags.some((t) => t[0] === "q" && t[1] === post.id)) throw new Error("送った DM に q タグ（引用）がない");
  if (sent.tags.some((t) => t[0] === "p" && t[1] === author.pk)) throw new Error("投稿の作者が DM の宛先（p タグ）に入っている");
  // 自分の会話では、投稿が中身ごとカードで出る（「[投稿]」の文字ではなく）
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "DM で共有する投稿の本文"), "送った投稿がカードで出ない", 15_000);
  if (await visible(page, "[投稿]")) throw new Error("投稿の参照が「[投稿]」のまま出ている");
  await until(() => visible(page, "これ見て！"), "添えたひとことが出ない");
  // 相手から届いたプロフィールだけのメッセージは、プロフィールのカード
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now(), content: `nostr:${nip19.npubEncode(author.pk)}`, tags: [["p", me.pk]] }, friend.sk, me.pk));
  await until(() => visible(page, "プロフィールを見る ›"), "プロフィールのカードが出ない", 15_000);
  // 一覧の最後の 1 行は、長い nostr: の文字列ではなく「［プロフィール］」
  await page.goto(`${BASE}/dm`);
  await until(() => visible(page, "［プロフィール］"), "一覧の最後のひとことに参照の文字列が出ている", 15_000);
  return page;
});

test("DM：開くと「ここから未読」の線が出て、メッセージを会話の上に固定できる（開き直しても残る）", async () => {
  const me = user("e2e-dmpin-me");
  const friend = user("e2e-dmpin-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 600, content: "前に読んだメッセージ", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "前に読んだメッセージ"), "届いた DM が出ない", 15_000);
  if (await visible(page, "ここから未読")) throw new Error("読んだメッセージしかないのに「ここから未読」が出る");
  await page.goto(`${BASE}/dm`);
  await sleep(500);
  // 一覧にいるあいだに新しく届く
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() + 1, content: "待ち合わせは駅の北口で", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() + 2, content: "よろしく", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await until(async () => (await page.getByLabel(new RegExp(`^${friend.name}、未読`)).count()) > 0, "新しい DM が未読にならない", 15_000);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "待ち合わせは駅の北口で"), "新しい DM が出ない", 15_000);
  await until(() => visible(page, "ここから未読"), "「ここから未読」の線が出ない");
  // 長押し →「会話の上に固定」
  await page.getByLabel(/：待ち合わせは駅の北口で$/).first().click({ delay: 700 });
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("会話の上に固定（自分だけ）", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "固定したメッセージ"), "固定したメッセージが上に出ない");
  await page.reload();
  await until(() => visible(page, "固定したメッセージ"), "開き直すと固定が消えている", 15_000);
  // 開き直したら読んだので、もう線は出ない
  if (await visible(page, "ここから未読")) throw new Error("読んだあと開き直しても「ここから未読」が出る");
  await page.getByLabel("固定を外す", { exact: true }).click();
  await until(async () => !(await visible(page, "固定したメッセージ")), "固定を外せない");
  return page;
});

test("プロフィールに「フォローしている 〇〇 さんほか N 人がフォローしています」が出る（X・Instagram）", async () => {
  const me = user("e2e-known-me");
  const target = user("e2e-known-target");
  const a = user("e2e-known-a");
  const b = user("e2e-known-b");
  const stranger = user("e2e-known-stranger");
  for (const u of [target, a, b, stranger]) await profile(u);
  await contacts(me, [a, b]);
  await contacts(a, [target]);
  await contacts(b, [target]);
  // フォローしていない人がフォローしていても数えない
  await contacts(stranger, [target]);
  const page = await open(me);
  await page.goto(`${BASE}/user/${target.pk}`);
  await until(() => visible(page, "がフォローしています"), "フォローしている人がフォローしていることが出ない", 15_000);
  const labelNow = () => page.getByLabel(/^あなたがフォローしている /).first().getAttribute("aria-label");
  await until(async () => {
    const l = await labelNow();
    return l.includes(a.name) && l.includes(b.name);
  }, "フォローしている人の名前が出ない", 15_000);
  const label = await labelNow();
  if (label.includes(stranger.name) || label.includes("ほか")) throw new Error(`フォローしていない人まで数えている：${label}`);
  return page;
});

test("反応した人：X と同じく「引用」のタブに、その投稿を引用した投稿が出る", async () => {
  const me = user("e2e-quotes-me");
  const quoter = user("e2e-quotes-quoter");
  await profile(quoter);
  const post = await note(me, "引用される投稿", 120);
  await publish(quoter, { kind: 1, created_at: now() - 60, content: `いい話 nostr:${nip19.noteEncode(post.id)}`, tags: [["q", post.id, "", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/reactions/${post.id}`);
  await until(() => visible(page, "引用 1"), "引用のタブに数が出ない", 15_000);
  await page.getByRole("tab", { name: "引用 1" }).click();
  await until(() => visible(page, "いい話"), "引用した投稿が出ない");
  return page;
});

test("さがす：最近の検索が残り、押すともう一度さがせ、✕ で消せる", async () => {
  const me = user("e2e-history");
  const page = await open(me);
  await page.goto(`${BASE}/search`);
  await page.getByLabel("検索する言葉").fill("のろしの言葉");
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => visible(page, "「のろしの言葉」を含む投稿"), "さがせない");
  await page.goto(`${BASE}/search`);
  await until(() => visible(page, "最近の検索"), "最近の検索が出ない");
  await page.getByLabel("「のろしの言葉」をもう一度さがす").click();
  await until(() => visible(page, "「のろしの言葉」を含む投稿"), "最近の検索からさがし直せない");
  await page.goto(`${BASE}/search`);
  await page.getByLabel("「のろしの言葉」を最近の検索から消す").click();
  await until(async () => !(await visible(page, "最近の検索")), "最近の検索を消せない");
  return page;
});

test("やわらかい動き：入力欄は、打っているあいだの地と縁がふわっと替わり、打った文字はその下に隠れない", async () => {
  const me = user("e2e-soft-field");
  const page = await open(me);
  await page.goto(`${BASE}/search`);
  const field = page.getByLabel("検索する言葉");
  await field.fill("ふわっと");
  await field.focus();
  await sleep(500);
  const look = await field.evaluate((input) => {
    // 入力欄の外の箱（角丸）の中にある、打っているあいだの板（absolute）
    const box = input.parentElement;
    const layer = [...box.children].find((c) => c !== input && getComputedStyle(c).position === "absolute");
    if (!layer) return { layer: false };
    const cs = getComputedStyle(layer);
    // 板より前に描かれないか：入力は配置されていて（static でない）、板よりあとに並ぶ
    const after = [...box.children].indexOf(input) > [...box.children].indexOf(layer);
    return { layer: true, opacity: Number(cs.opacity), transition: cs.transitionProperty, inputOnTop: getComputedStyle(input).position !== "static" && after };
  });
  if (!look.layer) throw new Error("打っているあいだの地と縁の板がない");
  if (look.opacity < 0.99) throw new Error(`打っているのに、地と縁が出ていない（${look.opacity}）`);
  if (!/opacity/.test(look.transition)) throw new Error("地と縁が、ふわっとでなく、ぱっと替わる");
  if (!look.inputOnTop) throw new Error("打っているあいだの板が、打った文字の上に描かれる（文字が隠れる）");
  await field.blur();
  await sleep(500);
  const off = await field.evaluate((input) => Number(getComputedStyle([...input.parentElement.children].find((c) => c !== input && getComputedStyle(c).position === "absolute")).opacity));
  if (off > 0.01) throw new Error(`打ち終わっても、地と縁が残る（${off}）`);
  return page;
});

test("さがす：秘密鍵（nsec1…）を貼っても検索リレーに聞かず、最近の検索にも残さず、欄を空にする", async () => {
  const me = user("e2e-search-nsec");
  const nsec = nip19.nsecEncode(generateSecretKey());
  const page = await open(me);
  await page.goto(`${BASE}/search`);
  const t0 = Date.now();
  await page.getByLabel("検索する言葉").fill(nsec);
  await until(() => visible(page, /秘密鍵（nsec1…・ncryptsec1…）が入っています/), "秘密鍵を貼っても、検索に使わないことを知らせない");
  if (await visible(page, /の投稿$/)) throw new Error("秘密鍵をハッシュタグの候補にした");
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => page.dialogs.some((d) => d.includes("秘密鍵が入っています")), "Enter を押しても止めない");
  if (await page.getByLabel("検索する言葉").inputValue()) throw new Error("止めたあと、欄に秘密鍵が残っている");
  await sleep(1500);
  const sent = ((await statsAt(RELAY)).recent ?? []).filter((r) => r.at >= t0 && JSON.stringify(r.filters).includes(nsec.slice(0, 24)));
  if (sent.length > 0) throw new Error(`秘密鍵をリレーに送った：${JSON.stringify(sent[0].filters).slice(0, 120)}`);
  const saved = await page.evaluate(() => localStorage.getItem("noroshi.search.history") ?? "");
  if (saved.includes("nsec1")) throw new Error("秘密鍵を最近の検索に保存した");
  // ふつうの言葉は、いままでどおりさがせる
  await page.getByLabel("検索する言葉").fill("のろしの言葉");
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => visible(page, "「のろしの言葉」を含む投稿"), "ふつうの言葉でさがせない");
  return page;
});

test("プロフィール：「投稿したら知らせる」にすると、その人の新しい投稿が通知に出る（返信は出さない）", async () => {
  const me = user("e2e-bell-me");
  const author = user("e2e-bell-author");
  await profile(author);
  const page = await open(me);
  await page.goto(`${BASE}/user/${author.pk}`);
  await until(() => visible(page, author.name), "プロフィールが開かない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("投稿したら知らせる", { exact: true }).filter({ visible: true }).first().click();
  const other = await note(user("e2e-bell-other"), "よその投稿", 30);
  await publish(author, { kind: 1, created_at: now(), content: "返信なので知らせない", tags: [["e", other.id, RELAY, "root"]] });
  await publish(author, { kind: 1, created_at: now(), content: "新しい投稿です", tags: [] });
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "新しい投稿です"), "知らせると決めた人の投稿が、通知に出ない", 15_000);
  await until(() => visible(page, "が投稿しました"), "「が投稿しました」が出ない");
  if (await visible(page, "返信なので知らせない")) throw new Error("返信まで投稿の通知に出た");
  await page.getByRole("button", { name: "投稿", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "新しい投稿です"), "「投稿」で絞ると出ない");
  return page;
});

test("ミュートは期間を選べ、24 時間たつと自動で解ける", async () => {
  const me = user("e2e-mute24-me");
  const other = user("e2e-mute24-other");
  await profile(other);
  await note(other, "しばらく静かに", 60);
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, "しばらく静かに"), "投稿が出ない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("ミュート", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("24 時間", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ミュート中なので投稿を隠しています"), "ミュートしても投稿が見えたまま");
  // 25 時間進めて、見張り（1 分ごと）を動かす
  await page.clock.setSystemTime(Date.now() + 25 * 3600_000);
  await page.clock.runFor(61_000);
  await until(async () => !(await visible(page, "ミュート中なので投稿を隠しています")), "期限を過ぎてもミュートが解けない", 15_000);
  await until(() => visible(page, "しばらく静かに"), "ミュートが解けても投稿が出ない");
  return page;
});

test("DM：会話の通知は期間を選んで切れ、期限が来たら戻る", async () => {
  const me = user("e2e-convmute-me");
  const friend = user("e2e-convmute-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 60, content: "通知のテスト", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/dm`);
  await until(() => visible(page, "通知のテスト"), "届いた DM が一覧に出ない", 15_000);
  const row = () => page.getByLabel(new RegExp(`^${friend.name}(、未読|。)`)).filter({ visible: true }).first();
  await row().click({ delay: 800 });
  await page.getByText("通知を切る", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("1 時間", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "1 時間 通知を切りました"), "期間を選んで通知を切れない");
  await row().click({ delay: 800 });
  await until(() => visible(page, "通知を入れる"), "通知を切ったのに、メニューが「通知を入れる」にならない");
  await page.keyboard.press("Escape");
  await until(async () => !(await visible(page, "通知を入れる")), "メニューが閉じない");
  await page.clock.setSystemTime(Date.now() + 2 * 3600_000);
  await page.clock.runFor(61_000);
  await sleep(500);
  await row().click({ delay: 800 });
  await until(() => visible(page, "通知を切る"), "期限を過ぎても会話の通知が切れたまま");
  return page;
});

test("プロフィール：自分だけのメモを残せ、開き直しても残る", async () => {
  const me = user("e2e-pnote-me");
  const other = user("e2e-pnote-other");
  await profile(other);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, other.name), "プロフィールが開かない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("メモを書く（自分だけ）", { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel("自分だけのメモ", { exact: true }).fill("勉強会で会った人");
  await page.getByText("メモを残す", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "勉強会で会った人"), "残したメモが出ない");
  await page.reload();
  await until(() => visible(page, "勉強会で会った人"), "開き直すとメモが消える", 15_000);
  // 空にして残すと消える
  await page.getByLabel(/^自分だけのメモ：/).first().click();
  await page.getByLabel("自分だけのメモ", { exact: true }).fill("");
  await page.getByText("メモを残す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "勉強会で会った人")), "空にしてもメモが残る");
  return page;
});

test("プロフィール：「この人の投稿をさがす」で、その人の投稿の中だけをさがせる", async () => {
  const me = user("e2e-authsearch-me");
  const author = user("e2e-authsearch-author");
  const other = user("e2e-authsearch-other");
  await Promise.all([profile(author), profile(other)]);
  await note(author, "あの人のりんごの話", 120);
  await note(other, "ほかの人のりんごの話", 100);
  const page = await open(me);
  await page.goto(`${BASE}/user/${author.pk}`);
  await until(() => visible(page, "あの人のりんごの話"), "プロフィールに投稿が出ない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("この人の投稿をさがす", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "の投稿の中"), "さがす画面に、人を限った印が出ない");
  await page.getByLabel("検索する言葉").fill("りんご");
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => visible(page, "あの人のりんごの話"), "その人の投稿が見つからない", 15_000);
  await sleep(1500);
  if (await visible(page, "ほかの人のりんごの話")) throw new Error("ほかの人の投稿まで出た");
  // ✕ で人を限らずにさがす
  await page.getByLabel("人を限らずにさがす").click();
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => visible(page, "ほかの人のりんごの話"), "人の限りを外しても、ほかの人の投稿が出ない", 15_000);
  return page;
});

test("プロフィール：「リポストを非表示」にすると、その人のリポストだけがタイムラインから消える（投稿は出る）", async () => {
  const me = user("e2e-hiderp-me");
  const b = user("e2e-hiderp-b");
  const c = user("e2e-hiderp-c");
  await Promise.all([profile(b), profile(c)]);
  await contacts(me, [b]);
  const old = await note(c, "回ってきた投稿", 600);
  await publish(b, { kind: 6, created_at: now() - 60, content: JSON.stringify(old), tags: [["e", old.id, RELAY], ["p", c.pk]] });
  await note(b, "本人の投稿", 30);
  const page = await open(me);
  await until(async () => (await visible(page, "回ってきた投稿")) && (await visible(page, "本人の投稿")), "リポストと投稿がホームに出ない", 15_000);
  await page.goto(`${BASE}/user/${b.pk}`);
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("リポストを非表示", { exact: true }).filter({ visible: true }).first().click();
  // メニューの項目の操作は、メニューを閉じたあと（次の一瞬）に動く。知らせが出る前に読み込み直すと、設定を保存する前にページが消える
  await until(() => visible(page, "のリポストを出さないようにしました"), "リポストを非表示にした知らせが出ない");
  await page.goto(BASE);
  await until(() => visible(page, "本人の投稿"), "その人の投稿まで消えた", 15_000);
  await sleep(1500);
  if (await visible(page, "回ってきた投稿")) throw new Error("リポストを非表示にしても、ホームにリポストが出る");
  return page;
});

test("通知：長押しで「この会話の通知を切る」と、その会話への返信が出なくなる（ほかの会話は出る）", async () => {
  const me = user("e2e-threadmute-me");
  const r1 = user("e2e-threadmute-r1");
  const r2 = user("e2e-threadmute-r2");
  await Promise.all([profile(r1), profile(r2)]);
  const busy = await note(me, "にぎやかな投稿", 600);
  const quiet = await note(me, "しずかな投稿", 500);
  await publish(r1, { kind: 1, created_at: now() - 120, content: "にぎやかへの返信 1", tags: [["e", busy.id, RELAY, "root"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "にぎやかへの返信 1"), "返信の通知が出ない", 15_000);
  await page.getByLabel(/にぎやかへの返信 1/).filter({ visible: true }).first().click({ delay: 800 });
  await page.getByText("この会話の通知を切る", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "にぎやかへの返信 1")), "会話の通知を切っても、返信が残っている");
  await publish(r2, { kind: 1, created_at: now(), content: "にぎやかへの返信 2", tags: [["e", busy.id, RELAY, "root"], ["p", me.pk]] });
  await publish(r2, { kind: 1, created_at: now(), content: "しずかへの返信", tags: [["e", quiet.id, RELAY, "root"], ["p", me.pk]] });
  await until(() => visible(page, "しずかへの返信"), "ほかの会話の返信まで出なくなった", 15_000);
  if (await visible(page, "にぎやかへの返信 2")) throw new Error("通知を切った会話に新しく来た返信が出る");
  // 設定から戻せる
  await page.goto(`${BASE}/settings?section=alerts`);
  await until(() => visible(page, "通知を切った会話：1 件"), "設定に切った会話の数が出ない");
  await page.getByText("すべて戻す", { exact: true }).click();
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "にぎやかへの返信 2"), "会話の通知を戻しても出ない", 15_000);
  return page;
});

test("通知：「フォロー中だけ」にすると、フォローしていない人の返信を出さない", async () => {
  const me = user("e2e-fonly-me");
  const friend = user("e2e-fonly-friend");
  const stranger = user("e2e-fonly-stranger");
  await Promise.all([profile(friend), profile(stranger)]);
  await contacts(me, [friend]);
  const mine = await note(me, "みんなへの投稿", 600);
  await publish(friend, { kind: 1, created_at: now() - 120, content: "友だちの返信", tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] });
  await publish(stranger, { kind: 1, created_at: now() - 60, content: "知らない人の返信", tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await until(async () => (await visible(page, "友だちの返信")) && (await visible(page, "知らない人の返信")), "返信の通知が出ない", 15_000);
  await page.getByLabel("フォローしている人からの通知だけにする").click();
  await until(async () => !(await visible(page, "知らない人の返信")), "フォロー中だけにしても、知らない人の返信が残る");
  if (!(await visible(page, "友だちの返信"))) throw new Error("フォローしている人の返信まで消えた");
  await page.getByLabel(/^フォローしている人からの通知だけを出しています/).click();
  await until(() => visible(page, "知らない人の返信"), "戻しても、知らない人の返信が出ない");
  return page;
});

test("送信の取り消し：上げる前に「取り消す」が出て、押すと上がらず下書きに残る。押さなければ上がる", async () => {
  const me = user("e2e-undo-me");
  const page = await open(me, { prefs: { undoSend: true } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("やっぱりやめる投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => page.getByRole("button", { name: "取り消す" }).isVisible(), "「取り消す」が出ない");
  await page.getByRole("button", { name: "取り消す" }).click();
  await until(() => visible(page, "取り消しました。下書きに残しています"), "取り消した知らせが出ない");
  await sleep(6500);
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "やっぱりやめる投稿")) throw new Error("取り消したのに上がった");
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "やっぱりやめる投稿"), "取り消した投稿が下書きに残っていない");
  // 取り消さなければ、少し待って上がり、下書きから消える
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("ちゃんと上げる投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => page.getByRole("button", { name: "取り消す" }).isVisible(), "「取り消す」が出ない（2 回目）");
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "ちゃんと上げる投稿")) throw new Error("待たずに上がった");
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "ちゃんと上げる投稿"), "待っても上がらない", 15_000);
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "やっぱりやめる投稿"), "下書きの一覧が開かない");
  if (await visible(page, "ちゃんと上げる投稿")) throw new Error("上げた投稿が下書きに残っている");
  return page;
});

test("おやすみ時間：設定で時刻を選べ、開き直しても残る", async () => {
  const me = user("e2e-quiet-me");
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=alerts`);
  await page.getByRole("switch", { name: "おやすみ時間" }).click();
  await page.getByLabel("おやすみ時間の始まり：23 時").click();
  await page.getByText("22 時", { exact: true }).filter({ visible: true }).first().click();
  await until(() => page.getByLabel("おやすみ時間の始まり：22 時").isVisible(), "始まりの時刻が変わらない");
  await page.reload();
  await until(() => page.getByLabel("おやすみ時間の始まり：22 時").isVisible(), "開き直すとおやすみ時間が消える", 15_000);
  return page;
});

test("さがす：最近見た人が並び、押すとプロフィールが開く", async () => {
  const me = user("e2e-recentppl-me");
  const other = user("e2e-recentppl-other");
  await profile(other);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, other.name), "プロフィールが開かない");
  await page.goto(`${BASE}/search`);
  await until(() => page.getByLabel(`最近見た人：${other.name}`).isVisible(), "最近見た人が出ない", 15_000);
  await page.getByLabel(`最近見た人：${other.name}`).click();
  await until(() => page.url().includes(`/user/${other.pk}`), "最近見た人を押してもプロフィールが開かない");
  return page;
});

test("投稿画面：「#」を打つと、前に使ったタグが候補に出て、押すと入る", async () => {
  const me = user("e2e-tagsuggest-me");
  const page = await open(me);
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("はじめて #のろしテスト を使う");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.includes("#のろしテスト")), "投稿が上がらない", 15_000);
  await page.goto(`${BASE}/compose`);
  const box = page.locator("textarea").first();
  await box.click();
  await page.keyboard.type("つづき #のろ");
  await until(() => page.getByLabel("#のろしテスト を入れる").isVisible(), "使ったタグが候補に出ない");
  await page.getByLabel("#のろしテスト を入れる").click();
  await until(async () => (await box.inputValue()) === "つづき #のろしテスト ", "候補を押してもタグが入らない");
  return page;
});

test("DM：スターを付けたメッセージが一覧に並び、押すとその会話を開く", async () => {
  const me = user("e2e-star-me");
  const friend = user("e2e-star-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 120, content: "集合は改札の前", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 60, content: "ふつうの話", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "集合は改札の前"), "DM が出ない", 15_000);
  await page.getByLabel(/：集合は改札の前$/).first().click({ delay: 700 });
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("スターを付ける", { exact: true }).filter({ visible: true }).first().click();
  // メニューの項目の操作は、閉じたあとに動く。知らせを待ってから読み込み直す（リポストを非表示の確認と同じ）
  await until(() => visible(page, "スターを付けました"), "スターを付けた知らせが出ない");
  await page.goto(`${BASE}/dm`);
  await page.getByLabel("スター付きのメッセージ").click();
  await until(() => visible(page, "集合は改札の前"), "スターを付けたメッセージが一覧に出ない", 15_000);
  if (await visible(page, "ふつうの話")) throw new Error("スターを付けていないメッセージまで並んだ");
  await page.getByText("集合は改札の前").first().click();
  await until(() => page.url().includes(`/dm/${friend.pk}`), "押しても会話が開かない");
  return page;
});

test("あとで知らせる：選んだ時刻になると、その投稿が通知に出る", async () => {
  const me = user("e2e-remind-me");
  const author = user("e2e-remind-author");
  await profile(author);
  const post = await note(author, "あとで読みたい長い話", 300);
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/thread/${post.id}`);
  await until(() => visible(page, "あとで読みたい長い話"), "投稿が開けない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("あとで知らせる", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("1 時間後", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, /に知らせます$/), "リマインダーを付けた知らせが出ない");
  await page.goto(`${BASE}/alerts`);
  await until(() => page.getByLabel(/^あとで知らせる投稿 1 件/).isVisible(), "待っているリマインダーが通知の画面に出ない", 15_000);
  if (await visible(page, "の投稿：あとで見る時間です")) throw new Error("時刻の前に知らせた");
  await page.clock.setSystemTime(Date.now() + 61 * 60_000);
  await page.clock.runFor(61_000);
  await until(() => visible(page, "の投稿：あとで見る時間です"), "時刻になっても通知に出ない", 15_000);
  await until(async () => !(await page.getByLabel(/^あとで知らせる投稿/).isVisible()), "知らせたあとも待っている一覧に残る");
  return page;
});

test("DM：会話の中を探して移れ、写真を貼り付けると送る前の欄に置き、送信で暗号化して送る", async () => {
  const me = user("e2e-dmfind-me");
  const friend = user("e2e-dmfind-friend");
  await profile(friend);
  for (let i = 0; i < 30; i++) {
    const content = i === 2 ? "りんごを買った" : i === 20 ? "りんごが好き" : `ふつうのメッセージ ${i}`;
    await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 3000 + i * 60, content, tags: [["p", me.pk]] }, friend.sk, me.pk));
  }
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "ふつうのメッセージ 29"), "届いた DM が出ない", 15_000);
  await page.getByLabel(/^会話のメニュー/).click();
  await page.getByText("会話の中を探す", { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel("会話の中を探す", { exact: true }).fill("りんご");
  await until(() => visible(page, "1 / 2"), "見つかった数が出ない");
  await page.getByLabel("ひとつ前（古い方）").click();
  await until(() => visible(page, "2 / 2"), "次の見つかったものへ進まない");
  // 古い方は、いちばん下からさかのぼった場所にある。移ったら見える
  await until(() => visible(page, "りんごを買った"), "見つかったメッセージの場所へ移らない", 5000);
  await page.getByLabel("探すのをやめる").click();
  // さかのぼっていると「いちばん下へ」が出る
  await until(async () => (await page.getByLabel(/いちばん下へ$/).count()) > 0, "さかのぼっているのに「いちばん下へ」が出ない");
  await page.getByLabel(/いちばん下へ$/).click();
  // 写真を貼り付ける
  const png = fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")).toString("base64");
  await page.getByLabel("メッセージ", { exact: true }).click();
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "paste.png", { type: "image/png" }));
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png);
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "貼り付けた写真が送る前の欄に置かれない");
  await page.getByLabel("送信", { exact: true }).click();
  await until(async () => (await rumorsFor(friend, (r) => r.kind === 15)).length > 0, "貼り付けた写真が、暗号化した画像（kind 15）として届かない", 20_000);
  // 会話の写真・動画の一覧に出る
  await page.getByLabel(/^会話のメニュー/).click();
  await page.getByText("写真・動画", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("写真。押すとその場所へ").or(page.getByLabel(/暗号化された写真/)).filter({ visible: true }).count()) > 1, "写真・動画の一覧に、送った写真が出ない");
  return page;
});

test("DM の一覧：行を右へはらうと既読・未読、左へはらうとピン留め（少しだけでは何もしない）", async () => {
  const me = user("e2e-dmrow-me");
  const people = ["e2e-dmrow-a", "e2e-dmrow-b"].map(user);
  for (const [i, p] of people.entries()) {
    await profile(p);
    await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 600 + i * 60, content: `${p.name} より`, tags: [["p", me.pk]] }, p.sk, me.pk));
  }
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  for (const p of people) await until(() => visible(page, `${p.name} より`), "届いた DM が一覧に出ない", 15_000);
  await page.evaluate(() => (window.__noroshiFeel = []));
  const row = (p) => page.getByLabel(new RegExp(`^${p.name}(、未読|。)`)).filter({ visible: true }).first();
  const unread = async (p) => {
    if ((await row(p).count()) === 0) throw new Error(`${p.name} の行が見えない（${page.url()}）`);
    return /^[^。]*、未読/.test((await row(p).getAttribute("aria-label")) ?? "");
  };
  const swipe = async (p, dx) => {
    const b = await row(p).boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x + (dx * i) / 12, y);
      await sleep(16);
    }
    await page.mouse.up();
    await sleep(500);
    if (page.url().includes("/dm/")) throw new Error(`${dx}px はらったら会話が開いた`);
  };
  const order = async () => {
    const ys = await Promise.all(people.map(async (p) => (await row(p).boundingBox())?.y ?? Infinity));
    return people.map((p, i) => [p.name, ys[i]]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  };
  // 名前（プロフィール）が届いて、行の読み上げが名前で始まるまで待つ
  for (const p of people) await until(async () => (await row(p).count()) > 0, "行の名前が出ない", 15_000);
  const before = await unread(people[0]);
  await swipe(people[0], 30);
  if ((await unread(people[0])) !== before) throw new Error("少しはらっただけで既読・未読が変わった");
  await swipe(people[0], 140);
  await until(async () => (await unread(people[0])) !== before, "右へはらっても既読・未読が変わらない", 3000);
  if (!(await page.evaluate(() => window.__noroshiFeel.includes("snap")))) throw new Error("境目を越えたときに手ごたえがない");
  await swipe(people[0], 140);
  await until(async () => (await unread(people[0])) === before, "もう一度右へはらっても元に戻らない", 3000);
  // 古いほう（a）を左へはらってピン留めすると、いちばん上に来る
  if ((await order())[0] === people[0].name) throw new Error("ピン留めの前から a が上にある（確かめにならない）");
  await swipe(people[0], -140);
  await until(async () => (await order())[0] === people[0].name, "左へはらってピン留めしても、いちばん上に来ない", 3000);
  // 押せば、いままでどおり会話が開く
  await row(people[1]).click();
  await until(() => page.url().includes(`/dm/${people[1].pk}`), "はらう動きを足したら、押しても会話が開かなくなった");
  return page;
});

test("写真の全画面：下へはらうと閉じる・少しだけなら元に戻る・上へはらっても閉じる", async () => {
  const me = user("e2e-viewer-swipe");
  const author = user("e2e-viewer-photo");
  await profile(author);
  const target = await note(author, `写真です ${BASE}/e2e/icon-192.png ${BASE}/e2e/icon-512.png`, 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  const openViewer = async () => {
    await page.getByLabel(/^画像 1\/2/).filter({ visible: true }).first().click();
    await until(() => visible(page, "1/2"), "全画面にならない");
  };
  const drag = async (dy) => {
    const vp = page.viewportSize();
    const [x, y] = [vp.width / 2, vp.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x, y + (dy * i) / 12);
      await sleep(16);
    }
    await page.mouse.up();
    await sleep(700);
  };
  await openViewer();
  await drag(50);
  if (!(await visible(page, "1/2"))) throw new Error("少し下へはらっただけで閉じた");
  await drag(220);
  await until(async () => !(await visible(page, "1/2")), "下へはらっても全画面が閉じない", 3000);
  if (!page.url().includes(`/thread/${target.id}`)) throw new Error("はらって閉じたら、下の画面まで戻った");
  await openViewer();
  await drag(-220);
  await until(async () => !(await visible(page, "1/2")), "上へはらっても全画面が閉じない", 3000);
  return page;
});

test("DM の一覧：ピン留めで上に固定・通知を切る・一覧から外す（新しいメッセージでまた出る）", async () => {
  const me = user("e2e-dmlist-me");
  const people = ["e2e-dmlist-a", "e2e-dmlist-b", "e2e-dmlist-c", "e2e-dmlist-d"].map(user);
  for (const [i, p] of people.entries()) {
    await profile(p);
    await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 600 + i * 60, content: `${p.name} から`, tags: [["p", me.pk]] }, p.sk, me.pk));
  }
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  for (const p of people) await until(() => visible(page, `${p.name} から`), "届いた DM が一覧に出ない", 15_000);
  const order = async () =>
    page.evaluate((names) => {
      const ys = names.map((n) => {
        const el = [...document.querySelectorAll("div")].find((d) => d.textContent === `${n} から` && d.offsetParent);
        return el ? el.getBoundingClientRect().top : Infinity;
      });
      return names.map((n, i) => [n, ys[i]]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    }, people.map((p) => p.name));
  // いちばん古い a をピン留めすると、いちばん上に来る
  const row = (p) => page.getByLabel(new RegExp(`^${p.name}(、未読|。)`)).filter({ visible: true }).first();
  await row(people[0]).click({ delay: 800 });
  await page.getByText("上にピン留め", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await order())[0] === people[0].name, "ピン留めした会話が、いちばん上に来ない");
  // 会話を探す
  await page.getByLabel("会話を探す", { exact: true }).fill("dmlist-c");
  await until(async () => !(await visible(page, `${people[1].name} から`)) && (await visible(page, `${people[2].name} から`)), "会話を探すと、ほかの会話が残る / 探した会話が出ない");
  await page.getByLabel("会話を探す", { exact: true }).fill("");
  // b を一覧から外す → 新しいメッセージが来たら、また出る
  await row(people[1]).click({ delay: 800 });
  await page.getByText("一覧から外す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, `${people[1].name} から`)), "一覧から外した会話が残っている");
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now(), content: "また来たよ", tags: [["p", me.pk]] }, people[1].sk, me.pk));
  await until(() => visible(page, "また来たよ"), "外した会話に新しいメッセージが来ても、一覧に戻らない", 15_000);
  return page;
});

test("はじめての人：作ったばかりのアカウントのホームに、待たずに人を探す・日本語のタイムラインへの案内が出る", async () => {
  const page = await openFresh();
  await createAccount(page, "はじめての人");
  await until(() => visible(page, "気になる人をフォローすると、ここに投稿が流れます"), "フォロー 0 人のホームに案内が出ない（読み込み中のまま）", 3000);
  await page.getByRole("button", { name: "日本語のタイムラインを見る" }).click();
  await until(async () => !(await visible(page, /まだ誰もフォローしていません/)), "「日本語のタイムラインを見る」で日本語のフィードに切り替わらない");
  return page;
});

test("投稿の見た目：はじめはシンプル（区切り線のリスト・枠のないボタン）。ハートを押すと ❤️、もう一度で取り消し、長押しで絵文字を選ぶ。設定で投稿の並べ方をカードに変えられる", async () => {
  const me = user("e2e-ui-me");
  const a = user("e2e-ui-a");
  await profile(a);
  await contacts(me, [a]);
  const n = await note(a, "シンプルな見た目の投稿", 120);
  const simple = { post: "simple", actions: "simple" };
  const page = await open(me, { prefs: { uiStyle: simple, themeMode: "light" } });
  await until(() => visible(page, "シンプルな見た目の投稿"), "投稿が出ない", 15_000);
  await until(async () => (await page.getByTestId("post-frame-flat").count()) > 0, "投稿が区切り線のリストになっていない");
  if ((await page.getByTestId("post-frame-mochi").count()) > 0) throw new Error("シンプルなのに、カードがある");
  // ボタンは枠なし（線の太さ 0）。ばねで沈む包み → 見た目
  const border = await page.evaluate(() => {
    const btn = document.querySelector('[aria-label^="返信 "]');
    const f = btn?.firstElementChild?.firstElementChild;
    return f ? parseFloat(getComputedStyle(f).borderTopWidth) : -1;
  });
  if (border !== 0) throw new Error(`シンプルのボタンに枠がある（${border}px）`);
  // ハートを押すと ❤️（設定のリアクション）を付ける。絵文字の画面は出さない
  await page.getByLabel(/^いいね \d+件。押すと/).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [n.id] })).some((e) => e.content === "+"), "ハートを押しても、いいねが送られない");
  if (await visible(page, "よく使う")) throw new Error("ハートを押したら絵文字の画面が開いた");
  // もう一度押すと取り消し
  await page.getByLabel(/^いいね \d+件、.*でリアクション済み/).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).length > 0, "もう一度押しても取り消されない");
  // 長押しで絵文字・スタンプを選ぶ
  await page.getByLabel(/^いいね \d+件/).filter({ visible: true }).first().click({ delay: 800 });
  await until(() => visible(page, "よく使う"), "長押しで絵文字の画面が開かない");
  await page.keyboard.press("Escape");
  await sleep(400);
  // 設定 → 色と投稿の見た目 → 投稿の見た目：投稿の並べ方をカードにすると、もちもちのカードになる
  await goInApp(page, "/look");
  await page.getByRole("radio", { name: "投稿の並べ方：カード" }).filter({ visible: true }).first().click();
  await goInApp(page, "/");
  await until(async () => (await page.getByTestId("post-frame-mochi").count()) > 0, "カードにしても、もちもちのカードにならない");
  // リストに戻せる
  await goInApp(page, "/look");
  await page.getByRole("radio", { name: "投稿の並べ方：区切り線のリスト" }).filter({ visible: true }).first().click();
  await goInApp(page, "/");
  await until(async () => (await page.getByTestId("post-frame-flat").count()) > 0, "区切り線のリストに戻らない");
  return page;
});

test("ワンタップのリアクション：ハートの長押しの一覧から「ワンタップで付けるもの」を 🔥 に変えると、ボタンに 🔥 が淡く出て、押すと 🔥 が付く", async () => {
  const me = user("e2e-quick-me");
  const a = user("e2e-quick-a");
  await profile(a);
  await contacts(me, [a]);
  const n = await note(a, "どのスタンプを押すか選ぶ投稿", 120);
  const simple = { post: "simple", actions: "simple" };
  const page = await open(me, { prefs: { uiStyle: simple } });
  await until(() => visible(page, "どのスタンプを押すか選ぶ投稿"), "投稿が出ない", 15_000);
  if ((await page.getByTestId("quick-reaction-glyph").count()) > 0) throw new Error("はじめ（❤️）なのに、ハートの代わりの絵が出ている");
  await page.getByLabel(/^いいね \d+件/).filter({ visible: true }).first().click({ delay: 800 });
  await until(() => visible(page, "よく使う"), "長押しで絵文字の画面が開かない");
  await page.getByRole("button", { name: /^ワンタップで付けるものを変える（いま ❤️）/ }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ワンタップで付けるリアクション"), "ワンタップで付けるものを選ぶ画面が開かない");
  await page.getByRole("button", { name: "🔥", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "これからは 🔥 をワンタップで付けます"), "変えた知らせが出ない");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs")).state.quickReaction);
  if (saved?.label !== "🔥") throw new Error(`ワンタップのリアクションが 🔥 にならない（${JSON.stringify(saved)}）`);
  await until(async () => (await page.getByTestId("quick-reaction-glyph").count()) > 0, "ボタンに 🔥 が出ない");
  if ((await query({ kinds: [7], authors: [me.pk], "#e": [n.id] })).length > 0) throw new Error("選んだだけでリアクションが送られた");
  await page.getByLabel(/^いいね \d+件。押すと 🔥 を付ける/).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [n.id] })).some((e) => e.content === "🔥"), "押しても 🔥 が付かない");
  return page;
});

test("投稿画面：道具は名前つき（写真・メンション・落書き・そのほか）で、予約などは「そのほか」の一覧。選んだものは札で出る。小さな iPhone でもはみ出さない", async () => {
  const me = user("e2e-compose-b");
  await profile(me);
  const page = await open(me, { width: 375, height: 667 });
  await goInApp(page, "/compose");
  await composeBox(page).fill("案B の投稿画面");
  for (const name of ["写真", "メンション", "落書き", "そのほか"]) if (!(await visible(page, name))) throw new Error(`道具の名前「${name}」が出ていない`);
  const send = await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().boundingBox();
  if (!send || send.x + send.width > 375) throw new Error(`375 の幅で、送るボタンがはみ出した（${JSON.stringify(send)}）`);
  // 予約は、はじめは出ていない（「そのほか」の中）
  if ((await page.getByRole("button", { name: "予約して送る", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("「そのほか」を開く前から予約の札が並んでいる");
  await openComposeMore(page);
  for (const name of ["予約して送る", "消える投稿にする", "閲覧注意を付ける", "投票を作る"])
    if ((await page.getByRole("button", { name, exact: true }).filter({ visible: true }).count()) !== 1) throw new Error(`「そのほか」に「${name}」がない`);
  // 閲覧注意を選ぶと、一覧が閉じて札が出る。「そのほか」に数が付く
  await page.getByRole("button", { name: "閲覧注意を付ける", exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await composeMoreOpen(page)), "選んでも「そのほか」が閉じない");
  await until(async () => (await page.getByRole("button", { name: "閲覧注意を付ける", exact: true }).filter({ visible: true }).count()) === 1, "選んだ閲覧注意が札で出ない");
  return page;
});

test("色と投稿の見た目：着せ替えは「いつもの」だけ（もちもちのカードとボタン）。見本を見ながら投稿の並べ方・ボタンを選べ、前に選んでいたポップの着せ替えは「いつもの」に戻る", async () => {
  const me = user("e2e-skin-me");
  const [a, b, c] = [user("e2e-skin-a"), user("e2e-skin-b"), user("e2e-skin-c")];
  await Promise.all([a, b, c].map(profile));
  await contacts(me, [a, b]);
  const n = await note(a, "着せ替えの確認の投稿", 120);
  const old = await note(c, "継がれた投稿", 600);
  await publish(b, { kind: 7, content: "+", tags: [["e", n.id], ["p", a.pk]] });
  await publish(b, { kind: 6, content: JSON.stringify(old), tags: [["e", old.id, RELAY], ["p", c.pk]] });
  // 前の版で「ポップ」を選んでいた人（2026-11-20 に消した。10-106 章）
  const page = await open(me, { prefs: { themeMode: "light", skin: "pop", skinLine: "thick", skinCard: "person" } });
  await until(() => visible(page, "着せ替えの確認の投稿"), "投稿が出ない", 15_000);
  // 返信のボタンの見た目（ばねで沈む包み → 見た目。淡くするのは見た目そのものに付けている）の線の太さ
  const face = () =>
    page.evaluate(() => {
      const btn = document.querySelector('[aria-label^="返信 "]');
      const f = btn?.firstElementChild?.firstElementChild;
      return f ? { top: parseFloat(getComputedStyle(f).borderTopWidth), bottom: parseFloat(getComputedStyle(f).borderBottomWidth) } : null;
    });
  await until(async () => (await page.getByTestId("post-frame-mochi").count()) > 0, "投稿が、もちもちのカードになっていない");
  await until(async () => {
    const f = await face();
    return !!f && f.bottom >= 3 && f.top === 0;
  }, "投稿のボタンが、もちもち（下に厚み）になっていない");
  await until(() => visible(page, /つの丘を渡ってきた/), "リポストがけむりのリレーにならない", 15_000);
  // 設定 → 見た目 → 色と投稿の見た目：上に見本。デザインを選ぶ見本の絵はもうない
  await goInApp(page, "/settings");
  await page.getByLabel("見た目の設定").click();
  await page.getByLabel(/^色と投稿の見た目/).click();
  await until(() => page.getByLabel("投稿の見た目の見本").isVisible(), "見本が出ない");
  await until(() => visible(page, "今夜は駅前でハードウェアウォレットの勉強会。セルフカストディを始めたい人はぜひ #bitcoin"), "見本の投稿が出ない");
  if ((await page.getByRole("radio", { name: /^デザイン：/ }).count()) > 0) throw new Error("消したはずのデザインの選び方が残っている");
  for (const name of ["線の太さ：太い", "カードの色：人ごとの色"]) if ((await page.getByRole("radio", { name }).count()) > 0) throw new Error(`消したはずの「${name}」が残っている`);
  // 投稿の並べ方をリストにすると、見本もリストになる
  await page.getByRole("radio", { name: "投稿の並べ方：区切り線のリスト" }).click();
  await until(async () => (await page.getByLabel("投稿の見た目の見本").getByTestId("post-frame-flat").count()) > 0, "見本が区切り線のリストにならない");
  await page.getByRole("radio", { name: "投稿の並べ方：カード" }).click();
  await until(async () => (await page.getByLabel("投稿の見た目の見本").getByTestId("post-frame-mochi").count()) > 0, "見本がカードに戻らない");
  await goInApp(page, "/");
  await until(() => visible(page, "着せ替えの確認の投稿"), "投稿が出ない", 15_000);
  // 見本の人の名前は、見本の画面を閉じたら残らない
  if (await visible(page, "ノード太郎")) throw new Error("見本の人の名前が残っている");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state);
  if (saved.skin !== "classic") throw new Error(`前に選んでいたポップの着せ替えが「いつもの」に戻らない：${JSON.stringify(saved.skin)}`);
  for (const k of ["skinLine", "skinCard"]) if (saved[k] !== undefined) throw new Error(`消した設定（${k}）が保存に残っている`);
  return page;
});

test("設定：DM を受け取るリレーを公開していない人には、おすすめを入れた形で出し、そのまま公開できる", async () => {
  const me = user("e2e-dminbox-me");
  await profile(me);
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=dmRelays`);
  await until(() => visible(page, /まだ公開していません。おすすめのリレーを入れてあります/), "DM を受け取るリレーに、おすすめが入っていない", 15_000);
  if (process.env.E2E_SHOTS) {
    await page.getByText(/まだ公開していません。おすすめのリレーを入れてあります/).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "dm-inbox-suggested.png") });
  }
  // 「署名して公開」は DM のリレーの欄のもの（リレー一覧の欄にもある）
  const group = page.getByText("まだ公開していません。おすすめのリレーを入れてあります", { exact: false }).locator("xpath=ancestor::div[.//*[text()='署名して公開']][1]");
  await group.getByText("署名して公開", { exact: true }).click();
  await until(async () => (await query({ kinds: [10050], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "relay" && t[1].startsWith(RELAY))), "おすすめの DM 用リレーが公開されない", 15_000);
  await until(async () => !(await visible(page, /まだ公開していません/)), "公開したあとも「まだ公開していません」が出ている");
  return page;
});

test("DM：パソコンでは吹き出しにマウスを乗せるとボタンが出て、相手のメッセージにスタンプを付け、写真をコピーできる", async () => {
  const me = user("e2e-dmstamp-me");
  const friend = user("e2e-dmstamp-friend");
  await profile(friend);
  const first = nip59.wrapEvent({ kind: 14, created_at: now() - 30, content: "スタンプちょうだい", tags: [["p", me.pk]] }, friend.sk, me.pk);
  await sendRaw(first);
  const target = nip59.unwrapEvent(first, me.sk);
  await sendRaw(fileWrap(friend, me.pk, fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")), "image/png"));
  const page = await open(me, { width: 1280, height: 860, prefs: { mediaServer: `${BASE}/blossom` } });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "スタンプちょうだい"), "届いた DM が出ない", 15_000);
  // 写真が出るのを待ってから（あとから写真が出ると、会話が上へずれて、マウスの下が写真の吹き出しに替わる）
  const photo = page.getByLabel(/暗号化された写真。タップで拡大/).first();
  await until(async () => (await photo.count()) > 0, "相手の写真が出ない", 15_000);
  await sleep(800);
  // マウスを乗せると、リアクション・スタンプのボタンが出る
  const bubble = page.getByLabel(/：スタンプちょうだい$/).first();
  await bubble.hover();
  // 出たボタンのうち、乗せた吹き出しのそばのもの（写真の吹き出しのボタンが残っていることがある）
  const at = await bubble.boundingBox();
  const buttons = page.getByLabel("リアクション・スタンプ・コピー");
  await buttons.first().waitFor();
  let best = null;
  for (const b of await buttons.all()) {
    const box = await b.boundingBox();
    if (!box) continue;
    const d = Math.abs(box.y + box.height / 2 - (at.y + at.height / 2));
    if (!best || d < best.d) best = { b, d };
  }
  await best.b.click();
  if (process.env.E2E_SHOTS) {
    await sleep(500);
    await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "dm-stamp-menu.png") });
  }
  await page.getByLabel(/^のろしスタンプ .+ を付ける$/).first().click();
  await until(
    async () =>
      (await rumorsFor(friend, (r) => r.kind === 7)).some(
        (r) => r.tags.some((t) => t[0] === "e" && t[1] === target.id) && r.tags.some((t) => t[0] === "emoji" && t[1].startsWith("noroshi_")),
      ),
    "相手のメッセージにスタンプ（emoji タグつきのリアクション）が付かない",
    20_000,
  );
  // 相手の写真をコピーする
  await photo.click({ delay: 700 });
  await page.getByText("画像をコピー", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "画像をコピーしました"), "画像をコピーしたと出ない");
  const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((i) => [...i.types]));
  if (!types.includes("image/png")) throw new Error(`クリップボードに画像が入っていない：${types.join(", ")}`);
  return page;
});

test("重さ：投稿を開いても、裏に隠れたホームの一覧が全部の行を描かない（Web 版で固まらない）", async () => {
  const me = user("e2e-hidden-me");
  const people = Array.from({ length: 10 }, (_, i) => user(`e2e-hidden-${i}`));
  for (const p of people) await profile(p);
  await contacts(me, people);
  for (let i = 0; i < 120; i++) await note(people[i % 10], `隠れた一覧 ${i} の本文`, 3000 - i * 10);
  const page = await open(me);
  await until(() => visible(page, /^隠れた一覧 \d+ の本文$/), "投稿が出ない", 15_000);
  await sleep(2500);
  const count = () => page.evaluate(() => document.getElementsByTagName("*").length);
  const home = await count();
  await page.getByText(/^隠れた一覧 \d+ の本文$/).filter({ visible: true }).first().click();
  await until(() => page.url().includes("/thread/"), "投稿が開かない");
  await sleep(2000);
  const thread = await count();
  if (thread > home * 1.6) throw new Error(`投稿を開くと、裏のホームが全部の行を描いている（部品 ${home} → ${thread}）`);
  // 戻るとホームの一覧がそのまま出る
  await page.goBack();
  await until(() => visible(page, /^隠れた一覧 \d+ の本文$/), "戻ったホームに投稿が出ない", 10_000);
  return page;
});

test("DM：画像は暗号化してから置き、相手は鍵で開ける（NIP-17 kind 15）", async () => {
  const me = user("e2e-dmimg-me");
  const peer = user("e2e-dmimg-peer");
  await profile(peer);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await sleep(1000);
  const file = path.join(ROOT, "assets/icon/icon-192.png");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真・動画を送る（暗号化）").click()]);
  await chooser.setFiles(file);
  // 選んだ写真は、まず送る前の欄に置く（まだ送らない）
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "選んだ写真が送る前の欄に置かれない", 5000);
  await sleep(1500);
  if ((await rumorsFor(peer, (r) => r.kind === 15)).length > 0) throw new Error("選んだだけで、写真が送られた");
  if ((await page.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0) throw new Error("選んだだけで、写真の吹き出しが出た");
  // 外す・足すができる
  const [chooser2] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真・動画を足す").click()]);
  await chooser2.setFiles(file);
  await until(async () => (await page.getByLabel("送る前の写真・動画 2 個").filter({ visible: true }).count()) > 0, "足した写真が送る前の欄に並ばない");
  await page.getByLabel("2 つ目の写真を外す").click();
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "× で写真を外せない");
  // ひとことを添えて送信を押すと、写真を送ってから文を送る
  await page.getByLabel("メッセージ", { exact: true }).fill("写真を送ります");
  await page.getByLabel("送信", { exact: true }).click();
  // 押したらすぐ、写真の吹き出しが出て、送る前の欄は空になる（アップロードが終わるのを待たない）
  await until(async () => (await page.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0, "送信を押しても写真が吹き出しに出ない", 5000);
  if ((await page.getByLabel(/送る前の写真・動画/).filter({ visible: true }).count()) > 0) throw new Error("送ったあとも送る前の欄に写真が残っている");
  let rumor;
  await until(
    async () => {
      rumor = (await rumorsFor(peer, (r) => r.kind === 15))[0];
      return !!rumor;
    },
    "暗号化した画像（kind 15）が相手に届かない",
    20_000,
  );
  const tag = (n) => rumor.tags.find((t) => t[0] === n)?.[1];
  if (tag("encryption-algorithm") !== "aes-gcm") throw new Error("暗号化の方式が aes-gcm でない");
  const stored = blobs.get(tag("x"));
  if (!stored) throw new Error("暗号化した画像がサーバーにない");
  const plain = gcm(hexToBytes(tag("decryption-key")), hexToBytes(tag("decryption-nonce"))).decrypt(new Uint8Array(stored));
  if (Buffer.compare(Buffer.from(plain), fs.readFileSync(file)) !== 0) throw new Error("相手の鍵で開いた画像が、元の画像と違う");
  if (Buffer.compare(Buffer.from(stored), fs.readFileSync(file)) === 0) throw new Error("サーバーに暗号化していない画像が置かれている");
  await until(async () => (await rumorsFor(peer, (r) => r.kind === 14 && r.content === "写真を送ります")).length > 0, "写真に添えたひとことが届かない", 15_000);
  if ((await rumorsFor(peer, (r) => r.kind === 15)).length !== 1) throw new Error("外した写真まで送られた");
  return page;
});

/** ほかのアプリ（Amethyst など）と同じ形の、暗号化したファイルの DM（kind 15）を作る。鍵 32 バイト・nonce 16 バイト */
function fileWrap(sender, recipientPk, plain, mime, { badHash = false } = {}) {
  const key = generateSecretKey();
  const nonce = generateSecretKey().slice(0, 16);
  const cipher = gcm(key, nonce).encrypt(new Uint8Array(plain));
  const hash = bytesToHex(sha256(cipher));
  blobs.set(hash, Buffer.from(cipher));
  const tags = [
    ["p", recipientPk],
    ["file-type", mime],
    ["encryption-algorithm", "aes-gcm"],
    ["decryption-key", bytesToHex(key)],
    ["decryption-nonce", bytesToHex(nonce)],
    // 元のファイルのハッシュを x に書くアプリもある（それでも開ける）
    ["x", badHash ? bytesToHex(sha256(new Uint8Array(plain))) : hash],
    ["size", String(cipher.length)],
    ["dim", "192x192"],
  ];
  return nip59.wrapEvent({ kind: 15, created_at: now(), content: `${BASE}/blossom/${hash}`, tags }, sender.sk, recipientPk);
}

test("DM：ほかのアプリから届いた暗号化された写真（kind 15）を復号して出し、開き直しても出る", async () => {
  const me = user("e2e-dmfile-me");
  const friend = user("e2e-dmfile-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 5, content: "写真を送ります", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await sendRaw(fileWrap(friend, me.pk, fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")), "image/png", { badHash: true }));
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  await until(() => visible(page, "📷 写真"), "一覧の最後のメッセージに「写真」と出ない", 15_000);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "写真を送ります"), "文の DM が出ない", 10_000);
  const blobImages = () => page.locator('img[src^="blob:"]').filter({ visible: true }).count();
  await until(async () => (await blobImages()) > 0, "暗号化された写真を復号して出していない（x が元のファイルのハッシュでも開けるはず）", 15_000);
  await page.reload();
  await until(async () => (await blobImages()) > 0, "開き直すと写真が出ない", 20_000);
  return page;
});

test("DM：暗号化された動画は、押すと復号してその場で再生する（再生できない中身なら、黒い枠にせずわけを出す）", async () => {
  const me = user("e2e-dmvideo-me");
  const friend = user("e2e-dmvideo-friend");
  await profile(friend);
  // 中身は本物の動画でなくてよい（復号して <video> に渡すところまでを見る）
  await sendRaw(fileWrap(friend, me.pk, Buffer.from("not really a video, but encrypted like one"), "video/mp4"));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(async () => (await page.getByLabel(/暗号化された動画/).filter({ visible: true }).count()) > 0, "動画の吹き出しが出ない", 15_000);
  if ((await page.locator('video[src^="blob:"]').count()) > 0) throw new Error("押す前から動画を読んでいる");
  await page.getByLabel(/暗号化された動画/).filter({ visible: true }).first().click();
  // 復号したものを動画の部品に渡す（中身が動画でないので、すぐ「再生できない」に替わることがある）
  await until(
    async () => (await page.locator('video[src^="blob:"]').count()) > 0 || (await visible(page, "再生できない形式の動画です")),
    "押しても、復号した動画を再生しない",
    10_000,
  );
  await until(() => visible(page, "再生できない形式の動画です"), "再生できない中身なのに、黒い枠のままわけを出さない", 10_000);
  return page;
});

test("DM：ほかのアプリのカスタム絵文字は絵で出し、本文の動画の URL はその場で再生できる", async () => {
  const me = user("e2e-dmemoji-me");
  const friend = user("e2e-dmemoji-friend");
  await profile(friend);
  await sendRaw(
    nip59.wrapEvent(
      { kind: 14, created_at: now() - 10, content: "きらきら :e2e_star:", tags: [["p", me.pk], ["emoji", "e2e_star", `${BASE}/e2e/icon-192.png`]] },
      friend.sk,
      me.pk,
    ),
  );
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now(), content: `動画です ${BASE}/e2e/clip.mp4`, tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "きらきら"), "絵文字の DM が出ない", 15_000);
  if (await visible(page, ":e2e_star:")) throw new Error("カスタム絵文字が文字のまま");
  await until(async () => (await page.getByLabel("動画を再生").filter({ visible: true }).count()) > 0, "本文の動画の URL に再生ボタンが出ない", 5000);
  return page;
});

test("予約送信：時刻を決めた投稿は、その時刻になってから上がる", async () => {
  const me = user("e2e-sched-me");
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("予約した投稿です");
  await composeTool(page, "予約して送る");
  await page.getByText("この時刻に予約").click();
  await until(() => visible(page, /に予約/), "予約の時刻が投稿画面に出ない");
  await page.getByText("予約する", { exact: true }).filter({ visible: true }).last().click();
  await sleep(2500);
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "予約した投稿です")) throw new Error("時刻より前に上がってしまった");
  await page.goto(`${BASE}/scheduled`);
  await until(() => visible(page, "予約した投稿です"), "予約の一覧に出ない");
  // 時計を 1 時間 10 分進める（見張りは 20 秒ごと）
  await page.clock.setSystemTime(Date.now() + 70 * 60_000);
  await until(
    async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "予約した投稿です"),
    "時刻を過ぎても予約した投稿が上がらない",
    40_000,
  );
  await until(() => visible(page, "予約はありません"), "送ったあとも予約の一覧に残っている");
  return page;
});

test("タイムカプセル：封をした DM は、選んだ日に相手へ届く", async () => {
  const me = user("e2e-capsule-me");
  const peer = user("e2e-capsule-peer");
  await profile(peer);
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await sleep(1000);
  await page.getByLabel("メッセージ", { exact: true }).fill("一か月後のあなたへ");
  await page.getByLabel("そのほかの道具").click();
  await page.getByText("あとで送る（予約・タイムカプセル）", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("タイムカプセル", { exact: true }).filter({ visible: true }).click();
  await page.getByText("この日に届ける").click();
  await until(() => visible(page, /予約 1 件/), "会話の下に予約が出ない");
  await sleep(2500);
  if ((await rumorsFor(peer, (r) => r.content === "一か月後のあなたへ")).length > 0) throw new Error("選んだ日より前に届いてしまった");
  await page.clock.setSystemTime(Date.now() + 31 * 86400_000);
  await until(async () => (await rumorsFor(peer, (r) => r.content === "一か月後のあなたへ")).length > 0, "選んだ日を過ぎても届かない", 40_000);
  const [r] = await rumorsFor(peer, (x) => x.content === "一か月後のあなたへ");
  if (r.created_at < now() + 29 * 86400) throw new Error("中身の時刻が、選んだ日になっていない");
  return page;
});

test("投票（NIP-88）：投票を作れて、届いた投票に答えられる", async () => {
  const me = user("e2e-poll-me");
  const page = await open(me);
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("好きな時間は？");
  await composeTool(page, "投票を作る");
  await page.getByLabel("選択肢 1", { exact: true }).fill("朝");
  await page.getByLabel("選択肢 2", { exact: true }).fill("夜");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(
    async () =>
      (await query({ kinds: [1068], authors: [me.pk] })).some(
        (e) => e.content === "好きな時間は？" && e.tags.filter((t) => t[0] === "option").map((t) => t[2]).join() === "朝,夜",
      ),
    "投票（kind 1068）が選択肢つきで上がらない",
    15_000,
  );
  const friend = user("e2e-poll-friend");
  await profile(friend);
  const poll = await publish(friend, {
    kind: 1068,
    content: "どっちが好き？",
    tags: [["option", "x", "いぬ"], ["option", "y", "ねこ"], ["polltype", "singlechoice"], ["endsAt", String(now() + 3600)]],
  });
  await page.goto(`${BASE}/thread/${poll.id}`);
  await until(() => visible(page, "ねこ"), "投票の選択肢が出ない", 15_000);
  await page.getByLabel(/^ねこ/).first().click();
  await until(
    async () => (await query({ kinds: [1018], authors: [me.pk] })).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === poll.id) && r.tags.some((t) => t[0] === "response" && t[1] === "y")),
    "投票の答え（kind 1018）が上がらない",
    15_000,
  );
  await until(() => visible(page, "1 人が投票"), "答えたあと、数が出ない");
  return page;
});

test("コミュニティ（NIP-72）：作って、届いた投稿を承認でき、ほかのコミュニティにも投稿できる", async () => {
  const me = user("e2e-comm-me");
  const page = await open(me);
  await page.goto(`${BASE}/community-new`);
  await page.getByLabel("コミュニティの名前").fill("のろしの丘");
  await page.getByLabel("コミュニティの説明").fill("テストの集まり");
  await page.getByText("作る", { exact: true }).filter({ visible: true }).last().click();
  let def;
  await until(async () => {
    def = (await query({ kinds: [34550], authors: [me.pk] }))[0];
    return !!def;
  }, "コミュニティの定義（kind 34550）が上がらない", 15_000);
  const coord = `34550:${me.pk}:${def.tags.find((t) => t[0] === "d")[1]}`;
  await until(async () => (await query({ kinds: [10004], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord)), "作ったコミュニティが参加一覧（kind 10004）に入らない", 15_000);
  // ほかの人の投稿（kind 1111）が届く → 承認待ちから承認する
  const member = user("e2e-comm-member");
  await profile(member);
  const post = await publish(member, { kind: 1111, content: "はじめて投稿します", tags: [["A", coord, ""], ["a", coord, ""], ["K", "34550"], ["k", "34550"], ["P", me.pk], ["p", me.pk]] });
  await until(() => visible(page, "承認待ち"), "モデレーターに「承認待ち」が出ない", 15_000);
  await page.getByText("承認待ち", { exact: true }).click();
  await until(() => visible(page, "はじめて投稿します"), "承認待ちに投稿が出ない", 15_000);
  await page.getByText("承認する", { exact: true }).first().click();
  await until(async () => (await query({ kinds: [4550], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === post.id)), "承認（kind 4550）が上がらない", 15_000);
  await page.getByText("承認済み", { exact: true }).click();
  await until(() => visible(page, "はじめて投稿します"), "承認した投稿が「承認済み」に出ない", 15_000);
  // ほかの人のコミュニティに投稿する
  const owner = user("e2e-comm-owner");
  await profile(owner);
  await publish(owner, { kind: 34550, content: "", tags: [["d", "other"], ["name", "よその丘"], ["description", "x"], ["p", owner.pk, "", "moderator"]] });
  await page.goto(`${BASE}/community/${nip19.naddrEncode({ kind: 34550, pubkey: owner.pk, identifier: "other" })}`);
  await until(() => visible(page, "よその丘"), "コミュニティが開けない", 15_000);
  await page.getByText("ここに投稿", { exact: true }).click();
  await page.locator("textarea").first().fill("よその丘へ");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(
    async () => (await query({ kinds: [1111], authors: [me.pk] })).some((e) => e.content === "よその丘へ" && e.tags.some((t) => t[0] === "A" && t[1] === `34550:${owner.pk}:other`)),
    "コミュニティへの投稿（kind 1111、A タグ）が上がらない",
    15_000,
  );
  return page;
});

test("消える投稿（NIP-40）：時刻を過ぎた投稿は出さず、投稿画面から消える投稿を上げられる", async () => {
  const me = user("e2e-exp-me");
  const friend = user("e2e-exp-friend");
  await profile(friend);
  await publish(friend, { kind: 1, content: "もう消えた投稿", tags: [["t", "e2eexpire"], ["expiration", String(now() - 60)]] });
  await publish(friend, { kind: 1, content: "まだ消えない投稿", tags: [["t", "e2eexpire"], ["expiration", String(now() + 7200)]] });
  const page = await open(me);
  await page.goto(`${BASE}/tag/e2eexpire`);
  await until(() => visible(page, "まだ消えない投稿"), "消える前の投稿が出ない", 15_000);
  await until(() => visible(page, /で消える$/), "消える時刻が出ない");
  if (await visible(page, "もう消えた投稿")) throw new Error("時刻を過ぎた投稿が出ている");
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("一時間で消える");
  await composeTool(page, "消える投稿にする");
  await page.getByText("1 時間で消える", { exact: true }).click();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(
    async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "一時間で消える" && Number(e.tags.find((t) => t[0] === "expiration")?.[1]) > now() + 3000),
    "消える投稿に expiration タグが付かない",
    15_000,
  );
  return page;
});

test("下書き：閉じた投稿は下書きに残り、開くと続きを書ける。書き直しは元の投稿を消す", async () => {
  const me = user("e2e-draft-me");
  const page = await open(me);
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("あとで書く下書き");
  await sleep(700);
  await page.getByLabel("閉じる", { exact: true }).filter({ visible: true }).first().click(); // 投稿画面はシートなので、左上は「×」（閉じる）
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "あとで書く下書き"), "下書きの一覧に出ない");
  await page.getByText("あとで書く下書き").click();
  await until(async () => (await page.locator("textarea").first().inputValue()) === "あとで書く下書き", "下書きを開いても文が戻らない");
  // 書き直し
  const old = await note(me, "まちがえた投稿");
  await page.goto(`${BASE}/thread/${old.id}`);
  await until(() => visible(page, "まちがえた投稿"), "投稿が開けない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("書き直す", { exact: true }).click();
  await until(async () => (await page.locator("textarea").first().inputValue()) === "まちがえた投稿", "書き直すときに元の文が入らない", 10_000);
  await page.locator("textarea").first().fill("なおした投稿");
  // 初めは「編集として出す」（kind 1010）なので、元の投稿を消す出し方を選ぶ
  await page.getByRole("radio", { name: "書き直しの出し方：消して出し直す" }).click();
  await page.getByText("書き直す", { exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "なおした投稿"), "書き直した投稿が上がらない", 15_000);
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === old.id)), "書き直したのに、元の投稿の削除（kind 5）が出ない", 15_000);
  return page;
});

test("ハッシュタグのフォロー（kind 10015）", async () => {
  const me = user("e2e-follow-me");
  await contacts(me, []);
  const page = await open(me);
  await page.goto(`${BASE}/tag/noroshie2e`);
  await page.getByLabel("#noroshie2e をフォロー").click();
  await until(async () => (await query({ kinds: [10015], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "t" && t[1] === "noroshie2e")), "タグのフォロー（kind 10015）が上がらない", 15_000);
  // フォローしたタグのフィードは、＋ の「ホームのフィード」から足す
  await page.goto(`${BASE}/home-feeds`);
  await until(async () => (await page.getByLabel("タグ をホームに足す", { exact: true }).count()) > 0, "足せるフィードに「タグ」が出ない", 15_000);
  await page.getByLabel("タグ をホームに足す", { exact: true }).click();
  await page.goto(`${BASE}/`);
  await until(async () => (await page.getByRole("tab", { name: "タグ", exact: true }).count()) > 0, "ホームに「タグ」が出ない", 15_000);
  return page;
});

test("イベントの予定（NIP-52）に返事でき、ライブ配信（NIP-53）が出る", async () => {
  const me = user("e2e-cal-me");
  const host = user("e2e-cal-host");
  await profile(host);
  await contacts(me, [host]);
  const start = now() + 86400;
  await publish(host, { kind: 31923, content: "みんなで焚き火", tags: [["d", "camp"], ["title", "焚き火の夜"], ["start", String(start)], ["end", String(start + 7200)], ["location", "河原"]] });
  await publish(host, { kind: 30311, content: "", tags: [["d", "stream1"], ["title", "のろし配信"], ["status", "live"], ["streaming", "https://example.com/live.m3u8"]] });
  const page = await open(me);
  await page.goto(`${BASE}/events`);
  await until(() => visible(page, "焚き火の夜"), "予定が「イベント」に出ない", 15_000);
  await page.getByLabel("参加と返事する").first().click();
  await until(
    async () => (await query({ kinds: [31925], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "status" && t[1] === "accepted") && e.tags.some((t) => t[0] === "a" && t[1] === `31923:${host.pk}:camp`)),
    "参加の返事（kind 31925）が上がらない",
    15_000,
  );
  await page.goto(`${BASE}/live`);
  await until(() => visible(page, "のろし配信"), "ライブ配信が出ない", 15_000);
  await until(() => visible(page, "ライブ中"), "ライブ中の印が出ない");
  return page;
});

test("けむり（ストーリー）：フォローの人の Kemuri がホームに並び、自分も上げられる。親しい友達だけの Kemuri は封をして届く", async () => {
  const me = user("e2e-story-me");
  const friend = user("e2e-story-friend");
  const close = user("e2e-story-close");
  await profile(friend);
  await profile(close);
  await contacts(me, [friend, close]);
  const story = (text) => ({ kind: 20, content: text, created_at: now(), tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  await publish(friend, story("朝の焚き火"));
  // close から me へ：親しい友達だけの Kemuri（kind 20 の rumor を封をして）
  await sendRaw(nip59.wrapEvent({ ...story("ないしょの夕焼け"), tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] }, close.sk, me.pk));
  const page = await open(me);
  await until(async () => (await page.getByLabel(/^e2e-story-friend の Kemuri 1 件（まだ見ていない）/).count()) > 0, "フォローの人の Kemuri がホームに出ない", 15_000);
  await until(async () => (await page.getByLabel(/^e2e-story-close の Kemuri 1 件.*親しい友達だけ/).count()) > 0, "親しい友達だけの Kemuri がホームに出ない", 15_000);
  await page.getByLabel(/^e2e-story-friend の Kemuri/).first().click();
  await until(() => visible(page, "朝の焚き火"), "けむりを開いても中身が出ない");
  // みんなの Kemuri へのコメントは、だれでも読める公開のコメント（NIP-22 kind 1111）
  await page.getByLabel("Kemuri にコメント").fill("いいね");
  await page.getByLabel("コメントを送る").click();
  await until(
    async () => (await query({ kinds: [1111], authors: [me.pk] })).some((e) => e.content === "いいね" && e.tags.some((t) => t[0] === "E") && e.tags.some((t) => t[0] === "K" && t[1] === "20") && e.tags.some((t) => t[0] === "P" && t[1] === friend.pk)),
    "みんなの Kemuri へのコメント（kind 1111）が上がらない",
    20_000,
  );
  await page.goto(BASE);
  await until(async () => (await page.getByLabel(/^e2e-story-friend の Kemuri 1 件$/).count()) > 0, "見たけむりが「見た」にならない", 15_000);
  // 自分の Kemuri（みんなに）
  await page.goto(`${BASE}/story-new`);
  await page.getByLabel("Kemuri のひとこと").fill("はじめての Kemuri");
  await page.getByRole("button", { name: "Kemuri を上げる", exact: true }).click();
  await until(
    async () =>
      (await query({ kinds: [20], authors: [me.pk] })).some(
        (e) => e.content === "はじめての Kemuri" && e.tags.some((t) => t[0] === "t" && t[1] === "noroshi-story") && e.tags.some((t) => t[0] === "expiration" && Number(t[1]) > now()),
      ),
    "自分の Kemuri（kind 20、24 時間で消える）が上がらない",
    15_000,
  );
  // 親しい友達を選んで、親しい友達だけの Kemuri
  await page.goto(`${BASE}/close-friends`);
  await page.getByLabel("名前でさがす").fill("e2e-story-close");
  await page.getByLabel("親しい友達に入れる").first().click();
  await until(async () => (await page.getByLabel("親しい友達から外す").count()) > 0, "親しい友達に入らない");
  const list = (await query({ kinds: [30000], authors: [me.pk], "#d": ["noroshi-close-friends"] }))[0];
  if (!list) throw new Error("親しい友達の一覧（kind 30000）が上がらない");
  if (JSON.stringify(list).includes(close.pk)) throw new Error("親しい友達の一覧が暗号化されていない");
  await page.goto(`${BASE}/story-new`);
  await page.getByLabel("Kemuri のひとこと").fill("友達だけに");
  await page.getByRole("radio", { name: /親しい友達だけ（1 人）/ }).click();
  await page.getByRole("button", { name: "Kemuri を上げる", exact: true }).click();
  await until(async () => (await rumorsFor(close, (r) => r.kind === 20 && r.content === "友達だけに")).length > 0, "親しい友達だけの Kemuri が封をして届かない", 20_000);
  if ((await query({ kinds: [20], authors: [me.pk] })).some((e) => e.content === "友達だけに")) throw new Error("親しい友達だけの Kemuri が、みんなに見える形で上がっている");
  if ((await rumorsFor(friend, (r) => r.kind === 20)).length > 0) throw new Error("親しい友達でない人にも届いている");
  return page;
});

test("会話マップ・見つける（フォローのフォロー）", async () => {
  const me = user("e2e-cmap-me");
  const a = user("e2e-cmap-a");
  const b = user("e2e-cmap-b");
  const star = user("e2e-cmap-star");
  for (const u of [a, b, star]) await profile(u);
  await contacts(me, [a, b]);
  // a と b が star をフォローしている → 見つけるに star が出る
  await contacts(a, [star, b]);
  await contacts(b, [star]);
  await publish(star, { kind: 1, content: "星の人の投稿です", tags: [] });
  // 会話：a の投稿に b が返信、それに a が返信
  const root = await publish(a, { kind: 1, content: "会話の根っこ", tags: [] });
  const r1 = await publish(b, { kind: 1, content: "枝その一", tags: [["e", root.id, "", "root"], ["p", a.pk]] });
  await publish(a, { kind: 1, content: "枝その二", tags: [["e", root.id, "", "root"], ["e", r1.id, "", "reply"], ["p", b.pk]] });
  await publish(me, { kind: 1, content: "別の枝", tags: [["e", root.id, "", "root"], ["p", a.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/thread/${root.id}`);
  await page.getByLabel("会話マップで見る").click();
  await until(() => visible(page, /4 の発言 · 3 人/), "会話マップに発言の数と人数が出ない", 15_000);
  await page.getByLabel(/^e2e-cmap-b：枝その一/).click();
  await until(() => visible(page, "枝その一"), "会話マップの枝を押しても、その投稿が開かない");
  // 見つける
  await page.goto(`${BASE}/discover`);
  await until(() => visible(page, "e2e-cmap-star"), "フォローのフォローが「見つける」に出ない", 15_000);
  await until(() => visible(page, /がフォロー$/), "おすすめのわけ（だれがフォローしているか）が出ない");
  await page.getByRole("tab", { name: "その人たちの投稿" }).click();
  await until(() => visible(page, "星の人の投稿です"), "見つけた人の投稿が出ない", 15_000);
  return page;
});

test("リレーのグループ（NIP-29）：部屋をさがして入り、発言でき、ほかの人の発言が届く", async () => {
  const me = user("e2e-g29-me");
  const host = user("e2e-g29-relay");
  const friend = user("e2e-g29-friend");
  await profile(friend);
  // 部屋の情報（本当はリレーが署名する。テスト用リレーは同じパソコンのものなので、だれの署名でも読む）
  await publish(host, { kind: 39000, content: "", tags: [["d", "bonfire"], ["name", "焚き火部屋"], ["about", "のんびり話す部屋"], ["public"], ["open"]] });
  await publish(host, { kind: 39002, content: "", tags: [["d", "bonfire"], ["p", friend.pk]] });
  await publish(friend, { kind: 9, content: "ようこそ焚き火部屋へ", tags: [["h", "bonfire"]] });
  const page = await open(me);
  await page.goto(`${BASE}/groups`);
  await until(() => visible(page, "焚き火部屋"), "部屋の一覧に部屋が出ない", 15_000);
  await page.getByLabel("部屋 焚き火部屋").click();
  await until(() => visible(page, "ようこそ焚き火部屋へ"), "部屋の発言が出ない", 15_000);
  // 参加は申請（kind 9021）。書けるのは、リレーがメンバーの一覧（39002）に入れてから
  if ((await page.getByLabel("部屋に書く").count()) > 0) throw new Error("参加する前から書ける");
  await page.getByRole("button", { name: "参加を申請", exact: true }).click();
  await until(async () => (await query({ kinds: [9021], authors: [me.pk], "#h": ["bonfire"] })).length > 0, "参加の申請（kind 9021）が届かない", 15_000);
  await until(
    async () => (await query({ kinds: [10009], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "group" && t[1] === "bonfire")),
    "自分の部屋の一覧（kind 10009）に入らない",
    15_000,
  );
  // リレーが申請を受け入れた形（メンバーの一覧に自分が入る）
  await publish(host, { kind: 39002, content: "", created_at: now() + 1, tags: [["d", "bonfire"], ["p", friend.pk], ["p", me.pk]] });
  await until(async () => (await page.getByLabel("部屋に書く").count()) > 0, "メンバーになっても書く欄が出ない", 15_000);
  await page.getByLabel("部屋に書く").fill("こんばんは");
  await page.getByLabel("発言する").click();
  await until(async () => (await query({ kinds: [9], authors: [me.pk], "#h": ["bonfire"] })).some((e) => e.content === "こんばんは" && e.tags.some((t) => t[0] === "previous")), "発言（kind 9、h と previous）が届かない", 15_000);
  await until(() => visible(page, "こんばんは"), "自分の発言が部屋に出ない");
  await publish(friend, { kind: 9, content: "いらっしゃい", tags: [["h", "bonfire"]] });
  await until(() => visible(page, "いらっしゃい"), "ほかの人の新しい発言が届かない", 15_000);
  await page.goto(`${BASE}/groups`);
  await until(async () => (await page.getByText("入っている部屋").count()) > 0, "入っている部屋が出ない", 15_000);
  return page;
});

test("ホームの上：けむりの列が先頭にあり、フィードは少なく始まって ＋ から足せる", async () => {
  const me = user("e2e-home-top");
  const friend = user("e2e-home-top-f");
  await profile(friend);
  await contacts(me, [friend]);
  await publish(friend, { kind: 20, content: "丘の上から", created_at: now(), tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  const page = await open(me);
  await until(async () => (await page.getByLabel(/^e2e-home-top-f の Kemuri 1 件（まだ見ていない）/).count()) > 0, "けむりの列にフォローの人が出ない", 15_000);
  if ((await page.getByLabel("新しい Kemuri を上げる").count()) === 0) throw new Error("自分の ＋（新しいけむり）がない");
  // けむりの列が、フィードの切り替えより上にある
  const ring = await page.getByLabel(/^e2e-home-top-f の Kemuri/).first().boundingBox();
  const chip = await page.getByRole("tab", { name: "フォロー", exact: true }).first().boundingBox();
  if (!ring || !chip || ring.y > chip.y) throw new Error("けむりの列がフィードの切り替えより上にない");
  // 初めは「フォロー・ハイライト・日本語」だけ。トレンドは ＋ から足す
  if ((await page.getByRole("tab", { name: "トレンド", exact: true }).count()) > 0) throw new Error("初めからトレンドが出ている（多すぎる）");
  await page.getByLabel("フィードを足す・並べ替える").click();
  await page.getByLabel("トレンド をホームに足す").click();
  await page.goto(BASE);
  await until(async () => (await page.getByRole("tab", { name: "トレンド", exact: true }).count()) > 0, "足したトレンドがホームに出ない");
  return page;
});

test("けむりを見る：1 人の Kemuri が終わると、次の人の Kemuri へ進む", async () => {
  const me = user("e2e-story-next");
  const a = user("e2e-story-next-a");
  const b = user("e2e-story-next-b");
  await profile(a);
  await profile(b);
  await contacts(me, [a, b]);
  const story = (text, ago) => ({ kind: 20, content: text, created_at: now() - ago, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  await publish(a, story("A の朝ごはん", 60));
  await publish(b, story("B の夕焼け", 120));
  const page = await open(me);
  await until(async () => (await page.getByLabel(/^e2e-story-next-[ab] の Kemuri/).count()) >= 2, "けむりの列に 2 人が出ない", 15_000);
  // 列のいちばん左の人を開き、右を押して次の人へ
  await page.getByLabel(/^e2e-story-next-[ab] の Kemuri/).first().click();
  const first = (await visible(page, "A の朝ごはん")) ? "A の朝ごはん" : "B の夕焼け";
  const second = first === "A の朝ごはん" ? "B の夕焼け" : "A の朝ごはん";
  await until(() => visible(page, first), "けむりを開いても中身が出ない");
  await page.getByLabel("次の Kemuri").click();
  await until(() => visible(page, second), "次の人の Kemuri へ進まない");
  return page;
});

test("Kemuri：ほかの人の Kemuri を、自分の Kemuri に載せられる（元の人の名前つき・元が消えても見える）", async () => {
  const me = user("e2e-reshare-me");
  const friend = user("e2e-reshare-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const original = await publish(friend, { kind: 20, content: "丘の上の朝焼け", created_at: now() - 60, tags: [["t", "noroshi-story"], ["noroshi-bg", "dusk"], ["expiration", String(now() + 86400)]] });
  const page = await open(me);
  await page.getByLabel(/^e2e-reshare-friend の Kemuri/).first().click({ timeout: 15_000 });
  await until(() => visible(page, "丘の上の朝焼け"), "Kemuri を開いても中身が出ない");
  await page.getByLabel("自分の Kemuri に載せる").first().click();
  await until(async () => (await page.getByLabel(/^載せる Kemuri の見本/).count()) > 0, "載せる画面が開かない");
  await page.getByLabel("載せるときのひとこと").fill("すてきな空");
  await page.getByRole("button", { name: "自分の Kemuri に載せる" }).filter({ visible: true }).last().click();
  let mine;
  await until(
    async () => {
      mine = (await query({ kinds: [20], authors: [me.pk] })).find((e) => e.content === "すてきな空");
      return !!mine;
    },
    "載せた Kemuri が上がらない",
    15_000,
  );
  const tag = (n) => mine.tags.find((t) => t[0] === n);
  if (tag("noroshi-from")?.[1] !== friend.pk) throw new Error("載せた Kemuri に元の人が入っていない");
  if (tag("noroshi-from-text")?.[1] !== "丘の上の朝焼け") throw new Error("文字だけの元の文が写されていない（元が消えると見えなくなる）");
  if (tag("q")?.[1] !== original.id || tag("q")?.[3] !== friend.pk) throw new Error("q タグで元の Kemuri を指していない");
  if (tag("noroshi-bg")?.[1] !== "dusk") throw new Error("元の地の色が写されていない");
  // 自分の Kemuri を開くと、元の人の名前のついたカードで出る
  await page.goto(BASE);
  await page.getByLabel(/^あなた の Kemuri 1 件/).first().click({ timeout: 15_000 });
  await until(async () => (await page.getByLabel(/^e2e-reshare-friend の Kemuri を載せたもの：すてきな空/).count()) > 0, "載せた Kemuri が、元の人のカードで出ない");
  await until(() => visible(page, "丘の上の朝焼け"), "載せた Kemuri に元の文が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "reshare.png") });
  return page;
});

test("Kemuri：載せたものに書かれた元の人は、元の Kemuri を確かめられないときは名前もアイコンも出さない", async () => {
  const me = user("e2e-reshare-forge-me");
  const forger = user("e2e-reshare-forger");
  const victim = user("e2e-reshare-victim");
  await profile(forger);
  await profile(victim);
  await contacts(me, [forger]);
  // 元の Kemuri はないのに、victim のものとして作り話を載せる
  await publish(forger, {
    kind: 20,
    content: "みてこれ",
    created_at: now() - 60,
    tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)], ["q", "ab".repeat(32), "", victim.pk], ["noroshi-from", victim.pk], ["noroshi-from-text", "ニセのひとこと"]],
  });
  const page = await open(me);
  await page.getByLabel(/^e2e-reshare-forger の Kemuri/).first().click({ timeout: 15_000 });
  await until(async () => (await page.getByLabel(/^元を確かめられない Kemuri を載せたもの：みてこれ/).count()) > 0, "確かめられない元が、そのとわかる形で出ない", 20_000);
  if ((await page.getByLabel(/e2e-reshare-victim の Kemuri を載せたもの/).count()) > 0) throw new Error("確かめていない元の人の名前で出ている");
  return page;
});

test("NIP-29：知らないリレーの部屋のリンクは、つなぐ前に聞く", async () => {
  const me = user("e2e-group-gate-me");
  const page = await open(me);
  await page.goto(`${BASE}/group/room1?relay=${encodeURIComponent("wss://relay.unknown-group.example")}`);
  await until(() => visible(page, "知らないリレーの部屋"), "知らないリレーの部屋を、聞かずに開いた");
  if (!(await visible(page, "relay.unknown-group.example"))) throw new Error("どのリレーにつなぐのかを出していない");
  await page.getByRole("button", { name: "つないで開く" }).click();
  await until(async () => !(await visible(page, "知らないリレーの部屋")), "「つないで開く」を押しても部屋に進まない");
  return page;
});

test("けむりを上げる：選んだ人だけに封をして届け、地の色・文字の大きさ・消えるまでの時間・投稿の紹介が付き、記録に残る", async () => {
  const me = user("e2e-story-pick-me");
  const a = user("e2e-story-pick-a");
  const b = user("e2e-story-pick-b");
  const c = user("e2e-story-pick-c");
  for (const u of [a, b, c]) await profile(u);
  await contacts(me, [a, b, c]);
  const shared = await note(a, "けむりで紹介される投稿", 120);
  const page = await open(me);
  // 選んだ人だけ（a と b）・夜の地・大きな文字・12 時間
  await page.goto(`${BASE}/story-new`);
  await page.getByLabel("Kemuri のひとこと").fill("選んだ二人へ");
  await page.getByRole("radio", { name: /^選んだ人だけ/ }).click();
  for (const u of [a, b]) {
    await page.getByLabel("見せる人を名前でさがす").fill(u.name);
    await page.getByRole("checkbox", { name: u.name, exact: true }).click();
  }
  await page.getByText("2 人に決める").click();
  await until(async () => (await page.getByRole("radio", { name: /選んだ人だけ（2 人）/ }).count()) > 0, "選んだ人の数が出ない");
  // 地の色・文字の大きさ・消えるまでは、右の道具から開く
  await page.getByLabel("地の色と文字の大きさ").click();
  await page.getByLabel("地の色：夜").click();
  await page.getByLabel("文字の大きさ：大").click();
  await page.getByLabel(/^消えるまで：/).click();
  await page.getByLabel("12 時間で消える").click();
  await page.getByRole("button", { name: "Kemuri を上げる", exact: true }).click();
  const got = async (u) => (await rumorsFor(u, (r) => r.kind === 20 && r.content === "選んだ二人へ"))[0];
  await until(async () => !!(await got(a)) && !!(await got(b)), "選んだ人にけむりが封をして届かない", 20_000);
  const r = await got(a);
  const tag = (name) => r.tags.find((t) => t[0] === name)?.[1];
  if (tag("noroshi-audience") !== "chosen") throw new Error(`選んだ人だけの印がない：${JSON.stringify(r.tags)}`);
  if (tag("noroshi-bg") !== "night" || tag("noroshi-size") !== "l") throw new Error(`地の色・文字の大きさが付いていない：${JSON.stringify(r.tags)}`);
  const exp = Number(tag("expiration")) - r.created_at;
  if (exp !== 12 * 3600) throw new Error(`12 時間で消えるようになっていない（${exp} 秒）`);
  if (r.tags.some((t) => t[0] === "p")) throw new Error("けむりの中身に、ほかの宛先（p タグ）が入っている");
  if ((await rumorsFor(c, (x) => x.kind === 20)).length > 0) throw new Error("選んでいない人にも届いている");
  if ((await query({ kinds: [20], authors: [me.pk] })).some((e) => e.content === "選んだ二人へ")) throw new Error("選んだ人だけの Kemuri が、みんなに見える形で上がっている");
  // 次に開いたときは、前に選んだ人から始まる
  await page.goto(`${BASE}/story-new?quote=${shared.id}`);
  await until(async () => (await page.getByRole("radio", { name: /選んだ人だけ（2 人）/ }).count()) > 0, "前に選んだ人を覚えていない");
  // 投稿の紹介（みんなに・6 時間）。見本に投稿のカードが出る
  await until(() => visible(page, "けむりで紹介される投稿"), "紹介する投稿のカードが見本に出ない", 15_000);
  await page.getByLabel("Kemuri のひとこと").fill("これおすすめ");
  await page.getByRole("radio", { name: /^みんな/ }).click();
  await page.getByLabel(/^消えるまで：/).click();
  await page.getByLabel("6 時間で消える").click();
  await page.getByRole("button", { name: "Kemuri を上げる", exact: true }).click();
  await until(async () => (await query({ kinds: [20], authors: [me.pk] })).some((e) => e.content === "これおすすめ"), "紹介の Kemuri が上がらない", 15_000);
  const pub = (await query({ kinds: [20], authors: [me.pk] })).find((e) => e.content === "これおすすめ");
  if (!pub.tags.some((t) => t[0] === "q" && t[1] === shared.id)) throw new Error(`紹介する投稿（q タグ）が付いていない：${JSON.stringify(pub.tags)}`);
  if (Number(pub.tags.find((t) => t[0] === "expiration")[1]) - pub.created_at !== 6 * 3600) throw new Error("6 時間で消えるようになっていない");
  // 記録に両方が残り、開くと見せた人の数が出る。アプリが記録に書き終えてから移る（読み込み直すと、書く前の処理が消える）
  await page.waitForFunction(
    ({ owner, id }) => (JSON.parse(localStorage.getItem(`noroshi.stories.archive.${owner}`) ?? "[]")).some((s) => s.id === id),
    { owner: me.pk, id: pub.id },
    { timeout: 15_000 },
  );
  await page.goto(`${BASE}/story-archive`);
  await until(async () => (await page.getByLabel(/の Kemuri：選んだ二人へ（いま出ている）/).count()) > 0, "記録に選んだ人だけの Kemuri がない", 15_000);
  // 公開の Kemuri は、リレーが受け取ったあとに記録へ入るので、少し待つ
  await until(async () => (await page.getByLabel(/の Kemuri：これおすすめ（いま出ている）/).count()) > 0, "記録に紹介の Kemuri がない", 10_000);
  await page.getByLabel(/の Kemuri：選んだ二人へ/).first().click();
  await until(() => visible(page, "選んだ人だけ（2 人）"), "記録の Kemuri に見せた人が出ない");
  await until(async () => (await page.getByRole("button", { name: /見せた人 2/ }).count()) > 0, "見せた人の数が出ない");
  return page;
});

test("けむりを上げる：写真を 2 枚選ぶと 1 枚ずつの Kemuri になり、それぞれのひとことで続けて上がる", async () => {
  const me = user("e2e-story-multi");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/story-new`);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真を選ぶ").click()]);
  await chooser.setFiles([path.join(ROOT, "assets/icon/icon-192.png"), path.join(ROOT, "assets/icon/apple-touch-icon.png")]);
  await until(async () => (await page.getByLabel("写真 2").count()) > 0, "選んだ 2 枚が並ばない");
  await page.getByLabel("写真 1").click();
  await page.getByLabel("Kemuri のひとこと").fill("1 枚目の丘");
  await page.getByLabel("写真 2").click();
  await page.getByLabel("Kemuri のひとこと").fill("2 枚目の空");
  // 写真の Kemuri には地の色・文字の大きさを出さない
  if ((await page.getByLabel("地の色：夜").count()) > 0) throw new Error("写真の Kemuri に地の色の選択が出ている");
  await page.getByRole("button", { name: "Kemuri を 2 つ上げる", exact: true }).click();
  const mine = async () => (await query({ kinds: [20], authors: [me.pk] })).filter((e) => e.tags.some((t) => t[0] === "t" && t[1] === "noroshi-story"));
  await until(async () => (await mine()).length === 2, "写真の Kemuri が 2 つ上がらない", 20_000);
  const list = await mine();
  for (const caption of ["1 枚目の丘", "2 枚目の空"]) {
    const e = list.find((x) => x.content === caption);
    if (!e) throw new Error(`「${caption}」の Kemuri がない`);
    if (!e.tags.some((t) => t[0] === "imeta" && t.some((v) => v.startsWith("url ")))) throw new Error(`「${caption}」に写真（imeta）が付いていない`);
    if (e.tags.some((t) => t[0] === "noroshi-bg")) throw new Error("写真の Kemuri に地の色が付いている");
  }
  return page;
});

test("けむりを見る：見たことが上げた人にだけ届き「見た人」に出る。絵文字ですぐ返事、長押しでミュート・記録で解除", async () => {
  const owner = user("e2e-sv-owner");
  const viewer = user("e2e-sv-viewer");
  await profile(owner);
  await profile(viewer);
  await contacts(viewer, [owner]);
  await publish(owner, { kind: 10050, content: "", tags: [["relay", RELAY]] });
  const st = await publish(owner, { kind: 20, content: "見られるけむり", created_at: now() - 60, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  const viewsTo = async () => (await query({ kinds: [1059], "#p": [owner.pk] })).filter((e) => e.tags.some((t) => t[0] === "k" && t[1] === "2772"));
  // 見たことを知らせるのは、署名の確認が出ないとき（秘密鍵でログイン）だけ。はじめはオフなので、オンにして開く
  const page = await openFresh({ prefs: { storyViews: true } });
  await openLoginMethods(page);
  await page.getByText("秘密鍵を入れる").first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(viewer.sk));
  await page.getByText("保存せずにログイン").first().click();
  const ring = () => page.getByLabel(/^e2e-sv-owner の Kemuri/);
  await until(async () => (await ring().count()) > 0, "けむりの列に出ない", 15_000);
  await ring().first().click();
  await until(() => visible(page, "見られるけむり"), "けむりを開いても中身が出ない");
  await until(async () => (await viewsTo()).length > 0, "見たことが上げた人に届かない", 15_000);
  const wraps = await viewsTo();
  if (wraps.some((e) => e.pubkey === viewer.pk)) throw new Error("封筒に見た人の公開鍵が出ている");
  const view = (await rumorsFor(owner, (r) => r.kind === 2772))[0];
  if (!view?.tags.some((t) => t[0] === "e" && t[1] === st.id)) throw new Error("「見ました」にけむりの id が入っていない");
  // コメントの欄を押すと絵文字が並び、押すとリアクション（みんなの Kemuri なので公開の kind 7）
  await page.getByLabel("Kemuri にコメント").click();
  await page.getByLabel("🔥 を送る").click();
  await until(async () => (await query({ kinds: [7], authors: [viewer.pk], "#e": [st.id] })).some((e) => e.content === "🔥" && e.tags.some((t) => t[0] === "k" && t[1] === "20")), "絵文字のリアクションが上がらない", 20_000);
  // 上げた人の画面：見た人に出る
  const ownerPage = await open(owner);
  await until(async () => (await ownerPage.getByLabel(/^あなた の Kemuri 1 件/).count()) > 0, "自分の Kemuri が列に出ない", 15_000);
  await ownerPage.getByLabel(/^あなた の Kemuri 1 件/).first().click();
  await until(async () => (await ownerPage.getByLabel("見た人 1 人").count()) > 0, "自分の Kemuri に「見た人 1 人」が出ない", 20_000);
  await ownerPage.getByLabel("見た人 1 人").click();
  await until(() => visible(ownerPage, "e2e-sv-viewer"), "見た人の一覧に見た人が出ない");
  if (await visible(ownerPage, "Kemuri にコメント")) throw new Error("自分のKemuri にコメントの欄が出ている");
  await ownerPage.close();
  // 長押しでミュートすると列から消え、記録の画面で解除すると戻る
  await page.goto(BASE);
  await until(async () => (await ring().count()) > 0, "見たあとの Kemuri が列に出ない", 15_000);
  await ring().first().click({ delay: 800 });
  await page.getByText("e2e-sv-owner の Kemuri をミュート").click();
  await until(async () => (await ring().count()) === 0, "ミュートしてもけむりが列に残る");
  await page.goto(`${BASE}/story-archive`);
  await page.getByLabel("e2e-sv-owner の Kemuri のミュートを解除").click();
  await page.goto(BASE);
  await until(async () => (await ring().count()) > 0, "ミュートを解除してもけむりが列に戻らない", 15_000);
  return page;
});

test("Web：左のメニューから開くと、フォローの人の nsite が並び、開くとゲートウェイのサイトが中に出る", async () => {
  const me = user("e2e-nsite-me");
  const friend = user("e2e-nsite-f");
  const old = user("e2e-nsite-old");
  await profile(friend);
  await profile(old);
  const hash = "a".repeat(64);
  await publish(friend, {
    kind: 35128,
    content: "",
    tags: [["d", "blog"], ["path", "/index.html", hash], ["path", "/about.html", "b".repeat(64)], ["path", "/images/og-image.png", "c".repeat(64)], ["path", "/favicon.png", "d".repeat(64)], ["title", "のろしブログ"], ["description", "丘の上の日記"]],
  });
  // 以前の形（ファイルごとの kind 34128）
  await publish(old, { kind: 34128, content: "", tags: [["d", "/index.html"], ["x", hash]] });
  // 表紙らしい名前の画像がなく、題がハッシュだけのサイト：写真らしい画像を表紙にし、名前（d）を題にする
  const deco = user("e2e-nsite-deco");
  await profile(deco);
  await publish(deco, {
    kind: 35128,
    content: "",
    tags: [["d", "photos"], ["path", "/index.html", hash], ["path", "/icons/arrow.png", "e".repeat(64)], ["path", "/img/trip-1.jpg", "f".repeat(64)], ["title", "0cb1cd9ec0c63ff6354411ade726eb69971616c586913233aaaaaaaaaaaaaaaa"]],
  });
  await contacts(me, [friend, old, deco]);
  const page = await open(me, { width: 1280, height: 860 });
  const oldNpub = nip19.npubEncode(old.pk);
  await page.context().route("https://*.nsite.lol/**", (r) => {
    const url = r.request().url();
    if (/\.(png|jpg)$/.test(url)) return r.fulfill({ path: "assets/icon/icon-192.png", contentType: "image/png" });
    // 題のない以前の形のサイトは、サイトの <head> から題と説明を読む
    if (url.startsWith(`https://${oldNpub}.`))
      return r.fulfill({
        contentType: "text/html; charset=utf-8",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: '<html><head><title>むかしのサイト</title><meta property="og:description" content="古い形でも題が出る"></head><body></body></html>',
      });
    return r.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>nsite の中身</h1>" });
  });
  // パソコンの左のメニューにある（ホームのフィードには出さない）
  if ((await page.getByRole("button", { name: "🌐 Web" }).count()) > 0) throw new Error("Web がホームのフィードに残っている");
  await page.getByRole("link", { name: "Web", exact: true }).click();
  await until(() => visible(page, "のろしブログ"), "フォローの人の名前つきサイト（kind 35128）が並ばない", 15_000);
  await until(() => visible(page, "むかしのサイト"), "以前の形のサイト（kind 34128）が、サイトの <head> の題で並ばない", 15_000);
  if (!(await visible(page, "古い形でも題が出る"))) throw new Error("サイトの <head> の説明が出ない");
  // ファイルの中の表紙（og-image）とアイコン（favicon）を出す
  const srcs = await page.evaluate(() => [...document.querySelectorAll("img")].map((i) => i.getAttribute("src") ?? ""));
  if (!srcs.some((u) => u.endsWith("blog.nsite.lol/images/og-image.png"))) throw new Error(`サイトの表紙が出ない：${srcs.filter((u) => u.includes("nsite")).join(", ")}`);
  if (!srcs.some((u) => u.endsWith("blog.nsite.lol/favicon.png"))) throw new Error("サイトのアイコンが出ない");
  await until(() => visible(page, /^photos$/), "題がハッシュだけのサイトに、名前（d）が題として出ない", 10_000);
  if (await visible(page, /^0cb1cd9ec0c63ff/)) throw new Error("ハッシュだけの題を、そのまま出している");
  const srcs2 = await page.evaluate(() => [...document.querySelectorAll("img")].map((i) => i.getAttribute("src") ?? ""));
  if (!srcs2.some((u) => u.endsWith("photos.nsite.lol/img/trip-1.jpg"))) throw new Error(`表紙らしい名前のない写真が、表紙に出ない：${srcs2.filter((u) => u.includes("photos")).join(", ")}`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "web-list.png") });
  await page.getByLabel(/^サイト：のろしブログ/).click();
  await until(() => visible(page, "丘の上の日記"), "サイトの画面が開かない");
  const b36 = BigInt(`0x${friend.pk}`).toString(36).padStart(50, "0");
  const frame = page.locator("iframe");
  // 開いただけでは読み込まない（だれでもサイトを置けるので、アプリの画面のふりをしたページをいきなり出さない。#109）。
  // ほかの人のサイトであることを伝え、押してから開く
  await until(() => visible(page, /ほかの人が作ったサイトです/), "サイトを開く前に、ほかの人のサイトであることを伝えない");
  await sleep(800);
  if ((await frame.count()) > 0) throw new Error("押す前に、サイトの枠（iframe）を読み込んだ");
  await page.getByRole("button", { name: "ここでサイトを表示" }).click();
  await until(async () => (await frame.count()) > 0, "サイトの枠（iframe）が出ない");
  // 開いているあいだも、ほかの人のサイトだと出し続ける
  if (!(await visible(page, /ほかの人のサイト（.*nsite\.lol）です/))) throw new Error("開いているあいだ、ほかの人のサイトであることを出していない");
  const src = await frame.first().getAttribute("src");
  if (src !== `https://${b36}blog.nsite.lol/`) throw new Error(`名前つきサイトの URL が違う：${src}`);
  await until(async () => (await page.frameLocator("iframe").getByText("nsite の中身").count()) > 0, "サイトの中身が出ない（CSP で止められている？）");
  return page;
});

/** 右の列（いまの話題・よく見るタグ・おすすめの人）が出ているか。中のカードは中身があるときだけ出るので、列のつまみで見る */
const railShown = async (page) => (await page.getByLabel("右の列の幅", { exact: true }).count()) > 0;

test("パソコンの列の幅：つまみを引くと変わり、覚えていて、設定で元に戻せる", async () => {
  const me = user("e2e-layout");
  const page = await open(me, { width: 1440, height: 900 });
  await until(() => visible(page, "マイページ"), "左のメニューが出ない");
  const layout = () => page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.layout);
  const drag = async (label, dx) => {
    const box = await page.getByLabel(label, { exact: true }).boundingBox();
    if (!box) throw new Error(`「${label}」のつまみがない`);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(x + (dx * i) / 5, y);
    await page.mouse.up();
  };
  await drag("真ん中の列の幅", 160);
  await until(async () => (await layout())?.column >= 740, "真ん中の列を広げられない");
  await drag("左のメニューの幅", -40);
  await until(async () => (await layout())?.nav <= 215, "左のメニューを狭められない");
  // 上限・下限を超えない
  await drag("右の列の幅", 600);
  await until(async () => (await layout())?.rail === 480, "右の列の幅が上限で止まらない");
  await page.reload();
  await until(() => visible(page, "マイページ"), "開き直すと左のメニューが出ない");
  const after = await layout();
  if (after?.nav > 215 || after?.column < 740) throw new Error(`開き直すと、列の幅が戻った：${JSON.stringify(after)}`);
  // 左のメニューの右の端（つまみ）の位置が、狭めた幅のところにある
  const handle = await page.getByLabel("左のメニューの幅", { exact: true }).boundingBox();
  const panel = await page.getByLabel("真ん中の列の幅", { exact: true }).boundingBox();
  // 3 つの列が入りきらないときは、右の列を消さずに真ん中の列を縮める
  if (!(await railShown(page))) throw new Error("列を広げたら、右の列（おすすめ・いまの話題）が消えた");
  const room = 1440 - after.nav - after.rail - 60;
  if (!handle || !panel || panel.x - handle.x < Math.min(after.column, room) - 24) throw new Error(`開き直した画面の列の幅が、覚えた幅と違う：${JSON.stringify({ handle, panel, after })}`);
  await page.goto(`${BASE}/settings?section=look`);
  await page.getByRole("button", { name: "元の幅に戻す" }).click();
  await until(async () => JSON.stringify(await layout()) === JSON.stringify({ nav: 250, column: 600, rail: 320 }), "設定で元の幅に戻らない");
  return page;
});

test("パソコンの列の幅：Mac アプリの大きさ（1280）で真ん中の列を広げても、右の列（おすすめ）は消えない", async () => {
  const me = user("e2e-layout-rail");
  const page = await open(me, { width: 1280, height: 860 });
  await until(() => railShown(page), "右の列が出ない");
  const box = await page.getByLabel("真ん中の列の幅", { exact: true }).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(box.x + box.width / 2 + 60 * i, box.y + box.height / 2);
  await page.mouse.up();
  await until(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.layout?.column ?? 0)) >= 800, "真ん中の列を広げられない");
  await sleep(500);
  if (!(await railShown(page))) throw new Error("真ん中の列を広げたら、右の列（おすすめ・いまの話題）が消えた");
  // ウインドウを少し細くしても出ている
  await page.setViewportSize({ width: 1150, height: 860 });
  await sleep(500);
  if (!(await railShown(page))) throw new Error("ウインドウを少し細くしたら、右の列（おすすめ・いまの話題）が消えた");
  return page;
});

test("写真のタイル・ホームの並び・翻訳", async () => {
  const me = user("e2e-goal-me");
  const friend = user("e2e-goal-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await publish(friend, { kind: 1, content: `夕焼け ${BASE}/blossom/sunset.png`, tags: [] });
  const english = await publish(friend, { kind: 1, content: "Good morning, friends", tags: [] });
  const page = await open(me);
  // 写真のタイル（初めはホームに出ていないので、＋ から足す）
  await page.goto(`${BASE}/home-feeds`);
  await page.getByLabel("写真 をホームに足す").click();
  await page.goto(BASE);
  await page.getByRole("tab", { name: "写真", exact: true }).click();
  await until(async () => (await page.getByLabel("写真。押すと投稿へ").count()) > 0, "写真のタイルが出ない", 15_000);
  // 翻訳：ブラウザが訳せないときは Google 翻訳を開く（作業環境の Chromium は端末の中で訳せるので、ないことにする）
  await stubTranslator(page, false);
  await page.context().route("https://translate.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: "translate" }));
  await page.goto(`${BASE}/thread/${english.id}`);
  await until(() => visible(page, "Good morning, friends"), "英語の投稿が出ない", 15_000);
  const [popup] = await Promise.all([
    page.context().waitForEvent("page", { timeout: 15_000 }),
    (async () => {
      await page.getByLabel("その他の操作").first().click();
      // 本文の下にも「翻訳する」があるので、メニューの中のもの（あとに出たもの）を押す
      await page.getByText("翻訳する", { exact: true }).filter({ visible: true }).last().click();
    })(),
  ]);
  // 開いた直後は about:blank のことがある（COOP などで）。移るのを待ってから見る
  await popup.waitForURL(/translate\.google\.com.*Good/, { timeout: 10_000 }).catch(() => {});
  if (!popup.url().includes("translate.google.com") || !popup.url().includes("Good")) throw new Error(`翻訳のページが開かない：${popup.url()}`);
  await popup.close();
  // ホームの並び：日本語を出さない
  await page.goto(`${BASE}/home-feeds`);
  await page.getByLabel("日本語 をホームから外す").click();
  await page.goto(BASE);
  await until(async () => (await page.getByRole("tab", { name: "写真", exact: true }).count()) > 0, "ホームが出ない");
  if ((await page.getByRole("tab", { name: "日本語", exact: true }).count()) > 0) throw new Error("出さないと決めたフィードがホームに残っている");
  return page;
});

test("投稿画面を開いているあいだに新着が届いても、戻ったホームの読んでいた位置がずれず、行が重ならない", async () => {
  const me = user("e2e-mess-me");
  const friends = Array.from({ length: 6 }, (_, i) => user(`e2e-mess-f${i}`));
  for (const f of friends) await profile(f);
  await contacts(me, friends);
  for (let i = 0; i < 30; i++) await note(friends[i % 6], `読んでいる投稿 ${i} ` + "長めの本文です。".repeat(1 + (i % 4)), 60 * (30 - i));
  for (const [w, h] of [[1280, 820], [390, 844]]) {
    const page = await open(me, { width: w, height: h });
    await until(() => visible(page, "読んでいる投稿 29"), "投稿が出ない", 15_000);
    await page.mouse.move(w > 900 ? 600 : 195, 500);
    await page.mouse.wheel(0, 1400);
    await sleep(1000);
    // スマホの幅では、下へ読み進めると投稿のボタンが沈むので、少し上へ戻して出す
    if (w < 900) {
      await page.mouse.wheel(0, -120);
      await sleep(800);
    }
    // いちばん上に見えている投稿
    const topText = async () =>
      page.evaluate(() => {
        const els = [...document.querySelectorAll("div")].filter((d) => /^読んでいる投稿 \d+ /.test(d.textContent ?? "") && d.children.length === 0);
        const shown = els.map((d) => ({ t: d.textContent.split(" ").slice(0, 2).join(" "), y: d.getBoundingClientRect().top })).filter((x) => x.y > 120 && x.y < innerHeight);
        shown.sort((a, b) => a.y - b.y);
        return shown[0]?.t ?? null;
      });
    const before = await topText();
    if (w > 900) await page.keyboard.press("n");
    else await page.getByLabel("投稿する（のろしを上げる）").first().click();
    await page.locator("textarea").first().fill(`戻る前の投稿 ${w}`);
    // 書いているあいだに、フォローの人の新着がいくつも届く
    for (let i = 0; i < 4; i++) await note(friends[i], `書いているあいだの新着 ${w} ${i}`);
    await sleep(1500);
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
    await sleep(3500);
    const after = await topText();
    if (before !== after) throw new Error(`戻ったら読んでいた位置がずれた（${w}px：${before} → ${after}）`);
    // 行どうしが重なっていない
    const overlap = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("div")].filter((d) => /^(読んでいる投稿|書いているあいだの新着|戻る前の投稿)/.test(d.textContent ?? "") && d.children.length === 0);
      const boxes = rows.map((d) => d.getBoundingClientRect()).filter((r) => r.height > 0 && r.bottom > 0 && r.top < innerHeight);
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (Math.abs(boxes[i].left - boxes[j].left) < 2 && boxes[i].top < boxes[j].bottom - 2 && boxes[j].top < boxes[i].bottom - 2) return true;
      return false;
    });
    if (overlap) throw new Error(`戻ったら投稿の行が重なっている（${w}px）`);
    await until(() => visible(page, /新しいのろし/), `書いているあいだの新着が「新しいのろし」に溜まらない（${w}px）`);
    await page.context().close();
  }
  return null;
});

test("DM：長い URL の吹き出しも枠の中で折り返し、画面からはみ出さない", async () => {
  const me = user("e2e-longurl-me");
  const peer = user("e2e-longurl-peer");
  await profile(peer);
  const url = "https://docs.google.com/forms/d/e/1FAIpQLScCbJaEoWbHDhP2wika64ZwDBCAgNGXWJMwH8SzTX9sRuCNOQ/viewform?usp=sharing&ouid=1234567890";
  await sendRaw(nip17.wrapEvent(peer.sk, { publicKey: me.pk }, `このフォームにお願いします ${url}`));
  for (const [w, h] of [[1280, 820], [390, 844]]) {
    const page = await open(me, { width: w, height: h });
    await page.goto(`${BASE}/dm/${peer.pk}`);
    await until(() => visible(page, /このフォームにお願いします/), "DM が出ない", 15_000);
    const bad = await page.evaluate(() => {
      const el = [...document.querySelectorAll("div")].find((d) => /^このフォームにお願いします/.test(d.textContent ?? "") && d.children.length >= 0 && d.getBoundingClientRect().height > 0 && !d.querySelector("div div"));
      if (!el) return "吹き出しが見つからない";
      // 吹き出し（押せる枠）と、会話の列
      let bubble = el;
      while (bubble && bubble.getAttribute("role") !== "button") bubble = bubble.parentElement;
      const box = (bubble ?? el).getBoundingClientRect();
      const list = document.querySelector("[data-testid], main") ?? document.body;
      void list;
      if (box.left < 0 || box.right > innerWidth) return `画面からはみ出している（${Math.round(box.left)}〜${Math.round(box.right)} / ${innerWidth}）`;
      if (el.scrollWidth > el.clientWidth + 2) return "文字が枠からはみ出している";
      return null;
    });
    if (bad) throw new Error(`${w}px：${bad}`);
    // 広い画面では、真ん中の列（左のメニューの右）より左に出ない
    if (w > 900) {
      const left = await page.evaluate(() => {
        const el = [...document.querySelectorAll("div")].find((d) => /^このフォームにお願いします/.test(d.textContent ?? "") && !d.querySelector("div div"));
        return el ? el.getBoundingClientRect().left : 9999;
      });
      if (left < 300) throw new Error(`広い画面で、吹き出しが左のメニューに重なっている（left=${Math.round(left)}）`);
    }
    await page.context().close();
  }
  return null;
});

test("スタンプ：のろしスタンプと文字スタンプがあり、自分の画像のスタンプを足してリアクションに使える。文字スタンプも送れる", async () => {
  const me = user("e2e-stamp-me");
  const friend = user("e2e-stamp-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const target = await publish(friend, { kind: 1, content: "スタンプください", tags: [] });
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/stamps`);
  await sleep(1000);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("スタンプの画像を選ぶ").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-192.png"));
  await page.getByLabel("スタンプの名前").fill("my_fire");
  await page.getByText("スタンプを足す").click();
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "my_fire" && t[2].startsWith(`${BASE}/blossom/`))),
    "自分のスタンプが絵文字リスト（kind 10030）に入らない",
    15_000,
  );
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "スタンプください"), "投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
  for (const label of ["おはよう", "おやすみ", "ガチホ", "かんぱい"]) {
    if ((await page.getByLabel(`のろしスタンプ ${label}`).count()) === 0) throw new Error(`新しいのろしスタンプ「${label}」がない`);
  }
  // 文字スタンプ（Misskey の文字絵文字の形）も並ぶ
  for (const label of ["えらい", "わかる", "草", "ありがとう"]) {
    if ((await page.getByLabel(`文字スタンプ ${label}`, { exact: true }).count()) === 0) throw new Error(`文字スタンプ「${label}」がない`);
  }
  await page.getByLabel(":my_fire:").first().click();
  await until(
    async () => (await query({ kinds: [7], authors: [me.pk] })).some((e) => e.content === ":my_fire:" && e.tags.some((t) => t[0] === "emoji" && t[1] === "my_fire")),
    "自分のスタンプでリアクション（kind 7、emoji タグ）が送られない",
    15_000,
  );
  // 別の投稿に文字スタンプ
  const second = await publish(friend, { kind: 1, content: "文字スタンプもください", tags: [] });
  await page.goto(`${BASE}/thread/${second.id}`);
  await until(() => visible(page, "文字スタンプもください"), "2 つ目の投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
  await page.getByLabel("文字スタンプ えらい", { exact: true }).first().click();
  await until(
    async () => (await query({ kinds: [7], authors: [me.pk], "#e": [second.id] })).some((e) => e.content === ":noroshi_moji_erai:" && e.tags.some((t) => t[0] === "emoji" && t[1] === "noroshi_moji_erai" && t[2])),
    "文字スタンプのリアクション（:noroshi_moji_erai: と emoji タグ）が送られない",
    15_000,
  );
  // 投稿の下に、自分のリアクションとして並ぶ
  await until(async () => (await page.getByLabel(/^:noroshi_moji_erai: 1件、自分も反応済み/).count()) > 0, "送った文字スタンプが投稿の下に並ばない");
  return page;
});

test("写真の添付：選ぶとすぐ下に並び、本文に URL を入れずに、説明（ALT）と大きさを付けて上げる。貼り付けでも添付できる", async () => {
  const me = user("e2e-attach-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("夕焼けの写真");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "選んだ写真が下に並ばない");
  if ((await page.locator("textarea").first().inputValue()).includes("http")) throw new Error("本文に写真の URL が入っている");
  await page.getByLabel("添付 1 に説明を付ける").click();
  await page.getByLabel("画像の説明").fill("丘の上の狼煙");
  await page.getByText("説明を付ける").click();
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("夕焼けの写真"));
      return !!ev;
    },
    "写真つきの投稿が上がらない",
    15_000,
  );
  const imeta = ev.tags.find((t) => t[0] === "imeta") ?? [];
  const url = imeta.find((v) => v.startsWith("url "))?.slice(4);
  if (!url || !ev.content.includes(url)) throw new Error("本文の最後に写真の URL がない");
  if (!imeta.includes("alt 丘の上の狼煙")) throw new Error("写真の説明（alt）が imeta にない");
  if (!imeta.some((v) => v.startsWith("dim "))) throw new Error("写真の大きさ（dim）が imeta にない");
  // 大きな写真は縮め、写真の中の情報（撮った場所など）を落としてから置く
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("位置の入った写真");
  const [chooser2] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser2.setFiles(path.join(ROOT, "scripts/e2e/fixtures/gps.jpg"));
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "選んだ写真が並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let gpsEv;
  await until(
    async () => {
      gpsEv = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("位置の入った写真"));
      return !!gpsEv;
    },
    "位置の入った写真の投稿が上がらない",
    15_000,
  );
  const gpsMeta = gpsEv.tags.find((t) => t[0] === "imeta") ?? [];
  const stored = blobs.get(gpsMeta.find((v) => v.startsWith("x "))?.slice(2));
  if (!stored) throw new Error("写真がサーバーにない");
  if (Buffer.from(stored).includes(Buffer.from("Exif")) || Buffer.from(stored).includes(Buffer.from("TestCam"))) throw new Error("写真の中の情報（EXIF、位置）が残っている");
  if (!gpsMeta.includes("dim 2048x1339")) throw new Error(`大きな写真が縮んでいない（${gpsMeta.find((v) => v.startsWith("dim "))}）`);
  // 貼り付け（写真だけの投稿）
  await page.goto(`${BASE}/compose`);
  await sleep(800);
  const b64 = fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")).toString("base64");
  await page.evaluate((data) => {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "paste.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  }, b64);
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "貼り付けた写真が並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "貼り付けた写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(
    async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => /^https?:\/\/\S+$/.test(e.content.trim()) && e.tags.some((t) => t[0] === "imeta")),
    "本文なし・写真だけの投稿が上がらない",
    15_000,
  );
  return page;
});

test("ほかの画面を開いているあいだに新着がたくさん届いても、戻ったホームが固まらない（先頭で読んでいたとき）", async () => {
  const me = user("e2e-burst-me");
  const friends = Array.from({ length: 8 }, (_, i) => user(`e2e-burst-f${i}`));
  for (const f of friends) await profile(f);
  await contacts(me, friends);
  for (let i = 0; i < 20; i++) await note(friends[i % 8], `前からの投稿 ${i}`, 600 + i * 10);
  for (const [w, h] of [[1280, 820], [390, 844]]) {
    const page = await open(me, { width: w, height: h });
    await until(() => visible(page, /前からの投稿|届いた新着/), "投稿が出ない", 15_000);
    await sleep(800);
    if (w > 900) await page.keyboard.press("n");
    else await page.getByLabel("投稿する（のろしを上げる）").first().click();
    await page.locator("textarea").first().fill(`たくさんのあいだ ${w}`);
    // 書いているあいだに、長さのばらばらな新着が 80 件
    await Promise.all(
      Array.from({ length: 80 }, (_, i) =>
        note(friends[i % 8], `届いた新着 ${w} ${i} ` + "長い本文です。".repeat(1 + (i % 9)) + (i % 5 === 0 ? `\n${BASE}/blossom/none${i}.png` : "")),
      ),
    );
    await sleep(1500);
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
    await sleep(4000);
    if (page.errors.length > 0) throw new Error(`戻ったら画面でエラー（${w}px）：${page.errors[0]}`);
    await until(() => visible(page, new RegExp(`届いた新着 ${w} \\d+`)), `戻ったホームに新着が出ない（${w}px）`, 10_000);
    if (page.errors.length > 0) throw new Error(`画面でエラー（${w}px）：${page.errors[0]}`);
    await page.context().close();
  }
  return null;
});

// リレーを止めるので、ここより後にはリレーの中身に頼るものを置かない
test("DM：リレーが切れて戻ったあとも、新しい DM が届く（開き直さなくても）", async () => {
  const me = user("e2e-redm-me");
  const friend = user("e2e-redm-friend");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await restartRelay();
  await reconnected(page);
  // 購読を作り直す間（1.5 秒ほど）を待ってから送る
  await sleep(3000);
  await profile(friend);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "つなぎ直したあとの DM"));
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-redm-friend"), "つなぎ直したあとの DM が届かない（購読が戻っていない）", 15_000);
  // つなぎ直したあとも画面が固まっていない（作り直しが終わらずに固まったことがある）
  const alive = await Promise.race([page.evaluate(() => true), sleep(3000).then(() => false)]);
  if (!alive) throw new Error("つなぎ直したあと、画面が固まっている");
  return page;
});

test("切れているのに気づかない接続があっても、投稿はつなぎ直して届く", async () => {
  // Mac のスリープ・回線の切り替えのあと、開いて見えるのに届かない接続が残る。NDK はそれに気づくまで 2 分かかり、
  // そのあいだの投稿は 8 秒待って「届かなかった」になっていた（Mac アプリで、ちょくちょくリレーに届かない）
  const me = user("e2e-postdead");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await sleep(1500);
  await blackhole();
  const text = `黙った接続のあとの投稿 ${Date.now()}`;
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.locator("textarea").first().fill(text);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === text), "黙った接続のあと、投稿がリレーに届かない", 20_000);
  if (await visible(page, "届かなかった")) throw new Error("届いたのに「届かなかった」が出ている");
  return page;
});

test("小さな iPhone の幅：メニューから機能を開け、設定はまとまりの一覧から開け、スレッドの返信の「⋯」がはみ出さない", async () => {
  const me = user("e2e-small");
  const friend = user("e2e-small-friend");
  await profile(me);
  await profile(friend);
  const root = await note(me, "小さな画面の確認", 60);
  // 深い返信（字下げがいちばん深くなる）
  let parent = root;
  for (let i = 1; i <= 4; i++) parent = await publish(i % 2 ? friend : me, { kind: 1, created_at: now() - 60 + i, content: `返信 ${i}`, tags: [["e", root.id, "", "root"], ["e", parent.id, "", "reply"], ["p", me.pk]] });
  const page = await open(me, { width: 375, height: 667 });
  await page.goto(`${BASE}/me`);
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューが出ない");
  for (const label of ["グループ", "おすすめの人", "ブックマーク", "足あと", "星座"])
    if ((await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) === 0) throw new Error(`メニューに「${label}」がない`);
  // ほかの場所から開けるもの・やめた機能は、メニューに並べない
  for (const label of ["下書き", "予約送信", "スタンプ", "Kemuri", "親しい友達", "さがす", "ハイライト", "パスポート", "旅のモード", "声を上げる", "Zap ゴール", "コレクション", "フォローパック"])
    if ((await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) > 0) throw new Error(`メニューに「${label}」が残っている`);
  await page.getByRole("button", { name: "グループ", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "部屋をさがす"), "メニューの「グループ」でグループの画面が開かない");
  // 設定は、まとまりの一覧から開く
  await page.goto(`${BASE}/settings`);
  await page.getByLabel("ミュートの設定").click();
  await until(() => page.getByLabel("ミュートする言葉").isVisible(), "一覧の「ミュート」で、ミュートの設定が開かない");
  // スレッドのいちばん深い返信でも、右端の「⋯」が画面の中にある
  await page.goto(`${BASE}/thread/${root.id}`);
  await until(() => visible(page, "返信 4"), "深い返信が出ない", 15_000);
  const boxes = await page.getByLabel("その他の操作").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
  const over = boxes.filter((r) => r > 375);
  if (over.length > 0) throw new Error(`「⋯」が画面の外にはみ出している（右端 ${Math.round(Math.max(...over))}）`);
  return page;
});

test("広場：ホームの「日本語」のとなりのタブ。フォローの人がアバターになって投稿を吹き出しにし、押すと札から近づいて話しかけ、その返信が Nostr のスレッドに上がる", async () => {
  const me = user("e2e-plaza-me");
  const a = user("e2e-plaza-a");
  const b = user("e2e-plaza-b");
  const c = user("e2e-plaza-c");
  await Promise.all([profile(me), profile(a), profile(b), profile(c)]);
  const postA = await note(a, "広場のみなさん、こんにちは。今日は焚き火日和", 120);
  await note(b, "ベンチでひとやすみ", 60);
  // コミュニティ（NIP-72）への投稿（kind 1111）。返信は NIP-22 のコメントになる
  const coord = `34550:${c.pk}:e2e-plaza-room`;
  const postC = await publish(c, {
    kind: 1111,
    created_at: now() - 30,
    content: "広場のコミュニティからです",
    tags: [["A", coord, ""], ["a", coord, ""], ["K", "34550"], ["k", "34550"], ["P", c.pk], ["p", c.pk]],
  });
  await contacts(me, [a, b, c]);
  // c のコミュニティに参加している（ホームの「コミュニティ」のフィード）
  await publish(me, { kind: 10004, tags: [["a", coord]] });
  const page = await open(me, { prefs: { homeFeeds: ["japanese", "communities"] } });
  // 初めはいつものタイムライン。前の版の人にも、広場のタブが「日本語」のすぐあとに足される（prefs の版 4）
  await until(() => visible(page, "ベンチでひとやすみ"), "タイムラインに投稿が出ない", 15_000);
  const tabX = async (name) => (await page.getByRole("tab", { name, exact: true }).boundingBox()).x;
  const [xJa, xPlaza, xCom] = [await tabX("日本語"), await tabX("広場"), await tabX("コミュニティ")];
  if (!(xJa < xPlaza && xPlaza < xCom)) throw new Error(`広場のタブが日本語のとなりにない（${xJa}・${xPlaza}・${xCom}）`);
  await page.getByRole("tab", { name: "広場", exact: true }).click();
  await page.getByLabel("フォローの広場にいる人：2人").waitFor({ timeout: 15_000 });
  // 1 人 1 人が、その人の投稿の吹き出しになっている（公開鍵とアバターと吹き出しが対応している）
  await page.getByLabel("e2e-plaza-a：広場のみなさん、こんにちは。今日は焚き火日和").waitFor({ timeout: 10_000 });
  await page.getByLabel("e2e-plaza-b：ベンチでひとやすみ").waitFor({ timeout: 10_000 });
  if ((await page.getByLabel("e2e-plaza-a（押すとリアクション・話しかける）").count()) !== 1) throw new Error("同じ人のアバターが 1 つではない");
  await page.getByLabel("自分（押すと広場で話す）").waitFor();
  // ほかの人の動きは演出だと書いてある
  await page.getByRole("button", { name: /^フォローの広場にいる人/ }).click();
  await until(() => visible(page, /動きは演出/), "演出だという説明が出ない");

  // a を押すと札（リアクションと「話す」）。「話す」で、自分が a のそばまで歩いていき、着いたら会話が開く
  await page.getByLabel("e2e-plaza-a（押すとリアクション・話しかける）").click();
  await page.getByRole("button", { name: "e2e-plaza-aと話す", exact: true }).click();
  await until(() => visible(page, "公開の返信になります（ほかの人にも見えます）"), "近づいても会話が開かない", 10_000);
  await sleep(400);
  const center = async (label) => {
    const box = await page.getByLabel(label).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height };
  };
  const [pSelf, pA] = [await center("自分（押すと広場で話す）"), await center("e2e-plaza-a（押すとリアクション・話しかける）")];
  const gap = Math.hypot(pSelf.x - pA.x, pSelf.y - pA.y);
  if (gap > 90) throw new Error(`自分が相手のそばまで歩いていない（${Math.round(gap)}px）`);
  // 2 人が会話のパネルに隠れず、広場の見えているところにいる（広場の端の人に話しかけても）
  await until(async () => {
    const panel = await page.getByLabel("e2e-plaza-a との会話").boundingBox();
    const area = await page.getByLabel("フォローの広場", { exact: true }).boundingBox();
    const a1 = await page.getByLabel("e2e-plaza-a（押すとリアクション・話しかける）").boundingBox();
    const s1 = await page.getByLabel("自分（押すと広場で話す）").boundingBox();
    return [a1, s1].every((b) => b.y >= area.y - 4 && b.y + b.height <= panel.y + 4);
  }, "話している 2 人が会話のパネルの下に隠れている", 4000);
  if (!(await visible(page, "まだだれも返信していません"))) throw new Error("会話の欄が出ない");

  // 話しかける → 返信が NIP-10 の返信として上がる
  await page.getByLabel("e2e-plaza-a に話しかける").fill("広場から話しかけています");
  await page.getByRole("button", { name: "返信を送る" }).click();
  let reply;
  await until(async () => {
    reply = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === "広場から話しかけています");
    return !!reply;
  }, "返信がリレーに届かない");
  if (!reply.tags.some((t) => t[0] === "e" && t[1] === postA.id && t[3] === "root")) throw new Error(`返信が元の投稿を指していない：${JSON.stringify(reply.tags)}`);
  if (!reply.tags.some((t) => t[0] === "p" && t[1] === a.pk)) throw new Error("返信に相手の p タグがない");
  // 自分の頭の上に吹き出しが出て、会話の欄にも並ぶ
  await page.getByLabel(/^あなた|自分（押すと/).first().waitFor();
  await until(() => visible(page, "広場から話しかけています"), "送った言葉が広場に出ない");
  await until(async () => (await page.getByLabel(/^e2e-plaza-me：広場から話しかけています/).count()) > 0, "自分の吹き出しに出ない");

  // コミュニティの投稿（kind 1111）への返信 → NIP-22 のコメント（kind 1111）。スレッドの元（コミュニティ）を保つ
  // （広場はフォロー・日本語だけになったので、返信の画面から）
  await page.getByRole("button", { name: "会話を閉じる" }).click();
  await page.goto(`${BASE}/compose?reply=${postC.id}`);
  await until(() => visible(page, "広場のコミュニティからです"), "返信先のコミュニティの投稿が出ない", 15_000);
  await page.locator("textarea").first().fill("コミュニティにも返信");
  await page.getByText("返信する").last().click();
  let comment;
  await until(async () => {
    comment = (await query({ kinds: [1111], authors: [me.pk] })).find((e) => e.content === "コミュニティにも返信");
    return !!comment;
  }, "コメント（kind 1111）がリレーに届かない");
  const has = (...t) => comment.tags.some((x) => t.every((v, i) => x[i] === v));
  if (!has("A", coord) || !has("K", "34550") || !has("P", c.pk) || !has("e", postC.id) || !has("k", "1111") || !has("p", c.pk))
    throw new Error(`NIP-22 の root と parent が違う：${JSON.stringify(comment.tags)}`);
  if (comment.tags.some((t) => t[0] === "e" && t[3] === "root")) throw new Error("kind 1111 に NIP-10 の印が入っている");

  // 通常のスレッドの画面でも読める
  await page.goto(`${BASE}/thread/${postA.id}`);
  await until(() => visible(page, "広場から話しかけています"), "スレッドに広場からの返信が出ない", 15_000);
  // フォローのタブに戻すと、いつものタイムライン
  await page.goto(BASE);
  await page.getByRole("tab", { name: "フォロー", exact: true }).click();
  await until(() => visible(page, "ベンチでひとやすみ"), "タイムラインに戻らない");
  if ((await page.getByLabel("自分（押すと広場で話す）").count()) > 0) throw new Error("タイムラインに戻しても広場が残っている");
  return page;
});

test("広場：だれもフォローしていなくても開け、案内が出る。リアクションが届くと、その人のまわりに ♥ が出る", async () => {
  const lonely = user("e2e-plaza-lonely");
  await profile(lonely);
  // 前の版の「広場で見ていた」設定（homeView）は、広場のタブを開いたままに移る
  const page = await open(lonely, { prefs: { homeView: "plaza" } });
  await until(() => visible(page, /まだ誰もフォローしていません/), "フォローがないときの案内が出ない", 15_000);
  await page.getByLabel("自分（押すと広場で話す）").waitFor();
  // 地面を押すと、自分がそこへ歩く
  await sleep(800);
  const before = await page.getByLabel("自分（押すと広場で話す）").boundingBox();
  await page.mouse.click(before.x - 90, before.y + 60);
  await until(async () => {
    const after = await page.getByLabel("自分（押すと広場で話す）").boundingBox();
    return Math.hypot(after.x - before.x, after.y - before.y) > 40;
  }, "地面を押しても、自分がそこへ歩かない");
  // 「話す」：広場から投稿すると、自分の吹き出しになり、ふつうの投稿（返信ではない）として上がる
  await page.getByRole("button", { name: "広場で話す", exact: true }).click();
  await page.getByLabel("広場でひとこと（Nostr に投稿されます）").fill("ひとりの広場でつぶやく");
  await page.getByRole("button", { name: "広場に投稿する" }).click();
  let said;
  await until(async () => {
    said = (await query({ kinds: [1], authors: [lonely.pk] })).find((e) => e.content === "ひとりの広場でつぶやく");
    return !!said;
  }, "広場から話した投稿がリレーに届かない");
  if (said.tags.some((t) => t[0] === "e")) throw new Error("広場で話した投稿が返信になっている");
  await until(async () => (await page.getByLabel(/^e2e-plaza-lonely：ひとりの広場でつぶやく/).count()) > 0, "話した言葉が自分の吹き出しに出ない");

  const me = user("e2e-plaza-heart");
  const friend = user("e2e-plaza-friend");
  await Promise.all([profile(me), profile(friend)]);
  await note(friend, "ハートをください", 30);
  await contacts(me, [friend]);
  const page2 = await open(me, { prefs: { lastFeed: "plaza" } });
  await page2.getByLabel("e2e-plaza-friend（押すとリアクション・話しかける）").click();
  await page2.getByRole("button", { name: "e2e-plaza-friendと話す", exact: true }).click();
  await until(() => visible(page2, "公開の返信になります（ほかの人にも見えます）"), "会話が開かない", 10_000);
  // 会話のパネルの ＋ を長押しすると、すぐ ❤️（いつもの投稿の操作と同じ）
  await page2.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  await until(async () => (await query({ kinds: [7], authors: [me.pk] })).length > 0, "リアクションがリレーに届かない");
  await until(async () => (await page2.getByTestId("plaza-fx-heart").count()) > 0, "♥ の演出が出ない", 5000);
  await page.close();
  return page2;
});

test("広場：同じ話題の人は 1 つの輪に集まって看板が立ち、順に話す。上の「いまの話題」から輪へ移れる", async () => {
  const me = user("e2e-circle-me");
  const [a, b, c, d, e, f] = ["a", "b", "c", "d", "e", "f"].map((x) => user(`e2e-circle-${x}`));
  await Promise.all([me, a, b, c, d, e, f].map(profile));
  await note(a, "焚き火でマシュマロを焼いた #e2ecamp", 300);
  await note(b, "キャンプの夜は星がきれい #e2ecamp", 200);
  await note(c, "テントを張りました #e2ecamp", 100);
  // 同じ投稿への返信は「やりとり」の輪
  const root = await note(d, "ラーメンの話", 400);
  await publish(e, { kind: 1, created_at: now() - 50, content: "味噌がいちばん", tags: [["e", root.id, "", "root"], ["p", d.pk]] });
  // 話題のない人は輪に入らない
  await note(f, "ひとりで散歩", 30);
  await contacts(me, [a, b, c, d, e, f]);
  const page = await open(me, { prefs: { lastFeed: "plaza" } });
  await page.getByLabel("フォローの広場にいる人：6人").waitFor({ timeout: 15_000 });
  // 話の輪の看板と、上の「いまの話題」（スマホでは広場を広く見せるため、たたんである。💬 で出す）
  await page.getByLabel(/^話の輪：#e2ecamp、3人/).waitFor({ timeout: 15_000 });
  await page.getByLabel(/^話の輪：「ラーメンの話」、2人/).waitFor({ timeout: 10_000 });
  if ((await page.getByLabel("いまの話題", { exact: true }).count()) > 0) throw new Error("スマホで、話題のカードが初めから出ている");
  await page.getByRole("button", { name: "話題のカードを出す" }).click();
  await page.getByRole("button", { name: /^#e2ecamp 3人/ }).waitFor();
  if ((await page.getByLabel(/^話の輪：.*ひとりで散歩/).count()) > 0) throw new Error("話題のない人に看板が立っている");
  // 輪の人は看板のそばに集まっている
  const sign = await page.getByLabel(/^話の輪：#e2ecamp/).boundingBox();
  for (const u of [a, b, c]) {
    await until(async () => {
      const box = await page.getByLabel(`${u.name}（押すとリアクション・話しかける）`).boundingBox();
      return Math.hypot(box.x + box.width / 2 - (sign.x + sign.width / 2), box.y + box.height - sign.y) < 230;
    }, `${u.name} が #e2ecamp の輪に集まっていない`, 8000);
  }
  // 輪では 1 人ずつ話す（話している人の頭に印が 1 つ。聞いている人は「…」も出さない）。言葉は看板に出る。しばらくすると次の人の番になる
  const texts = { [a.name]: "焚き火でマシュマロを焼いた #e2ecamp", [b.name]: "キャンプの夜は星がきれい #e2ecamp", [c.name]: "テントを張りました #e2ecamp" };
  const speaking = async () => {
    const out = [];
    for (const [name, text] of Object.entries(texts)) if ((await page.getByLabel(`${name}：${text}`, { exact: true }).count()) > 0) out.push(name);
    return out;
  };
  let first = [];
  await until(async () => (first = await speaking()).length === 1, "輪の中で話している人が 1 人ではない", 8000);
  if ((await page.getByLabel(/^e2e-circle-[abc] の投稿：/).count()) > 0) throw new Error("輪で聞いている人に「…」が出ている");
  await until(async () => (await page.getByLabel(/^話の輪：#e2ecamp/).innerText()).includes(texts[first[0]].slice(0, 6)), "看板に、いま話している人の言葉が出ない", 4000);
  await until(async () => {
    const now2 = await speaking();
    return now2.length === 1 && now2[0] !== first[0];
  }, "輪の中で次の人に順番が回らない", 10_000);
  // 看板を押すと、輪の人がそれぞれ何を話しているかの一覧
  await page.getByLabel(/^話の輪：#e2ecamp/).click();
  await until(() => visible(page, "#e2ecamp（3人）"), "看板を押しても、輪の人の話の一覧が出ない");
  for (const u of [a, b, c]) if (!(await page.getByRole("button", { name: u.name, exact: true }).count())) throw new Error(`輪の人の一覧に ${u.name} がいない`);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  // 「いまの話題」の札を押すと、その輪が見えるところへすべる
  await page.getByRole("button", { name: /^「ラーメンの話」 2人/ }).click();
  await until(async () => {
    const box = await page.getByLabel(/^話の輪：「ラーメンの話」/).boundingBox();
    return box && box.x > 0 && box.x + box.width < 390 && box.y > 80 && box.y < 760;
  }, "「いまの話題」を押しても、その輪が見えるところへ移らない", 5000);
  return page;
});

test("けむりを見る：上の棒は時間とともになめらかに伸び、押しているあいだは止まる。上へはらうと返事の欄、紙飛行機で DM に送れる", async () => {
  const me = user("e2e-storybar-me");
  const friend = user("e2e-storybar-friend");
  await profile(friend);
  await contacts(me, [friend]);
  // 文字だけの Kemuri は、文が長いほど長く見せる（この長さなら 12 秒）
  const long = "棒の伸びを見るけむり。" + "ゆっくり読んでください。".repeat(10);
  await publish(friend, { kind: 20, content: long, created_at: now() - 30, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  const page = await open(me);
  await page.getByLabel(/^e2e-storybar-friend の Kemuri/).first().click({ timeout: 15_000 });
  await until(() => visible(page, /^棒の伸びを見るけむり/), "けむりが出ない", 15_000);
  // いま伸びている棒の長さ（scaleX）
  const scale = () =>
    page.evaluate(() => {
      const row = document.querySelector('[aria-label^="Kemuri の進み"]');
      const fill = row?.children[0]?.firstElementChild;
      const m = fill ? getComputedStyle(fill).transform : "";
      const v = m.startsWith("matrix(") ? Number(m.slice(7).split(",")[0]) : 1;
      return Number.isFinite(v) ? v : 0;
    });
  await sleep(700);
  const a = await scale();
  await sleep(700);
  const b = await scale();
  if (!(b > a + 0.03)) throw new Error(`上の棒が伸びていない（${a} → ${b}）`);
  // 押しているあいだは止まる
  await page.mouse.move(250, 420);
  await page.mouse.down();
  await sleep(600);
  const c = await scale();
  await sleep(900);
  const d = await scale();
  await page.mouse.up();
  if (Math.abs(d - c) > 0.02) throw new Error(`押しているのに棒が伸びた（${c} → ${d}）`);
  // 上へはらうと返事の欄に入る（打っているあいだは止まる）
  await page.mouse.move(195, 560);
  await page.mouse.down();
  await page.mouse.move(195, 420, { steps: 10 });
  await page.mouse.up();
  await until(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Kemuri にコメント"), "上へはらってもコメントの欄に入らない", 5000);
  await page.evaluate(() => document.activeElement?.blur());
  // 紙飛行機：DM で送る画面が開く
  await page.getByLabel("この Kemuri を DM で送る").click();
  await until(() => page.url().includes("/dm-share"), "紙飛行機を押しても DM で送る画面が開かない");
  return page;
});

test("広場：話題のカードに顔ぶれとそれぞれのひとことが出て、「一覧」で話題ごとにだれが何を書いたかを見られ、押すと話しかける", async () => {
  const me = user("e2e-digest-me");
  const [a, b, c, f] = ["a", "b", "c", "f"].map((x) => user(`e2e-digest-${x}`));
  await Promise.all([me, a, b, c, f].map(profile));
  await note(a, "朝の焚き火はあたたかい #e2edigest", 300);
  await note(b, "コーヒーをいれました #e2edigest", 200);
  await note(c, "薪を割っています #e2edigest", 100);
  await note(f, "ひとりで散歩中", 30);
  await contacts(me, [a, b, c, f]);
  const page = await open(me, { prefs: { lastFeed: "plaza" } });
  await page.getByLabel("フォローの広場にいる人：4人").waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "話題のカードを出す" }).click();
  // 話題のカード：話題・人数のあとに、輪の人のひとこと
  const card = page.getByRole("button", { name: /^#e2edigest 3人。/ });
  await card.waitFor({ timeout: 15_000 });
  // 名前はプロフィールが届いたら出る
  await until(async () => {
    const label = (await card.getAttribute("aria-label")) ?? "";
    return [a, b, c].every((u) => label.includes(`${u.name}：`));
  }, "話題のカードに、輪の人の名前とひとことが出ない", 10_000);
  await page.getByRole("button", { name: /^ひとりで話している人 1人/ }).waitFor();
  // 一覧（右上の「⋯」から）：話題ごとに、だれが何を書いたか
  await page.getByRole("button", { name: "広場のメニュー" }).click();
  await page.getByRole("button", { name: /^広場のようす/ }).click();
  await page.getByLabel("広場のようす", { exact: true }).waitFor();
  await page.getByRole("button", { name: /^話題：#e2edigest、3人/ }).waitFor();
  for (const [u, t] of [[a, "朝の焚き火はあたたかい"], [b, "コーヒーをいれました"], [c, "薪を割っています"], [f, "ひとりで散歩中"]])
    await page.getByRole("button", { name: new RegExp(`^${u.name}：${t}.*。押すと話しかける$`) }).waitFor({ timeout: 5000 });
  // 押すと一覧を閉じ、その人に話しかける（広場の吹き出しにも同じ名前とひとことが出るので、一覧の行を「押すと話しかける」で選ぶ）
  await page.getByRole("button", { name: new RegExp(`^${f.name}：ひとりで散歩中.*。押すと話しかける$`) }).click();
  await until(async () => (await page.getByLabel("広場のようす", { exact: true }).count()) === 0, "人を押しても一覧が閉じない");
  await page.getByLabel(`${f.name} に話しかける`).waitFor({ timeout: 10_000 });
  return page;
});

test("広場：下の「いまの声」に新しい順に並び、新着を押すとその人へ。届いた反応は数と演出に、返信した人は歩いてくる。人を押すと札からすぐ 😂 を付けられる", async () => {
  const me = user("e2e-voice-me");
  const [a, b, c, d] = ["a", "b", "c", "d"].map((x) => user(`e2e-voice-${x}`));
  await Promise.all([me, a, b, c, d].map(profile));
  // a は 2 時間前（はじめて開いたときは、30 分前までを読んだことにする）、b は 5 分前（新着）
  await note(a, "昔の焚き火のはなし", 7200);
  const postB = await note(b, "いま丘の上にいます", 300);
  await contacts(me, [a, b, c]);
  const page = await open(me, { prefs: { lastFeed: "plaza" } });
  await page.getByLabel("フォローの広場にいる人：2人").waitFor({ timeout: 15_000 });
  // いまの声：新しい順。b は新着、a は読んだもの
  const voice = (u, text, unread) => page.getByRole("button", { name: `いまの声：${u.name}「${text}」${unread ? "（新着）" : ""}`, exact: true });
  await voice(b, "いま丘の上にいます", true).waitFor({ timeout: 10_000 });
  await voice(a, "昔の焚き火のはなし", false).waitFor();
  if ((await voice(b, "いま丘の上にいます", true).boundingBox()).x > (await voice(a, "昔の焚き火のはなし", false).boundingBox()).x)
    throw new Error("いまの声が新しい順に並んでいない");
  // 新着を押すと、その人のところへすべり、新着の印が消える
  await page.getByRole("button", { name: "次の新しい声へ（新着 1）" }).click();
  await voice(b, "いま丘の上にいます", false).waitFor({ timeout: 5000 });
  if ((await page.getByRole("button", { name: /^次の新しい声へ/ }).count()) > 0) throw new Error("新着を押しても、新着の数が残っている");

  // 新しく話した人は、広場の端から入ってきて「NEW」が付き、いまの声に新着として出る
  const postC = await note(c, "いま着きました", 0);
  await page.getByLabel("フォローの広場にいる人：3人").waitFor({ timeout: 15_000 });
  await page.getByTestId("plaza-fresh").first().waitFor({ timeout: 5000 });
  await voice(c, "いま着きました", true).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "次の新しい声へ（新着 1）" }).waitFor();

  // 本当に届いた反応：フォローしていない d が b の投稿に 🎉 とリポスト → b のまわりに演出が出て、吹き出しに数
  await sleep(1500);
  await publish(d, { kind: 7, content: "🎉", tags: [["e", postB.id], ["p", b.pk]] });
  await until(async () => (await page.getByTestId("plaza-fx-heart").count()) > 0, "届いたリアクションの演出が出ない", 10_000);
  await until(() => visible(page, /🎉1/), "吹き出しに、届いたリアクションの数が出ない", 10_000);
  await sleep(900);
  await publish(d, { kind: 6, content: "", tags: [["e", postB.id, ""], ["p", b.pk]] });
  await until(async () => (await page.getByTestId("plaza-fx-repost").count()) > 0, "届いたリポストの演出が出ない", 10_000);
  // 返信した人（広場にいる a）は、返信した相手（b）のところへ歩いてくる
  await publish(a, { kind: 1, created_at: now(), content: "いいね、そっちへ行きます", tags: [["e", postB.id, "", "root"], ["p", b.pk]] });
  await until(async () => {
    const ba = await page.getByLabel("e2e-voice-a（押すとリアクション・話しかける）").boundingBox();
    const bb = await page.getByLabel("e2e-voice-b（押すとリアクション・話しかける）").boundingBox();
    return !!ba && !!bb && Math.hypot(ba.x - bb.x, ba.y - bb.y) < 150;
  }, "返信した人が、返信した相手のところへ歩いてこない", 12_000);

  // 人を押すと札：😂 を押すと、その人の吹き出しの投稿にリアクション（kind 7「😂」）が上がり、札は閉じる
  await page.getByLabel("e2e-voice-c（押すとリアクション・話しかける）").click();
  await page.getByTestId("plaza-quick-react").waitFor();
  await page.getByRole("button", { name: "e2e-voice-cの投稿に笑う" }).click();
  await until(
    async () => (await query({ kinds: [7], authors: [me.pk] })).some((e) => e.content === "😂" && e.tags.some((t) => t[0] === "e" && t[1] === postC.id)),
    "札の 😂 がリレーに届かない",
  );
  if ((await page.getByTestId("plaza-quick-react").count()) > 0) throw new Error("リアクションしても札が閉じない");
  await until(async () => (await page.getByTestId("plaza-fx-heart").count()) > 0, "自分の 😂 の演出が出ない", 8000);
  // 札は、地面を押すと閉じる（歩かない）
  await page.getByLabel("e2e-voice-a（押すとリアクション・話しかける）").click();
  await page.getByTestId("plaza-quick-react").waitFor();
  await page.keyboard.press("Escape");
  await until(async () => (await page.getByTestId("plaza-quick-react").count()) === 0, "Esc で札が閉じない");

  // 読んだ印は、開き直しても残る（b は押した、c は 😂 を付けた）
  await page.reload();
  await page.getByLabel(/^フォローの広場にいる人：/).waitFor({ timeout: 15_000 });
  await voice(b, "いま丘の上にいます", false).waitFor({ timeout: 10_000 });
  await voice(c, "いま着きました", false).waitFor({ timeout: 10_000 });

  // フォロー・日本語の切り替え
  await page.getByRole("button", { name: "広場：日本語" }).click();
  await page.getByLabel(/^日本語の広場にいる人：/).waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "広場：フォロー" }).click();
  await page.getByLabel(/^フォローの広場にいる人：/).waitFor({ timeout: 15_000 });
  return page;
});

test("下のメニュー：5 つのタブ（マイページで自分のプロフィール）、投稿のボタンはホームとマイページに浮かび、読み進めると沈む。長押しで並べ替え、「マイページ」は動かさずに離すとアカウントの切り替え", async () => {
  const me = user("e2e-tabs");
  await profile(me);
  const friend = user("e2e-tabs-friend");
  await profile(friend);
  for (let i = 0; i < 12; i++) await note(friend, `下のメニューの確認 ${i + 1}\n\n長めの本文で一覧を下へ読み進められるように`, 60 + i);
  await note(me, "マイページに出る自分の投稿", 30);
  await contacts(me, [friend]);
  const page = await open(me);
  const tab = (name) => page.getByRole("tab", { name: new RegExp(`^${name}`) }).last();
  const NAMES = ["ホーム", "通知", "DM", "メニュー", "マイページ"];
  const order = async (p = page) => {
    const xs = await Promise.all(NAMES.map(async (n) => (await p.getByRole("tab", { name: new RegExp(`^${n}`) }).last().boundingBox()).x));
    return NAMES.map((n, i) => [n, xs[i]]).sort((a, b) => a[1] - b[1]).map((x) => x[0]).join(",");
  };
  if ((await order()) !== "ホーム,通知,DM,メニュー,マイページ") throw new Error(`初めの並びが違う：${await order()}`);
  const fab = () => page.getByRole("button", { name: "投稿する（のろしを上げる）" }).filter({ visible: true });
  const fabShown = async () => {
    const b = fab().first();
    if ((await b.count()) === 0) return false;
    return page.evaluate((el) => {
      // 浮かせた入れもの（ボタンの親）の透明度で見る（沈めたときは 0）
      let n = el;
      while (n && n !== document.body) {
        if (Number(getComputedStyle(n).opacity) < 0.5) return false;
        n = n.parentElement;
      }
      return true;
    }, await b.elementHandle());
  };
  // ホーム：投稿のボタンは下のメニューの上に浮かぶ（下のメニューの中ではない）
  await until(fabShown, "ホームに投稿のボタンがない");
  const fb = await fab().first().boundingBox();
  const hb = await tab("ホーム").boundingBox();
  if (fb.y + fb.height > hb.y - 4) throw new Error(`投稿のボタンが下のメニューに重なっている（ボタンの下 ${fb.y + fb.height}・タブの上 ${hb.y}）`);
  // 下へ読み進めると沈み、上へ戻すと出る
  await until(() => visible(page, "下のメニューの確認 1"), "ホームに投稿が出ない", 15_000);
  await page.mouse.move(195, 450);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 300);
    await sleep(150);
  }
  await until(async () => !(await fabShown()), "下へ読み進めても、投稿のボタンが沈まない", 4000);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -300);
    await sleep(150);
  }
  await until(fabShown, "上へ戻しても、投稿のボタンが出ない", 4000);
  // 通知には出さない
  await tab("通知").click();
  await sleep(600);
  if (await fabShown()) throw new Error("通知の画面に投稿のボタンが出ている");
  // マイページ：自分のプロフィール。右上に QR コードと設定、メニューには設定・編集のカードがない
  await tab("マイページ").click();
  await until(async () => (await page.getByRole("button", { name: "設定", exact: true }).filter({ visible: true }).count()) > 0, "マイページの右上に設定がない");
  await until(async () => (await page.getByRole("button", { name: "QR コード", exact: true }).filter({ visible: true }).count()) > 0, "マイページの右上に QR コードがない");
  await until(() => visible(page, "マイページに出る自分の投稿"), "マイページに自分の投稿が出ない");
  // 投稿のボタンは、名刺を読み過ぎるまで出さない（はじめから出すと、名刺の右下の共有・足あとのボタンに重なって押せなかった。2026-11-25 iPhone で確かめた）
  await sleep(600);
  if (await fabShown()) throw new Error("マイページを開いた直後に、名刺のボタンに重なる投稿のボタンが出ている");
  await page.getByRole("button", { name: "設定", exact: true }).filter({ visible: true }).first().click();
  await until(() => page.url().includes("/settings"), "マイページの設定を押しても、設定が開かない");
  await page.goBack();
  await tab("メニュー").click();
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューに機能の一覧が出ない");
  // 設定はメニューのマス目にもある（2026-11-02 本人の依頼「設定の項目はメニューに入れるべき」。マイページの右上からも開ける）
  if ((await page.getByRole("button", { name: "設定", exact: true }).filter({ visible: true }).count()) === 0) throw new Error("メニューのマス目に設定がない");
  // 「DM」を長押しして、左へ 2 つ分動かして離す
  const box = await tab("DM").boundingBox();
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await sleep(700);
  await until(() => visible(page, "左右に動かして並べ替え"), "長押ししても、並べ替えの案内が出ない", 3000);
  await page.mouse.move(cx - box.width * 2, cy, { steps: 12 });
  await page.mouse.up();
  await until(async () => (await order()) === "DM,ホーム,通知,メニュー,マイページ", `並びが変わらない（${await order()}）`, 4000);
  // 開き直しても残る。ふつうに押せばその画面へ移る
  await page.goto(BASE);
  await tab("通知").waitFor({ timeout: 15_000 });
  if ((await order()) !== "DM,ホーム,通知,メニュー,マイページ") throw new Error(`開き直すと並びが戻る：${await order()}`);
  await tab("DM").click();
  await until(() => visible(page, "メッセージ"), "並べ替えたあと、タブを押しても画面が変わらない");
  // 「マイページ」を長押しして、動かさずに離すと、アカウントの切り替え
  const mb = await tab("マイページ").boundingBox();
  await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2);
  await page.mouse.down();
  await sleep(700);
  await page.mouse.up();
  await until(() => visible(page, "アカウントを切り替え"), "「マイページ」を長押しして離しても、アカウントの切り替えが出ない");
  // 前の版（4 つのタブ）で並べ替えていた人は、その並びのうしろにマイページを足す
  const old = await open(user("e2e-tabs-old"), { prefs: { tabOrder: ["dm", "me", "index", "alerts"] } });
  await old.getByRole("tab", { name: /^通知/ }).last().waitFor({ timeout: 15_000 });
  if ((await order(old)) !== "DM,メニュー,ホーム,通知,マイページ") throw new Error(`前の版の並びが引き継がれない：${await order(old)}`);
  await old.close();
  return page;
});

test("プロフィールの名刺：真ん中の名刺に名刺の色・よく話すこと・確かめた GitHub・のろしの記録。つながりのカード・よくもらうスタンプ・名刺のうら・フォローしているタグは出さない", async () => {
  const me = user("e2e-card-me");
  const friend = user("e2e-card-friend");
  const both = user("e2e-card-both");
  await profile(me);
  await profile(both);
  // 名刺の色はラベンダー
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "名刺の友だち", noroshi_color: "lavender" }) });
  const gist = "aa11bb22cc33dd44ee55ff66";
  const fakeGist = "ff11ee22dd33cc44bb55aa66";
  // つながり：GitHub（gist で確かめられる）・X（申告）・別人の gist（確かめて合わない → 出さない）
  await publish(friend, {
    kind: 10011,
    content: "",
    tags: [
      ["i", "github:friend-gh", gist],
      ["i", "twitter:friend_x", "1234567890"],
      ["i", "github:someone-else", fakeGist],
    ],
  });
  for (let i = 0; i < 3; i++) await publish(friend, { kind: 1, created_at: now() - 600 - i, content: `ビットコインの話 ${i} #bitcoin`, tags: [["t", "bitcoin"]] });
  await publish(friend, { kind: 1, created_at: now() - 900, content: "ラーメン #ramen", tags: [["t", "ramen"]] });
  await publish(friend, { kind: 1, created_at: now() - 901, content: "またラーメン #ramen", tags: [["t", "Ramen"]] });
  // やりとり：自分から相手へ、相手から自分へ
  const mine = await note(me, "はじめまして", 86400 * 3);
  await publish(friend, { kind: 1, created_at: now() - 86400 * 2, content: "よろしく！", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  await publish(friend, { kind: 7, created_at: now() - 3600, content: "🔥", tags: [["e", mine.id], ["p", me.pk]] });
  // フォロー：おたがいに、どちらも both をフォロー
  await contacts(me, [friend, both]);
  await contacts(friend, [me, both]);
  // フォローしているタグ（kind 10015）はプロフィールに出さない（2026-11-01 本人の依頼）
  await publish(friend, { kind: 10015, content: "", tags: [["t", "followedtagx"]] });

  const page = await open(me);
  // GitHub の gist のまね（持ち主と本文の npub を確かめる）
  await page.route("https://api.github.com/gists/**", (route) => {
    const id = route.request().url().split("/").pop();
    const owner = id === gist ? "friend-gh" : "someone-else";
    const content = id === gist ? `Verifying that I control the following Nostr public key: ${nip19.npubEncode(friend.pk)}` : "nothing here";
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ owner: { login: owner }, files: { "nostr.md": { content } } }) });
  });
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, "名刺の友だち"), "プロフィールが出ない", 15_000);
  // 3 よく話すこと（2 回以上のタグ。大文字・小文字は同じとみる）
  await until(() => visible(page, "#bitcoin"), "よく話すことに #bitcoin が出ない");
  if (!(await visible(page, "#ramen"))) throw new Error("よく話すことに #ramen が出ない（大文字・小文字をまとめていない）");
  // 2 本人の確かめ：GitHub は ✓、X は申告、合わない gist は出さない
  await until(async () => (await page.getByLabel(/^GitHub friend-gh、本人の確認済み$/).count()) > 0, "確かめた GitHub に ✓ が付かない");
  if ((await page.getByLabel(/^X @friend_x、本人の申告/).count()) === 0) throw new Error("X のつながりが申告として出ない");
  await sleep(500);
  if ((await page.getByLabel(/someone-else/).count()) > 0) throw new Error("確かめて合わなかった GitHub を出している");
  // 4 名刺の色：よく話すことの札などが、その人の色（ラベンダー）で塗られる
  const hasLavender = await page.evaluate(() => [...document.querySelectorAll("*")].some((n) => getComputedStyle(n).backgroundColor === "rgb(240, 234, 254)" || getComputedStyle(n).color === "rgb(138, 99, 240)"));
  if (!hasLavender) throw new Error("名刺の色（ラベンダー）がどこにも使われていない");
  // フォローの関係は名前の下の札だけ（あなたとのつながりのカードは出さない）
  await until(() => visible(page, "フォローされています"), "フォローされていることが出ない");
  if ((await visible(page, "あなたとのつながり")) || (await visible(page, "はじめてのやりとり"))) throw new Error("あなたとのつながりのカードが残っている");
  // 7 のろしの記録（よくもらうスタンプは出さない）
  if (!(await visible(page, "のろしの記録"))) throw new Error("のろしの記録が出ない");
  if (await visible(page, "よくもらうスタンプ")) throw new Error("よくもらうスタンプが残っている");
  // 名刺のうら・フォローしているタグは出さない（2026-11-01 本人の依頼）
  if ((await page.getByLabel("名刺を裏返して QR コードを見る").count()) > 0 || (await visible(page, "名刺のうら"))) throw new Error("名刺のうらが残っている");
  if ((await visible(page, "フォローしているタグ")) || (await visible(page, "#followedtagx"))) throw new Error("フォローしているタグが残っている");
  // 3 タグを押すと、その人のそのタグの投稿
  await page.getByLabel(/^よく話すこと #bitcoin/).first().click();
  await until(() => visible(page, "名刺の友だち の投稿"), "タグの画面が、その人の投稿にしぼられていない");
  await until(() => visible(page, "ビットコインの話 0"), "その人の #bitcoin の投稿が出ない");
  return page;
});

test("やわらかい動き：プロフィールのタブを替えても、名刺がもう一度浮かび上がらない。投稿・返信・いいねのあいだは名刺を作り直さない", async () => {
  const me = user("e2e-soft-tab-me");
  const friend = user("e2e-soft-tab-friend");
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "タブの友だち" }) });
  await note(friend, "タブの友だちの投稿", 120);
  const page = await open(me);
  await watchAnims(page);
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, "タブの友だちの投稿"), "プロフィールの投稿が出ない", 15_000);
  // 開いたときは、名刺の数のタイルがぽんっと出る（Enter.web.tsx の pop）
  const pop = (a) => /scale\(0\.6/.test(a.frames);
  await until(async () => (await anims(page)).some(pop), "開いたときに、名刺の数のタイルが出てこない", 3000);
  await sleep(900);
  // 投稿 → いいね：同じ一覧のまま（名刺の名前の部品が、画面に残ったまま）
  await page.evaluate(() => {
    window.__nameEl = document.querySelector('[data-testid="profile-layout-card"]');
    window.__anims.length = 0;
  });
  await page.getByRole("tab", { name: "いいね" }).click();
  await until(() => visible(page, "いいねした投稿はまだありません"), "いいねのタブが開かない", 15_000);
  if (!(await page.evaluate(() => !!window.__nameEl && window.__nameEl.isConnected))) throw new Error("いいねのタブに替えたら、名刺を作り直した");
  // 画像のタブ（別の一覧）に替えても、名刺・タイルはもう動かない
  await page.getByRole("tab", { name: "画像" }).click();
  await until(() => visible(page, "画像の投稿はまだありません"), "画像のタブが開かない", 15_000);
  await sleep(700);
  if ((await anims(page)).some(pop)) throw new Error("タブを替えたら、名刺の数のタイルがもう一度ぽんっと出た");
  return page;
});

test("名刺を交換：交換の QR（satsosnostr://meet/…）を開くと、押したときだけフォローして会った日を残し、つながりに出る。「自分の名刺も見せる」は自分の QR の「名刺を交換」", async () => {
  const me = user("e2e-meet-me");
  const friend = user("e2e-meet-friend");
  await profile(me);
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "会った人" }) });
  await contacts(me, []);
  const page = await open(me);
  await goInApp(page, `/meet/${nip19.npubEncode(friend.pk)}`);
  await until(() => visible(page, "会った人"), "名刺の交換の画面が出ない", 15_000);
  await sleep(800);
  // 開いただけではフォローしない
  const before = (await query({ kinds: [3], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
  if (before?.tags.some((t) => t[1] === friend.pk)) throw new Error("開いただけでフォローしている");
  await page.getByRole("button", { name: "フォローして、会った日を残す" }).click();
  await until(async () => {
    const latest = (await query({ kinds: [3], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
    return !!latest?.tags.some((t) => t[1] === friend.pk);
  }, "押してもフォローしない");
  await until(() => visible(page, "に名刺を交換しています"), "会った日が残らない");
  await page.getByRole("button", { name: /のプロフィールを見る$/ }).click();
  await until(() => visible(page, /^名刺を交換した日 /), "プロフィールに名刺を交換した日が出ない", 15_000);
  // 自分の名刺も見せる → 自分の QR の画面が「名刺を交換」で開く
  await goInApp(page, `/meet/${nip19.npubEncode(friend.pk)}`);
  await page.getByRole("button", { name: "自分の名刺も見せる" }).click();
  await until(async () => (await page.getByRole("tab", { name: "名刺を交換", selected: true }).count()) > 0, "自分の QR の画面で、名刺を交換を選んでいない");
  // ほかの人の QR には「名刺を交換」を出さない
  await goInApp(page, `/qr/${friend.pk}`);
  await until(() => visible(page, "会った人"), "ほかの人の QR の画面が出ない", 15_000);
  if ((await page.getByRole("tab", { name: "名刺を交換" }).count()) > 0) throw new Error("ほかの人の QR に、名刺を交換を出している");
  return page;
});

test("プロフィールの編集：名刺の色を選んで保存し、GitHub の gist を確かめてからつながり（kind 10011）を公開する", async () => {
  const me = user("e2e-card-edit");
  await publish(me, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "card-edit", other: "残す" }) });
  const page = await open(me);
  const gist = "0123456789abcdef0123";
  let gistBody = "まだ書いていない";
  await page.route("https://api.github.com/gists/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ owner: { login: "me-gh" }, files: { "a.md": { content: gistBody } } }) }),
  );
  await goInApp(page, "/profile-edit");
  await until(async () => (await page.getByLabel("名刺の色：ラベンダー").count()) > 0, "名刺の色を選べない", 15_000);
  await page.getByLabel("名刺の色：ラベンダー").click();
  await page.getByRole("button", { name: "署名して保存" }).click();
  await until(async () => {
    const k0 = (await query({ kinds: [0], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
    const c = k0 ? JSON.parse(k0.content) : {};
    return c.noroshi_color === "lavender" && c.other === "残す";
  }, "名刺の色がプロフィールに書かれない（またはほかの項目が消えた）");
  // GitHub：gist に証明がないうちは公開しない
  await goInApp(page, "/profile-edit");
  await until(async () => (await page.getByLabel("GitHub のユーザー名").count()) > 0, "GitHub の欄がない", 15_000);
  await page.getByLabel("GitHub のユーザー名").fill("me-gh");
  await page.getByLabel("gist の URL").fill(`https://gist.github.com/me-gh/${gist}`);
  await page.getByRole("button", { name: "確かめて公開" }).click();
  await until(() => visible(page, "gist に証明の文が見つかりませんでした"), "証明のない gist で、断らない");
  if ((await query({ kinds: [10011], authors: [me.pk] })).length > 0) throw new Error("確かめられないのに公開した");
  gistBody = `Verifying that I control the following Nostr public key: ${nip19.npubEncode(me.pk)}`;
  await page.getByRole("button", { name: "確かめて公開" }).click();
  await until(async () => {
    const ev = (await query({ kinds: [10011], authors: [me.pk] }))[0];
    return !!ev?.tags.some((t) => t[0] === "i" && t[1] === "github:me-gh" && t[2] === gist);
  }, "つながり（kind 10011）が公開されない");
  return page;
});

test("プロフィールの形：バナーが大きく見え、本人の選んだ形（ポスター）で出る。見る人は自分の形に固定でき、編集で選んだ形が kind 0 に入る", async () => {
  const me = user("e2e-layout-me");
  const friend = user("e2e-layout-friend");
  await profile(me);
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "ポスターの人", banner: `${BASE}/e2e/noroshi-art.png`, noroshi_layout: "poster" }) });
  await contacts(me, [friend]);
  const page = await open(me);
  await goInApp(page, `/user/${friend.pk}`);
  await until(async () => (await page.getByTestId("profile-layout-poster").count()) > 0, "本人の選んだ形（ポスター）で出ない", 15_000);
  // バナーは幅いっぱいに大きく（前は 140 のうち 40 が名刺に隠れていた）
  const banner = page.getByLabel("バナー画像を拡大").filter({ visible: true }).first();
  await until(async () => ((await banner.boundingBox().catch(() => null))?.height ?? 0) >= 240, "ポスターのバナーが大きく出ない");
  // 見る人の設定で「すっきり」に固定する
  await goInApp(page, "/look");
  await page.getByRole("radio", { name: "人のプロフィールの形：すっきり" }).click();
  await goInApp(page, `/user/${friend.pk}`);
  await until(async () => (await page.getByTestId("profile-layout-simple").count()) > 0, "見る人の形（すっきり）に変わらない", 15_000);
  // 名刺の形でも、バナーはほとんど見える（名刺が重なるのは下の端だけ）
  await goInApp(page, "/look");
  await page.getByRole("radio", { name: "人のプロフィールの形：名刺" }).click();
  await goInApp(page, `/user/${friend.pk}`);
  await until(async () => (await page.getByTestId("profile-layout-card").count()) > 0, "名刺の形に変わらない", 15_000);
  const box = await page.getByLabel("バナー画像を拡大").filter({ visible: true }).first().boundingBox();
  if (!box || box.height < 150) throw new Error(`名刺の形のバナーが低い（${box?.height}）`);
  // 自分のプロフィールの形を選んで保存
  await goInApp(page, "/profile-edit");
  await until(async () => (await page.getByLabel("プロフィールの形：ひろびろ").count()) > 0, "プロフィールの形を選べない", 15_000);
  await page.getByLabel("プロフィールの形：ひろびろ").click();
  await page.getByRole("button", { name: "署名して保存" }).click();
  await until(async () => {
    const k0 = (await query({ kinds: [0], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
    return !!k0 && JSON.parse(k0.content).noroshi_layout === "wide";
  }, "選んだ形が kind 0 の noroshi_layout に入らない");
  return page;
});

test("安全：知らない人の返信はたたまれて「見る」で出る。フォローのフォローは出す。籠城モードでは知らない人を出さない", async () => {
  const me = user("e2e-shield-me");
  const friend = user("e2e-shield-friend");
  const fof = user("e2e-shield-fof");
  const stranger = user("e2e-shield-stranger");
  for (const u of [me, friend, fof, stranger]) await profile(u);
  await contacts(me, [friend]);
  await contacts(friend, [fof]);
  const root = await note(me, "安全のテストの投稿", 120);
  await publish(fof, { kind: 1, created_at: now() - 60, content: "フォローのフォローの返信です", tags: [["e", root.id, "", "root"], ["p", me.pk]] });
  await publish(stranger, { kind: 1, created_at: now() - 50, content: "知らない人の返信です", tags: [["e", root.id, "", "root"], ["p", me.pk]] });
  const page = await open(me);
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "フォローのフォローの返信です"), "フォローのフォローの返信が出ない", 15_000);
  await until(() => visible(page, "知らない人・スパムらしい返信 1 件をたたんでいます"), "知らない人の返信がたたまれない", 15_000);
  if (await visible(page, "知らない人の返信です")) throw new Error("たたんだ返信が見えている");
  await page.getByRole("button", { name: /知らない人・スパムらしい返信 1 件を見る/ }).click();
  await until(() => visible(page, "知らない人の返信です"), "「見る」を押しても出ない");
  // 通知も、知らない人のものはたたむ
  await goInApp(page, "/alerts");
  await until(() => visible(page, "知らない人からの通知 1 件をたたんでいます"), "知らない人の通知がたたまれない", 15_000);
  // 籠城モード：知らない人を出さない
  await goInApp(page, "/settings?section=safety");
  await page.getByLabel("籠城モードを 1 時間").click();
  await until(() => visible(page, "籠城モード（籠城中）"), "籠城モードにならない");
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "安全の設定で、1 件の返信を出していません"), "籠城中に知らない人の返信を出している", 15_000);
  await goInApp(page, "/");
  await until(() => visible(page, /籠城中・知らない人を止めています/), "ホームに籠城中の札が出ない", 15_000);
  // 「この人は大丈夫」にした人はたたまない
  await goInApp(page, "/settings?section=safety");
  await page.getByRole("button", { name: "城門を開ける（解除）" }).click();
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "知らない人・スパムらしい返信 1 件をたたんでいます"), "解除しても戻らない", 15_000);
  return page;
});

test("安全：知らない人の DM はリクエストに分かれて未読に数えない。スパムらしい投稿・フォローしている人の通報した人はたたむ・出さない", async () => {
  const me = user("e2e-shield2-me");
  const friend = user("e2e-shield2-friend");
  const stranger = user("e2e-shield2-stranger");
  const spammer = user("e2e-shield2-spammer");
  const bad = user("e2e-shield2-bad");
  for (const u of [me, friend, stranger, spammer, bad]) await profile(u);
  await contacts(me, [friend]);
  await contacts(friend, [me]);
  await sendRaw(nip17.wrapEvent(stranger.sk, { publicKey: me.pk }, "知らない人からのお誘いです"));
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "友だちからの DM です"));
  // スパムらしい：ハッシュタグが多すぎる
  const many = Array.from({ length: 12 }, (_, i) => ["t", i === 0 ? "shieldtest" : `spam${i}`]);
  await publish(spammer, { kind: 1, created_at: now() - 30, content: "安いよ安いよ #shieldtest", tags: many });
  await publish(bad, { kind: 1, created_at: now() - 20, content: "通報された人の投稿 #shieldtest", tags: [["t", "shieldtest"]] });
  await publish(friend, { kind: 1984, created_at: now() - 10, content: "", tags: [["p", bad.pk, "spam"]] });
  const page = await open(me);
  await goInApp(page, "/dm");
  await until(() => visible(page, "友だちからの DM です"), "友だちの DM が出ない", 20_000);
  await until(() => visible(page, "リクエスト 1"), "知らない人の DM がリクエストに分かれない", 15_000);
  if (await visible(page, "知らない人からのお誘いです")) throw new Error("リクエストが一覧に出ている");
  await page.getByRole("tab", { name: /知らない人からのリクエスト 1 件/ }).click();
  await until(() => visible(page, "知らない人からのお誘いです"), "リクエストを開いても出ない");
  // スパムらしい投稿はたたむ。通報は「1 人から」にすると出さない
  await goInApp(page, "/settings?section=safety");
  await page.getByRole("radio", { name: "フォローしている人の通報：1 人から" }).click();
  await goInApp(page, "/tag/shieldtest");
  await until(() => visible(page, "ハッシュタグが 12 個"), "スパムらしい投稿がたたまれない", 15_000);
  // 通報は開いて 8 秒あとに読む（開いた直後の重さを避ける。Services.tsx）。読み終わるのを待ってから確かめる
  await sleep(3000);
  await until(async () => !(await visible(page, "通報された人の投稿")), "フォローしている人が通報した人の投稿を出している", 20_000);
  return page;
});

test("のろしくんと口調：関西弁にすると知らせ・空の画面の文が変わり、空の画面にのろしくんが出て、オフにすると消える", async () => {
  const me = user("e2e-mascot-tone");
  const page = await open(me);
  await goInApp(page, "/drafts");
  await until(() => visible(page, "下書きはありません"), "下書きの空の画面が出ない", 15_000);
  if ((await page.getByLabel(/^のろしくん：/).filter({ visible: true }).count()) === 0) throw new Error("空の画面にのろしくんが出ない");
  await goInApp(page, "/settings?section=character");
  await page.getByRole("radio", { name: "アプリの口調：関西弁" }).click();
  await until(() => visible(page, "保存したで！"), "関西弁にしても、知らせの文が変わらない");
  // 空の画面の文も変わる。のろしくんのひとことも関西弁の中から
  await goInApp(page, "/drafts");
  await until(() => visible(page, "下書きはあらへんで"), "関西弁にしても、空の画面の文が変わらない", 15_000);
  // 表にない文はそのまま（ふつう）
  if (!(await visible(page, "投稿画面を閉じると、書きかけの文はここに残ります"))) throw new Error("表にない文まで変わった（または消えた）");
  // のろしくんをオフにすると、空の画面から消える
  await goInApp(page, "/settings?section=character");
  await page.getByRole("switch", { name: "のろしくんを出す" }).click();
  await goInApp(page, "/drafts");
  await until(() => visible(page, "下書きはあらへんで"), "空の画面が出ない", 15_000);
  if ((await page.getByLabel(/^のろしくん：/).filter({ visible: true }).count()) > 0) throw new Error("オフにしても、のろしくんが出る");
  // ふつうに戻すと、ふつうの文
  await goInApp(page, "/settings?section=character");
  await page.getByRole("radio", { name: "アプリの口調：ふつう" }).click();
  await until(() => visible(page, "保存しました"), "ふつうに戻しても、知らせの文が戻らない");
  return page;
});

test("エラーの画面：のろしくんが土下座して「すみません…」と出る", async () => {
  const me = user("e2e-mascot-error");
  const page = await open(me);
  // 画面を描くときに使う数の書き方（formatNumber の toLocaleString）を、わざと壊してからフォローの一覧を開く
  await page.evaluate(() => {
    window.__origToLocale = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function () {
      throw new Error("e2e：わざと起こしたエラー");
    };
  });
  await goInApp(page, `/follows/${me.pk}`);
  await until(() => visible(page, "アプリの中でエラーが起きました"), "エラーの画面にならない（壊し方が効いていない）", 15_000);
  await page.evaluate(() => (Number.prototype.toLocaleString = window.__origToLocale));
  if ((await page.getByLabel(/^のろしくん（土下座）：すみません…/).filter({ visible: true }).count()) === 0) throw new Error("エラーの画面で、のろしくんが土下座していない");
  if (!(await visible(page, "すみません…"))) throw new Error("「すみません…」が出ない");
  // わざと起こしたエラーなので、画面のエラーとして数えない
  page.errors = [];
  return page;
});

/** SHOT=フォルダ のとき、画面を撮って残す（見た目を確かめるとき） */
const shotIf = (page, name) => (process.env.SHOT ? page.screenshot({ path: path.join(process.env.SHOT, `${name}.png`) }) : null);

test("ルビ：｜親文字《よみ》・漢字《よみ》は文字の上に小さく出る", async () => {
  const me = user("e2e-tategaki-me");
  const friend = user("e2e-tategaki-friend");
  await profile(me);
  await profile(friend);
  await contacts(me, [friend]);
  const rubyNote = await note(friend, "今日は｜Nostr《のすたー》と漢字《かんじ》の話", 40);
  // 前の版で送られた縦書き・川柳の印のある投稿は、ふつうの横書きで出る（2026-11-16 に縦書きの表示をやめた）
  await publish(friend, { kind: 1, created_at: now() - 20, content: "ゆきやこんこ\nあられやこんこ\nねこはこたつで", tags: [["noroshi-verse", "5-7-5"]] });
  const page = await open(me);
  await page.goto(`${BASE}/thread/${rubyNote.id}`);
  await until(async () => (await page.locator("ruby rt", { hasText: "かんじ" }).count()) > 0, "漢字《かんじ》がルビにならない", 15_000);
  if ((await page.locator("ruby rt", { hasText: "のすたー" }).count()) === 0) throw new Error("｜Nostr《のすたー》がルビにならない");
  if (await visible(page, "《かんじ》")) throw new Error("《》の記号が残っている");
  await page.goto(BASE);
  await until(() => visible(page, /ゆきやこんこ/), "川柳の印のある投稿が出ない", 15_000);
  if ((await page.getByLabel(/^短冊：/).count()) > 0) throw new Error("川柳の印のある投稿が短冊で出た（縦書きの表示はやめた）");
  return page;
});

// ─── Amethyst・アカウントと安全（アカウントを消す・人の通報・プライバシーロック・12 語・リレーの道具） ───

test("Amethyst・アカウントと安全：アカウントを消すと、全部のリレー宛ての kind 62 と空のプロフィールがリレーに届き、ログアウトする。読み取り専用では出さない", async () => {
  const me = user("e2e-vanish-me");
  await profile(me);
  const page = await open(me);
  await goInApp(page, "/settings?section=account");
  await page.getByRole("button", { name: "アカウントを消す", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "消すと、こうなります"), "「アカウントを消す」の画面が開かない");
  await until(() => visible(page, /依頼を読まないリレー・ほかのクライアント/), "消えないことがあると伝えない");
  // 1 段目：取り消せないことに印を付けずに押すと、わけを出して消さない
  const removeButton = () => page.getByRole("button", { name: "アカウントを消す", exact: true }).filter({ visible: true }).last();
  await removeButton().click();
  await until(() => visible(page, /印を付けてください/), "印を付けずに押しても、わけを出さない");
  if (page.dialogs.length > 0) throw new Error("印を付ける前に、最後の確認を出した");
  await sleep(500);
  if ((await query({ kinds: [62], authors: [me.pk] })).length > 0) throw new Error("印を付ける前に消す依頼を送った");
  // 2 段目：最後の確認（ブラウザの確認を受ける）で消す
  await page.getByLabel("やめるわけ").fill("e2e のテストでやめます");
  await page.getByRole("checkbox", { name: /取り消せないこと/ }).click();
  await removeButton().click();
  await until(async () => (await query({ kinds: [62], authors: [me.pk] })).length > 0, "消す依頼（kind 62）がリレーに届かない", 20_000);
  if (!page.dialogs.some((d) => /本当にアカウントを消しますか/.test(d))) throw new Error("最後の確認を出さずに消した");
  const [request] = await query({ kinds: [62], authors: [me.pk] });
  if (!request.tags.some((t) => t[0] === "relay" && t[1] === "ALL_RELAYS")) throw new Error(`全部のリレー宛て（ALL_RELAYS）になっていない：${JSON.stringify(request.tags)}`);
  if (request.content !== "e2e のテストでやめます") throw new Error("やめるわけが入っていない");
  await until(
    async () => {
      const [meta] = await query({ kinds: [0], authors: [me.pk] });
      const p = meta ? JSON.parse(meta.content) : null;
      return !!p && p.name === "" && p.picture === "" && meta.created_at > request.created_at - 1;
    },
    "名前・画像を空にしたプロフィール（kind 0）が届かない",
  );
  await until(() => visible(page, "拡張機能でログイン"), "消したあと、ログアウトしない", 15_000);

  // 読み取り専用のログインでは「アカウントを消す」を出さず、わけを出す
  const ro = await openFresh();
  await openLoginMethods(ro);
  await ro.getByText("読み取り専用", { exact: true }).first().click();
  await ro.getByLabel("npub または NIP-05").fill(nip19.npubEncode(user("e2e-vanish-ro").pk));
  await ro.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(ro, "読み取り専用でログインしています"), "読み取り専用でログインできない", 15_000);
  await goInApp(ro, "/settings?section=account");
  await until(() => visible(ro, /アカウントを消す依頼に署名できないため/), "読み取り専用で、出さないわけを書かない");
  if ((await ro.getByRole("button", { name: "アカウントを消す", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("読み取り専用なのに「アカウントを消す」を出した");
  return page;
});

test("Amethyst・アカウントと安全：プロフィールの「⋯」から人を通報すると、p タグだけの kind 1984 が届き、その人の投稿を出さない", async () => {
  const me = user("e2e-ureport-me");
  const bad = user("e2e-ureport-bad");
  await profile(bad);
  await note(bad, "荒らしの投稿です e2e-ureport", 60);
  const page = await open(me);
  await goInApp(page, `/user/${bad.pk}`);
  await until(() => visible(page, "荒らしの投稿です e2e-ureport"), "投稿が出ない", 15_000);
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("通報…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("なりすまし", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [1984], authors: [me.pk] })).length > 0, "人の通報（kind 1984）がリレーに届かない");
  const [r] = await query({ kinds: [1984], authors: [me.pk] });
  if (r.tags.some((t) => t[0] === "e")) throw new Error("人の通報に投稿（e タグ）が入っている");
  if (!r.tags.some((t) => t[0] === "p" && t[1] === bad.pk && t[2] === "impersonation")) throw new Error(`p タグと理由がない：${JSON.stringify(r.tags)}`);
  // 通報した人は、この端末でミュートに入れて投稿を出さない
  await until(() => visible(page, "ミュート中なので投稿を隠しています"), "通報した人の投稿が見えたまま");
  await goInApp(page, "/settings?section=mute");
  await until(() => visible(page, "e2e-ureport-bad"), "通報した人がミュートの一覧にない（戻せない）");
  return page;
});

test("Amethyst・アカウントと安全：プライバシーロックは、ブラウザの Web 版では使えないわけだけを出す。Touch ID の窓口があれば、離れて戻るとロックし、確かめると開く", async () => {
  const me = user("e2e-privacy-me");
  const page = await open(me);
  await goInApp(page, "/settings");
  await page.getByRole("button", { name: "プライバシーロックの設定" }).filter({ visible: true }).first().click();
  await until(() => visible(page, /ブラウザの Web 版には、指紋・顔で本人を確かめるしくみがないため使えません/), "Web 版で使えないわけを出さない");
  if ((await page.getByRole("radio", { name: /^プライバシーロック：/ }).count()) > 0) throw new Error("Web 版なのに、ロックの選び方を出した");

  // Mac アプリのまね：Touch ID の窓口（auth）を置く。answer を false にすると断ったことにする
  await page.evaluate(() => {
    window.__e2eTouch = { answer: true, asked: 0 };
    window.noroshiDesktop = {
      platform: "darwin",
      keys: { save: async () => {}, load: async () => "", remove: async () => {} },
      setBadge: () => {},
      notify: () => {},
      onNavigate: () => () => {},
      auth: {
        available: async () => true,
        prompt: async () => {
          window.__e2eTouch.asked += 1;
          if (!window.__e2eTouch.answer) throw new Error("断った");
        },
      },
    };
  });
  await goInApp(page, "/settings");
  await goInApp(page, "/settings?section=privacy");
  const appLock = page.getByRole("radio", { name: "プライバシーロック：アプリを開くときに Touch ID で確かめる" });
  await appLock.click();
  await until(async () => (await appLock.getAttribute("aria-checked")) === "true", "ロックを選べない");
  await page.getByRole("radio", { name: "確かめ直すまで：すぐ" }).click();
  await until(async () => (await page.evaluate(() => window.__e2eTouch.asked)) >= 2, "変えるときに本人を確かめない");
  // 離れて戻る（ブラウザの「隠れた・見えた」）。はじめは断る
  await page.evaluate(() => (window.__e2eTouch.answer = false));
  const setHidden = (hidden) =>
    page.evaluate((h) => {
      Object.defineProperty(document, "visibilityState", { value: h ? "hidden" : "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await setHidden(true);
  await until(async () => (await page.getByTestId("privacy-lock").count()) > 0, "離れたときに画面を隠さない");
  await setHidden(false);
  await until(() => visible(page, "Noroshi はロック中です"), "戻ったときにロックしない");
  await until(() => visible(page, /確かめられませんでした/), "断ったのに、わけを出さない");
  // 確かめると開く
  await page.evaluate(() => (window.__e2eTouch.answer = true));
  await page.getByRole("button", { name: "Touch ID で開く" }).click();
  await until(async () => (await page.getByTestId("privacy-lock").count()) === 0, "確かめても開かない");
  return page;
});

test("Amethyst・アカウントと安全：新しく作ると 12 語の言葉（NIP-06）でも控えられ、その言葉でログインすると同じ公開鍵になる。NIP-06 の見本の言葉も決まった鍵になる", async () => {
  const page = await openFresh();
  await page.getByText("はじめての方：アカウントを作る").filter({ visible: true }).first().click();
  await page.getByLabel("名前", { exact: true }).fill("e2e-seed");
  await page.getByText("鍵を作る").click();
  const npub = (await page.getByText(/^npub1/).filter({ visible: true }).first().textContent()).trim();
  await page.getByRole("button", { name: "言葉を表示" }).click();
  const words = (await page.getByTestId("seed-words").innerText()).split(/\s+/).filter((w) => /^[a-z]+$/.test(w));
  if (words.length !== 12) throw new Error(`12 語にならない（${words.length} 語）`);
  await page.context().close();

  const login = await openFresh();
  await openLoginMethods(login);
  await login.getByText("秘密鍵を入れる", { exact: true }).first().click();
  await login.getByText("12 語の言葉（シード）で入れる").click();
  const field = login.getByLabel("12 語の言葉");
  const make = () => login.getByRole("button", { name: "言葉から鍵を作る" }).click();
  // NIP-06 の見本の言葉は、決まった公開鍵（17162c92…）になる
  await field.fill("leader monkey parrot ring guide accident before fence cannon height naive bean");
  await make();
  await until(() => visible(login, /npub1zutzeysacnf…d2x7nu/), "NIP-06 の見本の言葉が、決まった公開鍵にならない");
  // 一覧にない言葉は断る
  await field.fill("leader monkey parrot ring guide accident before fence cannon height naive abcd");
  await make();
  await until(() => visible(login, /言葉が正しくありません/), "正しくない言葉を断らない");
  // 作ったときの言葉で入れると、作ったときと同じ公開鍵
  await field.fill(words.join(" "));
  await make();
  await until(() => visible(login, new RegExp(npub.slice(0, 16))), "言葉から作った公開鍵が、作ったときと違う");
  await login.getByRole("button", { name: "保存せずにログイン" }).click();
  await login.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await goInApp(login, "/settings?section=account");
  await until(() => visible(login, npub), "言葉でログインしたアカウントが、作ったアカウントと違う");
  return login;
});

test("Amethyst・アカウントと安全：投稿の「リレーと中身」で中身（JSON）とどのリレーにあるかを見て、ほかのリレーにも送れる。リレーの情報（NIP-11）を開ける", async () => {
  const me = user("e2e-inspect-me");
  const friend = user("e2e-inspect-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const target = await note(friend, "リレーを調べる投稿 e2e-inspect", 60);
  const page = await open(me);
  await until(() => visible(page, "リレーを調べる投稿 e2e-inspect"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("リレーと中身…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("中身を見る（JSON）", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "署名を確かめました（書いた本人のものです）"), "中身の画面で署名を確かめない");
  const json = JSON.parse(await page.getByLabel("イベントの中身（JSON）").filter({ visible: true }).first().textContent());
  if (json.id !== target.id || json.sig !== target.sig || json.content !== target.content) throw new Error("中身（JSON）が投稿と違う");
  await page.getByRole("tab", { name: "リレー" }).filter({ visible: true }).first().click();
  const relayName = RELAY.replace(/^ws:\/\//, "");
  await until(async () => (await page.getByLabel(`受け取ったリレー：${relayName}`).count()) > 0, "受け取ったリレーが出ない");
  await until(async () => (await page.getByLabel(`${relayName}：ある`).count()) > 0, "いまのリレーにあるかを聞かない");
  await page.getByRole("button", { name: "ほかのリレーにも送る" }).filter({ visible: true }).first().click();
  await until(() => visible(page, /1 \/ 1 のリレーに届きました/), "ほかのリレーにも送れない");

  // リレーの情報（NIP-11）：https のリレーは、情報を読んで出す
  await page.route(
    (url) => url.hostname === "info.e2e.example",
    (route) =>
      route.fulfill({
        status: 200,
        headers: { "content-type": "application/nostr+json", "access-control-allow-origin": "*" },
        body: JSON.stringify({
          name: "e2e のリレー",
          description: "自動の確認のリレーです",
          pubkey: friend.pk,
          software: "e2e-relay",
          supported_nips: [1, 11, 45, 62],
          limitation: { auth_required: true, max_content_length: 5000 },
          fees: { admission: [{ amount: 21000, unit: "msats" }] },
        }),
      }),
  );
  await goInApp(page, `/relay-info?url=${encodeURIComponent("wss://info.e2e.example")}`);
  await until(() => visible(page, "e2e のリレー"), "リレーの情報（NIP-11）の名前が出ない", 15_000);
  for (const t of ["自動の確認のリレーです", "45 数を聞く（COUNT）", "読み書きの前に認証（ログインの確かめ）が要ります", "入会：21 sats"]) {
    await until(() => visible(page, t), `リレーの情報に「${t}」が出ない`);
  }
  // 家の中・このパソコンのリレーは情報を読まない（設定のリレーの行を押すと開く）
  await goInApp(page, "/settings?section=relays");
  await page.getByRole("button", { name: `${relayName} の情報` }).filter({ visible: true }).first().click();
  await until(() => visible(page, /家の中・このパソコンのリレー/), "このパソコンのリレーの情報を読もうとした");
  return page;
});

test("Amethyst・アカウントと安全：使わないリレー（NIP-51 kind 10006）に入れると一覧を公開し、そのリレーにはつながない", async () => {
  const me = user("e2e-blocked-me");
  const page = await open(me);
  await goInApp(page, "/settings?section=blockedRelays");
  await page.getByLabel("使わないリレーの URL").fill(SILENT_RELAY);
  await page.getByRole("button", { name: "使わないリレーに入れる" }).click();
  await until(
    async () => {
      const [e] = await query({ kinds: [10006], authors: [me.pk] });
      return !!e && e.tags.some((t) => t[0] === "relay" && t[1].startsWith(SILENT_RELAY));
    },
    "使わないリレーの一覧（kind 10006）が届かない",
  );
  // DM 用リレーに、使わないリレーと、使ってよいリレー（比べるため。認証の要るテスト用リレー）を入れる。
  // 開き直すと、使ってよい方にはつなぎ、使わない方にはつながない（使わないにしなければ、つなぐことを確かめてある）
  await dmRelays(me, [RELAY, SILENT_RELAY, AUTH_RELAY]);
  const sockets = [];
  page.on("websocket", (ws) => sockets.push(ws.url()));
  await page.reload();
  await until(() => sockets.some((u) => u.startsWith(AUTH_RELAY)), "比べるためのリレーにもつながない（DM 用リレーを読んでいない）", 25_000).catch((e) => {
    throw new Error(`${e.message} ${JSON.stringify(sockets)}`);
  });
  await sleep(2000);
  if (sockets.some((u) => u.startsWith(SILENT_RELAY))) throw new Error("使わないリレーにつないだ");
  // 外すと一覧からも消える
  await goInApp(page, "/settings?section=blockedRelays");
  await page.getByRole("button", { name: `${SILENT_RELAY}/ を外す` }).filter({ visible: true }).first().click();
  await until(
    async () => {
      const [e] = await query({ kinds: [10006], authors: [me.pk] });
      return !!e && !e.tags.some((t) => t[0] === "relay");
    },
    "外しても一覧（kind 10006）から消えない",
  );
  return page;
});

test("Amethyst・アカウントと安全：フォロワーの数は、COUNT（NIP-45）に答えるリレーがあれば数で出す", async () => {
  const me = user("e2e-count-me");
  const star = user("e2e-count-star");
  await profile(star);
  for (const fan of [user("e2e-count-a"), user("e2e-count-b"), user("e2e-count-c")]) await contacts(fan, [star]);
  const page = await open(me);
  await goInApp(page, `/user/${star.pk}`);
  await until(async () => (await page.getByLabel("フォロワー 3 人を見る").count()) > 0, "COUNT で聞いたフォロワーの数が出ない", 15_000);
  return page;
});

// ─── Amethyst・絵文字とフィード（絵文字パック・おすすめのフィード・公開のチャンネル） ───────────

test("Amethyst・絵文字とフィード：ほかの人の絵文字パックを見つけて「使う」と自分の一覧（kind 10030）に a タグで入り、ピッカーにパックの並びが出る。選ぶと emoji タグの 4 つ目にパック", async () => {
  const me = user("e2e-pack-me");
  const artist = user("e2e-pack-artist");
  const fan = user("e2e-pack-fan");
  await profile(artist);
  await contacts(me, [artist, fan]);
  const img = `${BASE}/e2e/icon-192.png`;
  const coord = `30030:${artist.pk}:neko`;
  await publish(artist, { kind: 30030, tags: [["d", "neko"], ["title", "ねこの絵文字"], ["description", "ねこがいっぱい"], ["emoji", "neko_wave", img], ["emoji", "neko_love", img], ["emoji", "bad name!", img]] });
  // 偽物の新しい版（署名が壊れている）は使わない
  await sendRaw(forge(artist, { kind: 30030, created_at: now() + 5, tags: [["d", "neko"], ["title", "にせもののパック"], ["emoji", "neko_fake", img]] }));
  // フォローの人が使っている
  await publish(fan, { kind: 10030, tags: [["a", coord]] });
  const target = await publish(artist, { kind: 1, content: "パックをつくったよ" });
  const page = await open(me);
  await page.goto(`${BASE}/emoji-packs`);
  await until(() => visible(page, "ねこの絵文字"), "新しいパックの一覧に、ほかの人のパックが出ない", 15_000);
  if (await visible(page, "にせもののパック")) throw new Error("署名の壊れた新しい版を出している");
  await shotIf(page, "amethyst-packs-new");
  // フォローの人のタブ：使っている人の数
  await page.getByRole("tab", { name: "フォローの人" }).click();
  await until(() => visible(page, /フォローの 1 人が使っています/), "フォローの人が使っている数が出ない", 15_000);
  // さがす
  await page.getByRole("tab", { name: "さがす" }).click();
  await page.getByLabel("絵文字パックを検索").fill("neko_love");
  await until(() => visible(page, "ねこの絵文字"), "絵文字の名前でパックが見つからない", 15_000);
  await page.getByLabel("「ねこの絵文字」を使う").first().click();
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord)),
    "「使う」を押しても、自分の一覧（kind 10030）に a タグが入らない",
    15_000,
  );
  // パックを開くと中の絵文字が並ぶ（形の正しくない名前は出さない）
  await page.getByLabel(/^絵文字パック「ねこの絵文字」/).first().click();
  await until(async () => (await page.getByLabel(":neko_wave:").count()) > 0, "パックを開いても絵文字が並ばない", 15_000);
  if ((await page.getByLabel(":bad name!:").count()) > 0) throw new Error("NIP-30 の形でない名前の絵文字を出している");
  await shotIf(page, "amethyst-pack-detail");
  // リアクションのピッカーに、パックの並びが出る
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "パックをつくったよ"), "投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
  await until(async () => (await page.getByLabel("ねこの絵文字（たたむ）").count()) > 0, "ピッカーに、使っているパックの並びが出ない", 15_000);
  if ((await page.getByLabel(":neko_fake:").count()) > 0) throw new Error("偽物の版の絵文字がピッカーに出た");
  await shotIf(page, "amethyst-picker-packs");
  await page.getByLabel(":neko_love:").first().click();
  await until(
    async () =>
      (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).some(
        (e) => e.content === ":neko_love:" && e.tags.some((t) => t[0] === "emoji" && t[1] === "neko_love" && t[2] === img && t[3] === coord),
      ),
    "パックの絵文字でリアクションしても、emoji タグの 4 つ目にパックが入らない",
    15_000,
  );
  return page;
});

test("Amethyst・絵文字とフィード：投稿・リアクションで見かけたカスタム絵文字を、自分のスタンプ（kind 10030）に足せる", async () => {
  const me = user("e2e-emoji-get-me");
  const friend = user("e2e-emoji-get-friend");
  const other = user("e2e-emoji-get-other");
  await profile(friend);
  await contacts(me, [friend]);
  const img = `${BASE}/e2e/icon-192.png`;
  const post = await publish(friend, { kind: 1, content: "きょうの気分 :party_parrot:", tags: [["emoji", "party_parrot", img]] });
  await publish(other, { kind: 7, content: ":blob_ok:", tags: [["e", post.id], ["p", friend.pk], ["emoji", "blob_ok", img]] });
  const page = await open(me);
  await page.goto(`${BASE}/thread/${post.id}`);
  await until(() => visible(page, "きょうの気分"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText(/^絵文字を自分のスタンプに足す/).filter({ visible: true }).first().click();
  await sleep(500);
  await shotIf(page, "amethyst-emoji-add-sheet");
  await page.getByLabel(":party_parrot: を自分のスタンプに足す").first().click();
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "party_parrot" && t[2] === img)),
    "投稿の絵文字を足しても、自分の一覧（kind 10030）に入らない",
    15_000,
  );
  // 反応した人の画面：リアクションの絵文字を押して足す（前に足したものも残す）
  await page.goto(`${BASE}/reactions/${post.id}`);
  await until(async () => (await page.getByLabel(":blob_ok: を自分のスタンプに足す").count()) > 0, "反応した人の画面で、カスタム絵文字を押せない", 15_000);
  await page.getByLabel(":blob_ok: を自分のスタンプに足す").first().click();
  await page.getByLabel(":blob_ok: を自分のスタンプに足す").last().click();
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "blob_ok") && e.tags.some((t) => t[0] === "emoji" && t[1] === "party_parrot")),
    "リアクションの絵文字を足しても、自分の一覧に入らない（前に足したものも残す）",
    15_000,
  );
  return page;
});

test("Amethyst・絵文字とフィード：自分の絵文字パックを作り、絵文字を足して名前を変えられる。作ったパックは自分の一覧でも使う", async () => {
  const me = user("e2e-pack-make");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/emoji-packs`);
  await page.getByLabel("新しいパックを作る").click();
  await page.getByLabel("パックの名前", { exact: true }).fill("のろしの仲間");
  await page.getByLabel("パックの説明", { exact: true }).fill("e2e のパック");
  await page.getByRole("button", { name: "作る", exact: true }).last().click();
  let pack;
  await until(async () => {
    pack = (await query({ kinds: [30030], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "title" && t[1] === "のろしの仲間"));
    return !!pack;
  }, "パック（kind 30030）が作られない", 15_000);
  const coord = `30030:${me.pk}:${pack.tags.find((t) => t[0] === "d")[1]}`;
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord)),
    "作ったパックが、自分の一覧（kind 10030）に入らない",
    15_000,
  );
  // 開いた画面で絵文字を足す
  await until(() => visible(page, "絵文字を足す"), "作ったパックの画面が開かない", 15_000);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("絵文字の画像を選ぶ").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-192.png"));
  await page.getByLabel("絵文字の名前").fill("my_flame");
  await page.getByText("パックに足す", { exact: true }).click();
  await until(
    async () => (await query({ kinds: [30030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "my_flame" && t[2].startsWith(`${BASE}/blossom/`))),
    "パックに絵文字が入らない",
    15_000,
  );
  await until(async () => (await page.getByLabel(":my_flame:").count()) > 0, "足した絵文字が画面に並ばない");
  await shotIf(page, "amethyst-pack-mine");
  // 名前を変える（足した絵文字は残す）
  await page.getByText("名前と説明を変える", { exact: true }).click();
  await page.getByLabel("パックの新しい名前").fill("のろしの仲間たち");
  await page.getByText("保存", { exact: true }).click();
  await until(
    async () => {
      const list = await query({ kinds: [30030], authors: [me.pk] });
      const newest = list.sort((a, b) => b.created_at - a.created_at)[0];
      return newest?.tags.some((t) => t[0] === "title" && t[1] === "のろしの仲間たち") && newest.tags.some((t) => t[0] === "emoji" && t[1] === "my_flame");
    },
    "名前を変えても届かない、または絵文字が消えた",
    15_000,
  );
  return page;
});

/** おすすめのフィードを出す DVM（NIP-90）のまね。kind 5300 の頼みを受けて、7000（途中・お金の要求）と 6300 で答える */
function fakeDvm(name, { paid = false, askMoney = false, answer = () => [] } = {}) {
  const sk = generateSecretKey();
  const d = { name, sk, pk: getPublicKey(sk), asks: [], ws: null };
  d.announce = () => publish(d, { kind: 31990, tags: [["k", "5300"], ["d", `feed-${d.pk.slice(0, 6)}`]], content: JSON.stringify({ name, about: `${name}が選びます`, ...(paid ? { amount: "1000" } : {}) }) });
  d.start = async () => {
    const ws = new WebSocket(RELAY);
    await new Promise((r) => ws.on("open", r));
    const reply = (template) => ws.send(JSON.stringify(["EVENT", finalizeEvent({ created_at: now(), content: "", ...template }, sk)]));
    ws.on("message", (data) => {
      const msg = JSON.parse(String(data));
      if (msg[0] !== "EVENT" || msg[1] !== "dvm") return;
      const req = msg[2];
      if (req.kind !== 5300 || !req.tags.some((t) => t[0] === "p" && t[1] === d.pk)) return;
      d.asks.push(req);
      const ref = [["e", req.id], ["p", req.pubkey]];
      if (askMoney) return reply({ kind: 7000, tags: [["status", "payment-required", "1000 sats ください"], ["amount", "1000000"], ...ref] });
      reply({ kind: 7000, tags: [["status", "processing", "えらんでいます"], ...ref] });
      setTimeout(() => reply({ kind: 6300, content: JSON.stringify(answer().map((id) => ["e", id, RELAY])), tags: [...ref, ["request", JSON.stringify(req)]] }), 300);
    });
    ws.send(JSON.stringify(["REQ", "dvm", { kinds: [5300], "#p": [d.pk], since: now() - 5 }]));
    d.ws = ws;
  };
  d.close = () => d.ws?.terminate();
  return d;
}

test("Amethyst・絵文字とフィード：おすすめのフィード（DVM）をホームに足すと、自分の鍵で頼み（kind 5300）、返事（6300）の投稿を DVM の順に並べる。偽物は出さず、お金の要る DVM は使わない", async () => {
  const me = user("e2e-dvm-me");
  const poster = user("e2e-dvm-poster");
  await profile(poster);
  const older = await note(poster, "おすすめのいちばん古い投稿", 300);
  const newer = await note(poster, "おすすめの新しい投稿", 30);
  const fake = forge(poster, { kind: 1, content: "にせもののおすすめ" });
  await sendRaw(fake);
  const free = fakeDvm("e2e みんなのおすすめ", { answer: () => [older.id, fake.id, newer.id] });
  const paid = fakeDvm("e2e 有料のおすすめ", { paid: true, answer: () => [newer.id] });
  const greedy = fakeDvm("e2e あとから有料", { askMoney: true });
  for (const d of [free, paid, greedy]) {
    await d.announce();
    await d.start();
  }
  try {
    const page = await open(me);
    await page.goto(`${BASE}/home-feeds`);
    await page.getByText("おすすめのフィードをさがす（DVM）", { exact: true }).click();
    await until(() => visible(page, "e2e みんなのおすすめ"), "DVM の一覧（kind 31990）が出ない", 15_000);
    await until(() => visible(page, "e2e 有料のおすすめ"), "お金の要る DVM が一覧に出ない", 15_000);
    if (!(await visible(page, "お金が要ります"))) throw new Error("お金の要る DVM に「お金が要ります」と出ない");
    await shotIf(page, "amethyst-dvm-list");
    await page.getByLabel("e2e 有料のおすすめ はお金が要るので使えません").click();
    await until(async () => page.dialogs.some((m) => m.includes("お金が要ります")), "お金の要る DVM を押しても、使えないわけを出さない");
    await page.getByLabel("e2e みんなのおすすめ をホームに足す").click();
    await page.goto(BASE);
    await until(async () => (await page.getByRole("tab", { name: "e2e みんなのおすすめ" }).count()) > 0, "ホームの上に、足した DVM のタブが出ない", 15_000);
    await until(async () => (await visible(page, "おすすめのいちばん古い投稿")) && (await visible(page, "おすすめの新しい投稿")), "DVM の返事の投稿が並ばない", 25_000);
    // 頼みは自分の鍵で署名した kind 5300（p に DVM、param user に自分）
    const asks = await query({ kinds: [5300], authors: [me.pk] });
    if (!asks.some((e) => e.tags.some((t) => t[0] === "p" && t[1] === free.pk) && e.tags.some((t) => t[0] === "param" && t[1] === "user" && t[2] === me.pk)))
      throw new Error("DVM への頼み（kind 5300）の形が違う");
    if (asks.some((e) => e.tags.some((t) => t[0] === "p" && t[1] === paid.pk))) throw new Error("お金の要る DVM に頼んだ");
    if (await visible(page, "にせもののおすすめ")) throw new Error("署名の壊れた投稿を、おすすめに並べた");
    // DVM の順（時刻の順ではない）：古い投稿が上
    const y = async (t) => (await page.getByText(t).filter({ visible: true }).first().boundingBox())?.y ?? -1;
    if (!((await y("おすすめのいちばん古い投稿")) < (await y("おすすめの新しい投稿")))) throw new Error("DVM の並び順のまま出していない");
    await shotIf(page, "amethyst-dvm-home");
    // あとからお金を求める DVM（kind 7000 の payment-required）は、払わずにやめる
    await page.goto(`${BASE}/dvm-feed/${greedy.pk}`);
    // URL から開いたとき（リンクと同じ）は、押してから頼む
    await page.getByRole("button", { name: "読み込む" }).click();
    await until(() => visible(page, "この DVM はお金が要ります"), "お金を求められても、使わないと知らせない", 20_000);
    await shotIf(page, "amethyst-dvm-paid");
    if ((await page.getByText("ホームに足す", { exact: true }).filter({ visible: true }).count()) > 0) throw new Error("お金を求めてきた DVM を、まだホームに足せる");
    return page;
  } finally {
    for (const d of [free, paid, greedy]) d.close();
  }
});

test("Amethyst・絵文字とフィード：公開のチャンネル（NIP-28）を作って書くと、別のアカウントで見つけて読み、返信できる。自分の画面で隠した発言は出さない", async () => {
  const me = user("e2e-channel-me");
  const friend = user("e2e-channel-friend");
  await profile(me);
  await profile(friend);
  const page = await open(me);
  await page.goto(`${BASE}/channels`);
  await page.getByLabel("チャンネルを作る").click();
  await page.getByLabel("チャンネルの名前", { exact: true }).fill("e2e 雑談チャンネル");
  await page.getByLabel("チャンネルの説明", { exact: true }).fill("なんでも話そう");
  await page.getByRole("button", { name: "作る", exact: true }).last().click();
  let channel;
  await until(async () => {
    channel = (await query({ kinds: [40], authors: [me.pk] }))[0];
    return !!channel;
  }, "チャンネル（kind 40）が作られない", 15_000);
  if (JSON.parse(channel.content).name !== "e2e 雑談チャンネル") throw new Error("チャンネルの名前が content に入らない");
  await until(
    async () => (await query({ kinds: [10005], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === channel.id)),
    "作ったチャンネルが、入っている一覧（kind 10005）に入らない",
    15_000,
  );
  await page.getByLabel("チャンネルに書く").fill("はじめまして");
  await page.getByLabel("発言する").click();
  let first;
  await until(async () => {
    first = (await query({ kinds: [42], authors: [me.pk] })).find((e) => e.content === "はじめまして");
    return !!first;
  }, "発言（kind 42）が届かない", 15_000);
  if (!first.tags.some((t) => t[0] === "e" && t[1] === channel.id && t[3] === "root")) throw new Error("発言に、チャンネルを指す root の e タグがない");
  // 別のアカウントで見つけて読む
  const other = await open(friend);
  await other.goto(`${BASE}/channels`);
  await other.getByRole("tab", { name: "新しい" }).click();
  await until(() => visible(other, "e2e 雑談チャンネル"), "別のアカウントの「新しい」にチャンネルが出ない", 15_000);
  await shotIf(other, "amethyst-channels-list");
  await other.getByLabel(/^チャンネル e2e 雑談チャンネル/).first().click();
  await until(() => visible(other, "はじめまして"), "別のアカウントで、チャンネルの発言が読めない", 15_000);
  await other.getByLabel("返信する").first().click();
  await other.getByLabel("チャンネルに書く").fill("よろしくね");
  await other.getByLabel("発言する").click();
  let answer;
  await until(async () => {
    answer = (await query({ kinds: [42], authors: [friend.pk] })).find((e) => e.content === "よろしくね");
    return !!answer;
  }, "返信が届かない", 15_000);
  if (
    !answer.tags.some((t) => t[0] === "e" && t[1] === channel.id && t[3] === "root") ||
    !answer.tags.some((t) => t[0] === "e" && t[1] === first.id && t[3] === "reply") ||
    !answer.tags.some((t) => t[0] === "p" && t[1] === me.pk)
  )
    throw new Error("返信の e（root・reply）・p タグの形が違う");
  // 作った人の画面にも新しい発言が届き、返信元が出る
  await until(() => visible(page, "よろしくね"), "作った人の画面に、返信が届かない", 15_000);
  await until(() => visible(page, /↪ はじめまして/), "返信元が出ない", 10_000);
  await shotIf(page, "amethyst-channel-chat");
  // 自分の画面で隠す（kind 43）
  await page.getByLabel("発言のメニュー").first().click();
  await page.getByText("この発言を隠す（自分の画面）", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "よろしくね")), "隠した発言が消えない");
  await until(async () => (await query({ kinds: [43], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === answer.id)), "隠したこと（kind 43）が届かない", 15_000);
  return page;
});

// ─── Amethyst・リスト（NIP-51 のミュート・ブックマーク・人のリスト、NIP-58 の kind 10008、Blossom の kind 10063、検索のリレー kind 10007） ───

/** 自分のいちばん新しい置き換え型のイベント（テスト用リレーから） */
async function latestOwn(u, kind) {
  return (await query({ kinds: [kind], authors: [u.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
}
/** 自分あてに暗号化した、NIP-51 の非公開の項目を開く */
function privateItems(u, event) {
  if (!event?.content) return [];
  return JSON.parse(nip44.decrypt(event.content, nip44.getConversationKey(u.sk, u.pk)));
}
const sealFor = (u, tags) => nip44.encrypt(JSON.stringify(tags), nip44.getConversationKey(u.sk, u.pk));
/** SHOT=フォルダ で、Amethyst・リストの画面を撮って残す（見た目を確かめるとき） */
const amShot = async (page, name) => {
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, `am-${name}.png`) });
};
/** 投稿の「⋯」→（必要なら「そのほか…」）→ 項目 */
async function noteMenuItem(page, label, more = false) {
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  if (more) await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText(label, { exact: true }).filter({ visible: true }).first().click();
}

test("Amethyst・リスト：ミュート一覧（kind 10000）の非公開の人・言葉と公開のタグを読み、「そろえる」でミュートした言葉を非公開に書く。別の端末（設定が空）でも効き、一覧だけの人を外せる", async () => {
  const me = user("e2e-am-mute-me");
  const friend = user("e2e-am-mute-friend");
  const spammer = user("e2e-am-mute-spam");
  await Promise.all([profile(friend), profile(spammer)]);
  await contacts(me, [friend, spammer]);
  // ほかのクライアント（Amethyst など）が書いたミュート一覧：公開のタグ（t）と、非公開の人（p）・言葉（word）
  await publish(me, { kind: 10000, created_at: now() - 600, tags: [["t", "e2eamtag"]], content: sealFor(me, [["p", spammer.pk], ["word", "ひみつのことば"]]) });
  await note(friend, "ふつうの投稿 e2eam", 60);
  await note(spammer, "スパムの投稿 e2eam", 50);
  await publish(friend, { kind: 1, created_at: now() - 40, content: "タグの投稿 #e2eamtag", tags: [["t", "e2eamtag"]] });
  await note(friend, "これは ひみつのことば を含む e2eam", 30);
  await note(friend, "あとで隠すe2eam語 の投稿", 20);

  const page = await open(me);
  await until(() => visible(page, "ふつうの投稿 e2eam"), "ホームに投稿が出ない", 15_000);
  await until(() => visible(page, "あとで隠すe2eam語 の投稿"), "まだミュートしていない言葉の投稿が出ない");
  await sleep(1500);
  for (const t of ["スパムの投稿 e2eam", "タグの投稿", "ひみつのことば を含む"]) if (await visible(page, t)) throw new Error(`ミュート一覧（非公開・タグ）が効かない：${t}`);

  // そろえるをオンにして、言葉をミュートする（初期は非公開で書く）
  await goInApp(page, "/settings?section=mute");
  await page.getByRole("switch", { name: "ほかの端末・クライアントとそろえる" }).click();
  await until(() => visible(page, "非公開で書く"), "そろえるをオンにしても、書き方の選び方が出ない");
  await page.getByLabel("ミュートする言葉").fill("あとで隠すe2eam語");
  await page.getByLabel("ミュートする言葉").press("Enter");
  let list;
  await until(
    async () => {
      list = await latestOwn(me, 10000);
      return privateItems(me, list).some((t) => t[0] === "word" && t[1] === "あとで隠すe2eam語");
    },
    "ミュートした言葉が、ミュート一覧（kind 10000）の非公開の項目に書かれない",
    20_000,
  );
  if (list.tags.some((t) => t[0] === "word")) throw new Error("非公開で書くはずの言葉を、公開のタグに書いた");
  if (!list.tags.some((t) => t[0] === "t" && t[1] === "e2eamtag")) throw new Error("ほかのクライアントが書いた公開のタグを消した");
  const priv = privateItems(me, list);
  if (!priv.some((t) => t[0] === "p" && t[1] === spammer.pk) || !priv.some((t) => t[0] === "word" && t[1] === "ひみつのことば")) throw new Error("ほかのクライアントが書いた非公開の項目を消した");

  // 別の端末（設定が空）：一覧から読んで、同じミュートが効く
  const page2 = await open(me);
  await until(() => visible(page2, "ふつうの投稿 e2eam"), "別の端末でホームに投稿が出ない", 15_000);
  await until(async () => !(await visible(page2, "あとで隠すe2eam語 の投稿")), "別の端末で、そろえたミュートの言葉が効かない", 8000);
  await sleep(1000);
  for (const t of ["スパムの投稿 e2eam", "あとで隠すe2eam語 の投稿"]) if (await visible(page2, t)) throw new Error(`別の端末でミュートが効かない：${t}`);
  // 別の端末の設定には「一覧だけにあるミュート」として出て、一覧から外せる
  await goInApp(page2, "/settings?section=mute");
  await until(() => visible(page2, "あとで隠すe2eam語 ×"), "一覧だけにある言葉が設定に出ない", 10_000);
  await amShot(page2, "mute-sync");
  await page2.getByLabel(`${spammer.name} を一覧から外す`).click();
  await until(
    async () => !privateItems(me, await latestOwn(me, 10000)).some((t) => t[0] === "p" && t[1] === spammer.pk),
    "非公開でミュートした人を、一覧から外せない",
    20_000,
  );
  const after = await latestOwn(me, 10000);
  if (!privateItems(me, after).some((t) => t[0] === "word" && t[1] === "あとで隠すe2eam語")) throw new Error("人を外したら、ほかの非公開の項目まで消えた");
  return page2;
});

test("Amethyst・リスト：非公開でブックマークすると kind 10003 の暗号化した中身に入り、ブックマークの画面に出る（ほかのアプリの非公開のものも読む。設定で、はじめから非公開にできる）", async () => {
  const me = user("e2e-am-bm-me");
  const friend = user("e2e-am-bm-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const pub = await note(friend, "公開でしおり e2eambm", 80);
  const sec = await note(friend, "非公開でしおり e2eambm", 70);
  const other = await note(friend, "ほかのアプリで非公開 e2eambm", 60);
  const later = await note(friend, "はじめから非公開 e2eambm", 50);
  // ほかのクライアントが書いた、非公開のブックマーク
  await publish(me, { kind: 10003, created_at: now() - 600, tags: [], content: sealFor(me, [["e", other.id]]) });

  const page = await open(me);
  await goInApp(page, "/saved");
  await until(() => visible(page, "ほかのアプリで非公開 e2eambm"), "ほかのアプリの非公開のブックマークが出ない", 15_000);
  await until(() => visible(page, /非公開 1 件/), "非公開のブックマークの数が出ない");

  // 投稿の「⋯」→「そのほか」→「非公開でブックマーク」
  await goInApp(page, `/thread/${sec.id}`);
  await until(() => visible(page, "非公開でしおり e2eambm"), "投稿が開かない", 15_000);
  await noteMenuItem(page, "非公開でブックマーク", true);
  await until(async () => privateItems(me, await latestOwn(me, 10003)).some((t) => t[0] === "e" && t[1] === sec.id), "非公開のブックマークが、kind 10003 の暗号化した中身に入らない", 20_000);
  let list = await latestOwn(me, 10003);
  if (list.tags.some((t) => t[0] === "e" && t[1] === sec.id)) throw new Error("非公開のブックマークを、公開のタグに書いた");
  if (!privateItems(me, list).some((t) => t[0] === "e" && t[1] === other.id)) throw new Error("ほかのアプリの非公開のブックマークを消した");

  // ふつうの「ブックマーク」は公開のまま（非公開の中身はそのまま残す）
  await goInApp(page, `/thread/${pub.id}`);
  await until(() => visible(page, "公開でしおり e2eambm"), "投稿が開かない", 15_000);
  await noteMenuItem(page, "ブックマーク");
  await until(async () => (await latestOwn(me, 10003))?.tags.some((t) => t[0] === "e" && t[1] === pub.id), "ブックマークが公開のタグに入らない", 20_000);
  list = await latestOwn(me, 10003);
  if (privateItems(me, list).length !== 2) throw new Error("公開のブックマークを足したら、非公開の項目が変わった");

  // 設定で「はじめから非公開」にすると、ふつうの「ブックマーク」も非公開で入る
  await goInApp(page, "/settings?section=lists");
  await page.getByRole("switch", { name: "新しいブックマークを非公開に" }).click();
  await goInApp(page, `/thread/${later.id}`);
  await until(() => visible(page, "はじめから非公開 e2eambm"), "投稿が開かない", 15_000);
  await noteMenuItem(page, "ブックマーク");
  await until(async () => privateItems(me, await latestOwn(me, 10003)).some((t) => t[0] === "e" && t[1] === later.id), "はじめから非公開にしても、ブックマークが非公開に入らない", 20_000);
  if ((await latestOwn(me, 10003)).tags.some((t) => t[0] === "e" && t[1] === later.id)) throw new Error("はじめから非公開なのに、公開のタグに書いた");

  await goInApp(page, "/saved");
  for (const t of ["公開でしおり e2eambm", "非公開でしおり e2eambm", "ほかのアプリで非公開 e2eambm", "はじめから非公開 e2eambm"]) await until(() => visible(page, t), `ブックマークの画面に出ない：${t}`, 15_000);
  await until(() => visible(page, /非公開 3 件/), "非公開のブックマークの数が 3 にならない");
  await amShot(page, "saved");
  return page;
});

test("Amethyst・リスト：人のリスト（kind 30000）を作って人を足し、名前を変え、ホームのフィードに足して読める。プロフィールの「⋯」→「リストに追加…」でも足せ、消せる（親しい友達の一覧は出さない）", async () => {
  const me = user("e2e-am-list-me");
  const artist = user("e2e-am-list-artist");
  const other = user("e2e-am-list-other");
  await Promise.all([profile(artist), profile(other)]);
  await contacts(me, [artist, other]);
  await note(artist, "絵を描きました e2eamlist", 60);
  await note(other, "ほかの人の投稿 e2eamlist", 50);
  // 親しい友達の一覧（同じ kind 30000）は、人のリストに出さない
  await publish(me, { kind: 30000, created_at: now() - 600, tags: [["d", "noroshi-close-friends"], ["title", "親しい友達"]], content: sealFor(me, [["p", other.pk]]) });

  const page = await open(me);
  await goInApp(page, "/lists");
  await until(() => visible(page, "人のリストはまだありません"), "人のリストの画面が開かない", 15_000);
  if (await visible(page, "親しい友達")) throw new Error("親しい友達の一覧が、人のリストに出た");
  await page.getByLabel("新しいリストの名前").fill("e2e 絵描きさん");
  await page.getByText("作る", { exact: true }).click();
  let d;
  await until(
    async () => {
      const got = (await query({ kinds: [30000], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "title" && t[1] === "e2e 絵描きさん"));
      d = got?.tags.find((t) => t[0] === "d")?.[1];
      return !!d;
    },
    "人のリスト（kind 30000）が作られない",
    20_000,
  );
  if (d === "noroshi-close-friends") throw new Error("親しい友達と同じ d タグで作った");
  // 作ったリストを開いた画面で、人を足す・名前を変える
  await until(() => visible(page, "まだだれも入っていません"), "作ったリストの画面が開かない", 10_000);
  await page.getByLabel("リストに足す人（npub・NIP-05）").fill(nip19.npubEncode(artist.pk));
  await page.getByText("足す", { exact: true }).click();
  const listOf = async () => (await query({ kinds: [30000], authors: [me.pk], "#d": [d] })).sort((a, b) => b.created_at - a.created_at)[0];
  await until(async () => (await listOf())?.tags.some((t) => t[0] === "p" && t[1] === artist.pk), "リストに人を足せない", 20_000);
  await page.getByLabel("リストの名前").fill("e2e 絵描き");
  await page.getByText("名前を変える", { exact: true }).click();
  await until(async () => (await listOf())?.tags.some((t) => t[0] === "title" && t[1] === "e2e 絵描き"), "リストの名前を変えられない", 20_000);
  if ((await listOf()).tags.filter((t) => t[0] === "title").length !== 1) throw new Error("名前を変えたら、名前のタグが 2 つになった");
  await amShot(page, "list");

  // ホームのフィードに足して読む
  await page.getByText("ホームのフィードに足す", { exact: true }).click();
  await goInApp(page, "/");
  await until(async () => (await page.getByRole("tab", { name: "e2e 絵描き" }).count()) > 0, "作ったリストがホームのフィードに出ない", 15_000);
  await page.getByRole("tab", { name: "e2e 絵描き" }).first().click();
  await until(() => visible(page, "絵を描きました e2eamlist"), "リストのフィードに、入れた人の投稿が出ない", 15_000);
  await sleep(1500);
  if (await visible(page, "ほかの人の投稿 e2eamlist")) throw new Error("リストのフィードに、入れていない人の投稿が出た");

  // プロフィールの「⋯」→「リストに追加…」
  await goInApp(page, `/user/${other.pk}`);
  await until(() => visible(page, "ほかの人の投稿 e2eamlist"), "プロフィールが開かない", 15_000);
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("リストに追加…", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e 絵描き（1 人）"), "「リストに追加…」に自分のリストが出ない");
  await sleep(600);
  await amShot(page, "add-to-list");
  await page.getByText("e2e 絵描き（1 人）", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await listOf())?.tags.some((t) => t[0] === "p" && t[1] === other.pk), "プロフィールの「リストに追加…」で足せない", 20_000);
  if (!(await listOf()).tags.some((t) => t[0] === "p" && t[1] === artist.pk)) throw new Error("足したら、前に入れた人が消えた");

  // リストを消す（削除の依頼と、中身を空にした版）
  await goInApp(page, `/list/${d}`);
  await until(() => visible(page, "このリストを消す"), "リストの画面が開かない", 10_000);
  await page.getByText("このリストを消す", { exact: true }).click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === `30000:${me.pk}:${d}`)), "リストを消しても、削除の依頼（kind 5）が出ない", 20_000);
  // 消したら前の画面に戻り、ホームのフィードからも外れる
  await until(async () => (await page.getByRole("tab", { name: "e2e 絵描き" }).count()) === 0, "消したリストが、ホームのフィードに残る", 10_000);
  await goInApp(page, "/lists");
  await until(() => visible(page, "人のリストはまだありません"), "消したリストが一覧に残る", 10_000);
  return page;
});

test("Amethyst・リスト：プロフィールのバッジは kind 10008（新しい形）を先に読み、飾り直すと 10008 と 30008 の両方に書く", async () => {
  const me = user("e2e-am-badge-me");
  const issuer = user("e2e-am-badge-issuer");
  await Promise.all([profile(me), profile(issuer)]);
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "e2e-am-new"], ["name", "新しい形のバッジ"]] });
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "e2e-am-old"], ["name", "古い形のバッジ"]] });
  const newCoord = `30009:${issuer.pk}:e2e-am-new`;
  const oldCoord = `30009:${issuer.pk}:e2e-am-old`;
  const awardNew = await publish(issuer, { kind: 8, content: "", tags: [["a", newCoord], ["p", me.pk]] });
  const awardOld = await publish(issuer, { kind: 8, content: "", tags: [["a", oldCoord], ["p", me.pk]] });
  // ほかのクライアントで飾ったもの：新しい形（10008）には新しいバッジ、古い形（30008）には古いバッジ
  await publish(me, { kind: 10008, created_at: now() - 300, content: "", tags: [["a", newCoord], ["e", awardNew.id]] });
  await publish(me, { kind: 30008, created_at: now() - 200, content: "", tags: [["d", "profile_badges"], ["a", oldCoord], ["e", awardOld.id]] });

  const page = await open(me);
  await goInApp(page, `/user/${me.pk}`);
  await until(async () => (await page.getByLabel("バッジ：新しい形のバッジ").count()) > 0, "kind 10008 で飾ったバッジがプロフィールに出ない", 15_000);
  if ((await page.getByLabel("バッジ：古い形のバッジ").count()) > 0) throw new Error("kind 10008 があるのに、古い kind 30008 のバッジまで出た");

  // 飾り直すと、新しい形と古い形の両方に書く
  await goInApp(page, "/profile-edit");
  await until(async () => (await page.getByLabel("古い形のバッジ を飾る").count()) > 0, "もらったバッジが編集に出ない", 15_000);
  await page.getByLabel("古い形のバッジ を飾る").click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  const hasBoth = (e) => !!e && [newCoord, oldCoord].every((c) => e.tags.some((t) => t[0] === "a" && t[1] === c));
  await until(async () => hasBoth(await latestOwn(me, 10008)), "飾ったバッジが kind 10008 に書かれない", 20_000);
  await until(async () => hasBoth(await latestOwn(me, 30008)), "飾ったバッジが古い kind 30008 に書かれない", 20_000);
  const fresh = await latestOwn(me, 10008);
  if (fresh.tags.some((t) => t[0] === "d")) throw new Error("kind 10008 に d タグを付けた");
  const at = fresh.tags.findIndex((t) => t[0] === "a" && t[1] === oldCoord);
  if (fresh.tags[at + 1]?.[0] !== "e" || fresh.tags[at + 1][1] !== awardOld.id) throw new Error("kind 10008 の a と e の組が崩れた");
  if ((await latestOwn(me, 30008)).tags.find((t) => t[0] === "d")?.[1] !== "profile_badges") throw new Error("古い形に d=profile_badges が付いていない");
  return page;
});

test("Amethyst・リスト：Blossom サーバーの一覧（kind 10063）を読み書きし、アップロードはその順に試す", async () => {
  const me = user("e2e-am-blossom-me");
  const peer = user("e2e-am-blossom-peer");
  await profile(peer);
  // ほかのクライアントで決めた一覧（テスト用の Blossom のまね）
  await publish(me, { kind: 10063, created_at: now() - 300, content: "", tags: [["server", `${BASE}/blossom`]] });
  // この端末のアップロード先は受け取らないサーバー。一覧の順に試して、まねのサーバーに置けば送れる
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom-down` } });
  await goInApp(page, "/settings?section=upload");
  await until(() => visible(page, `localhost:${WEB_PORT}/blossom`), "kind 10063 の一覧が設定に出ない", 15_000);
  await until(() => visible(page, "これをアップロード先にする"), "一覧のいちばん上を、アップロード先にする入り口が出ない");
  await amShot(page, "blossom");

  await goInApp(page, `/dm/${peer.pk}`);
  await sleep(1000);
  const file = path.join(ROOT, "assets/icon/icon-192.png");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真・動画を送る（暗号化）").click()]);
  await chooser.setFiles(file);
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "選んだ写真が送る前の欄に置かれない", 5000);
  await page.getByLabel("送信", { exact: true }).click();
  let rumor;
  await until(
    async () => {
      rumor = (await rumorsFor(peer, (r) => r.kind === 15))[0];
      return !!rumor;
    },
    "アップロード先が受け取らないとき、kind 10063 のサーバーに置いて送れない",
    20_000,
  );
  if (!rumor.content.startsWith(`${BASE}/blossom/`)) throw new Error(`kind 10063 のサーバーに置いていない：${rumor.content}`);

  // 一覧に足して公開する（server タグの順のまま）
  await goInApp(page, "/settings?section=upload");
  await until(() => visible(page, "署名して公開"), "一覧の編集が出ない", 10_000);
  await page.getByLabel("足す Blossom サーバーの URL").fill("https://blossom.e2e-am.example");
  await page.getByText("＋ 追加", { exact: true }).filter({ visible: true }).last().click();
  await page.getByText("署名して公開", { exact: true }).filter({ visible: true }).last().click();
  await until(
    async () => {
      const servers = ((await latestOwn(me, 10063))?.tags ?? []).filter((t) => t[0] === "server").map((t) => t[1]);
      return servers.length === 2 && servers[0] === `${BASE}/blossom` && servers[1] === "https://blossom.e2e-am.example";
    },
    "Blossom サーバーの一覧（kind 10063）を公開できない",
    20_000,
  );
  return page;
});

test("Amethyst・リスト：検索のリレーの一覧（kind 10007）を読み書きする", async () => {
  const me = user("e2e-am-search-me");
  // 2026-11-01 にフォローしているタグの確かめを外したとき、この準備の行まで一緒に消えていた（いつも失敗していた）
  await publish(me, { kind: 10007, created_at: now() - 300, content: "", tags: [["relay", "wss://search.e2e-am.example"]] });

  const page = await open(me);
  await goInApp(page, "/settings?section=searchRelays");
  await until(() => visible(page, /search\.e2e-am\.example/), "kind 10007 の検索のリレーが設定に出ない", 15_000);
  await page.getByLabel("追加するリレーの URL").fill("wss://search2.e2e-am.example");
  await page.getByText("＋ 追加", { exact: true }).click();
  await page.getByText("署名して公開", { exact: true }).click();
  await until(
    async () => {
      const relays = ((await latestOwn(me, 10007))?.tags ?? []).filter((t) => t[0] === "relay").map((t) => t[1]);
      return relays.includes("wss://search.e2e-am.example/") && relays.includes("wss://search2.e2e-am.example/");
    },
    "検索のリレーの一覧（kind 10007）を公開できない",
    20_000,
  );
  return page;
});

// ─── Amethyst・通知と投稿（コメントの通知・書き直し・下書きをそろえる・知らない種類・橋渡し・アプリの名前・件名） ───

test("Amethyst・通知と投稿：NIP-22 のコメント（kind 1111）が返信として通知に出て、バッジ・予定への出欠・投票の答えも通知に出る（作った人でない人のバッジは出さない）", async () => {
  const me = user("e2e-am-alert-me");
  const friend = user("e2e-am-alert-friend");
  const other = user("e2e-am-alert-other");
  const impostor = user("e2e-am-alert-impostor");
  for (const u of [me, friend, other, impostor]) await profile(u);
  await contacts(me, [friend, impostor]);
  // 自分の写真（kind 20）へのコメント（e・p が自分）と、自分のスレッドの中でほかの人へのコメント（P だけが自分）
  const pic = await publish(me, { kind: 20, content: "e2e 広場の写真", tags: [["imeta", "url https://example.com/a.jpg", "m image/jpeg"]] });
  const otherComment = await publish(other, { kind: 1111, content: "ほかの人のコメント", tags: [["E", pic.id, "", me.pk], ["K", "20"], ["P", me.pk], ["e", pic.id, "", me.pk], ["k", "20"], ["p", me.pk]] });
  await publish(friend, { kind: 1111, content: "写真へのコメントです", tags: [["E", pic.id, "", me.pk], ["K", "20"], ["P", me.pk], ["e", pic.id, "", me.pk], ["k", "20"], ["p", me.pk]] });
  await publish(friend, { kind: 1111, content: "スレッドのなかのコメント", tags: [["E", pic.id, "", me.pk], ["K", "20"], ["P", me.pk], ["e", otherComment.id, "", other.pk], ["k", "1111"], ["p", other.pk]] });
  // バッジ（作った人が贈ったもの）と、作った人でない人が贈った偽物
  await publish(friend, { kind: 30009, content: "", tags: [["d", "e2e-am-badge"], ["name", "コメント名人"]] });
  await publish(friend, { kind: 8, content: "", tags: [["a", `30009:${friend.pk}:e2e-am-badge`], ["p", me.pk]] });
  await publish(impostor, { kind: 8, content: "", tags: [["a", `30009:${friend.pk}:e2e-am-badge`], ["p", me.pk]] });
  // 自分のイベントの予定への出欠
  await publish(me, { kind: 31923, content: "", tags: [["d", "e2e-am-meet"], ["title", "のろし勉強会"], ["start", String(now() + 86400)]] });
  await publish(friend, { kind: 31925, content: "", tags: [["a", `31923:${me.pk}:e2e-am-meet`], ["d", "rsvp-e2e"], ["status", "accepted"], ["p", me.pk]] });
  // 自分の投票への答え（答えには p タグがない）
  const poll = await publish(me, { kind: 1068, content: "好きな季節は？", tags: [["option", "o1", "春"], ["option", "o2", "秋"]] });
  await publish(friend, { kind: 1018, content: "", tags: [["e", poll.id], ["response", "o1"]] });

  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "写真へのコメントです"), "自分の写真へのコメント（kind 1111）が通知に出ない", 15_000);
  await until(() => visible(page, "スレッドのなかのコメント"), "自分のスレッドの中のコメント（P だけが自分）が通知に出ない", 15_000);
  await until(() => visible(page, "がバッジを贈りました"), "バッジ（kind 8）が通知に出ない", 15_000);
  await until(() => visible(page, "コメント名人"), "バッジの名前が出ない", 15_000);
  await until(() => visible(page, "が参加します"), "予定への出欠（kind 31925）が通知に出ない", 15_000);
  await until(() => visible(page, "のろし勉強会"), "予定の題名が出ない", 15_000);
  await until(() => visible(page, "が投票しました"), "投票の答え（kind 1018）が通知に出ない", 15_000);
  await until(() => visible(page, "好きな季節は？"), "答えた投票の文が出ない", 15_000);
  await sleep(1000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-alerts.png") });
  if ((await page.getByText("がバッジを贈りました").filter({ visible: true }).count()) !== 1) throw new Error("バッジを作った人でない人の贈りもの（偽物）まで通知に出た");
  // 「返信・メンション」の絞り込みにコメントも入る
  await page.getByText("返信・メンション", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "写真へのコメントです"), "「返信・メンション」にコメントが出ない");
  if (await visible(page, "がバッジを贈りました")) throw new Error("「返信・メンション」にバッジが出た");
  return page;
});

test("Amethyst・通知と投稿：書き直し（kind 1010）は書いた本人のものだけ効いて「編集済み」と前の版が出る。自分の投稿は「編集として出す」で、消さずに直せる", async () => {
  const me = user("e2e-am-edit-me");
  const friend = user("e2e-am-edit-friend");
  const stranger = user("e2e-am-edit-stranger");
  for (const u of [me, friend, stranger]) await profile(u);
  await contacts(me, [friend]);
  const orig = await note(friend, "まちがえた元の文", 120);
  await publish(friend, { kind: 1010, created_at: now() - 60, content: "なおした新しい文", tags: [["e", orig.id]] });
  // ほかの人の 1010（正しい署名）と、本人になりすました偽の署名の 1010（どちらもあとの時刻）は効かない
  await publish(stranger, { kind: 1010, created_at: now() - 30, content: "他人がのっとった文", tags: [["e", orig.id]] });
  await sendRaw(forge(friend, { kind: 1010, created_at: now() - 10, content: "偽の署名の文", tags: [["e", orig.id]] }));
  const page = await open(me);
  await until(() => visible(page, "なおした新しい文"), "書いた本人の書き直し（kind 1010）がタイムラインに効かない", 15_000);
  await until(() => visible(page, "編集済み"), "「編集済み」の札が出ない");
  await sleep(1500);
  if (await visible(page, "他人がのっとった文")) throw new Error("書いた本人でない人の 1010 が効いた");
  if (await visible(page, "偽の署名の文")) throw new Error("署名の正しくない 1010 が効いた");
  if (await visible(page, "まちがえた元の文")) throw new Error("書き直したのに、元の文のまま出ている");
  // 一覧の行の書き直しは、反応の数の問い合わせに相乗りして届く（行ごとに 1010 だけの REQ を別に送らない）
  const editOnly = ((await statsAt(RELAY)).recent ?? []).filter((r) =>
    r.filters.some((f) => Array.isArray(f.kinds) && f.kinds.length === 1 && f.kinds[0] === 1010 && (f["#e"] ?? []).includes(orig.id)),
  );
  if (editOnly.length > 0) throw new Error(`タイムラインの行が、書き直し（1010）だけを別に聞いた：${editOnly.length} 回`);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-edited-timeline.png") });
  await page.getByLabel("編集済み。押すと前の版を見る").filter({ visible: true }).first().click();
  await until(() => visible(page, "まちがえた元の文"), "編集の履歴に元の文が出ない");
  await until(() => visible(page, "いまの版"), "編集の履歴に「いまの版」が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-edit-history.png") });

  // 自分の投稿を、編集として出す（いいねが付いたまま、消さない）
  const mine = await note(me, "自分のまちがい", 10);
  await publish(friend, { kind: 7, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
  await page.goto(`${BASE}/thread/${mine.id}`);
  await until(() => visible(page, "自分のまちがい"), "自分の投稿が開けない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("書き直す", { exact: true }).click();
  await until(async () => (await page.locator("textarea").first().inputValue()) === "自分のまちがい", "書き直すときに元の文が入らない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-rewrite-compose.png") });
  if ((await page.getByRole("radio", { name: "書き直しの出し方：編集として出す" }).getAttribute("aria-checked")) !== "true") throw new Error("初めの出し方が「編集として出す」になっていない");
  await page.locator("textarea").first().fill("自分のなおした文");
  await page.getByText("書き直す", { exact: true }).filter({ visible: true }).last().click();
  await until(
    async () => (await query({ kinds: [1010], authors: [me.pk] })).some((e) => e.content === "自分のなおした文" && e.tags.some((t) => t[0] === "e" && t[1] === mine.id)),
    "編集（kind 1010）がリレーに届かない",
    15_000,
  );
  await until(() => visible(page, "自分のなおした文"), "編集したあと、スレッドが新しい文にならない", 15_000);
  await sleep(1500);
  if ((await query({ kinds: [5], authors: [me.pk] })).length > 0) throw new Error("編集として出したのに、元の投稿を消した（kind 5）");
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "自分のなおした文")) throw new Error("編集として出したのに、新しい投稿（kind 1）を上げた");
  const edit = (await query({ kinds: [1010], authors: [me.pk] }))[0];
  if (edit.tags.some((t) => t[0] === "p")) throw new Error("自分の投稿の編集に p タグ（だれかへの知らせ）が付いた");
  return page;
});

test("Amethyst・通知と投稿：下書きをほかの端末とそろえる（NIP-37）。オンにすると自分あてに暗号化した kind 31234 に置き、別のブラウザの下書きの一覧に出て、消すと空の 31234 で消える", async () => {
  const me = user("e2e-am-draft-me");
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=posting`);
  await page.getByRole("switch", { name: "下書きをほかの端末とそろえる" }).click();
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("ほかの端末で続きを書く下書き");
  await sleep(700);
  await page.getByLabel("閉じる", { exact: true }).filter({ visible: true }).first().click(); // 投稿画面はシートなので、左上は「×」（閉じる）
  await until(async () => (await query({ kinds: [31234], authors: [me.pk] })).some((e) => e.content), "下書き（kind 31234）がリレーに置かれない", 25_000);
  const wrap = (await query({ kinds: [31234], authors: [me.pk] })).find((e) => e.content);
  const inner = JSON.parse(nip44.decrypt(wrap.content, nip44.getConversationKey(me.sk, me.pk)));
  if (inner.kind !== 1 || inner.content !== "ほかの端末で続きを書く下書き") throw new Error(`下書きの中身が違う：${JSON.stringify(inner)}`);
  if (!wrap.tags.some((t) => t[0] === "k" && t[1] === "1")) throw new Error("下書きに k タグがない");
  if (!(Number(wrap.tags.find((t) => t[0] === "expiration")?.[1]) > now() + 80 * 86400)) throw new Error("下書きに 90 日の expiration が付いていない");
  const d = wrap.tags.find((t) => t[0] === "d")[1];

  // 別のブラウザ（設定も下書きも空）：オンにするまでは読まない
  const page2 = await open(me);
  await page2.goto(`${BASE}/drafts`);
  await sleep(2000);
  if (await visible(page2, "ほかの端末で続きを書く下書き")) throw new Error("設定がオフなのに、ほかの端末の下書きを読んだ");
  await page2.goto(`${BASE}/settings?section=posting`);
  await page2.getByRole("switch", { name: "下書きをほかの端末とそろえる" }).click();
  await page2.goto(`${BASE}/drafts`);
  await until(() => visible(page2, "ほかの端末で続きを書く下書き"), "別のブラウザの下書きの一覧に出ない", 15_000);
  if (process.env.SHOT) await page2.screenshot({ path: path.join(process.env.SHOT, "am-drafts-synced.png") });
  await page2.getByText("ほかの端末で続きを書く下書き").click();
  await until(async () => (await page2.locator("textarea").first().inputValue()) === "ほかの端末で続きを書く下書き", "ほかの端末の下書きを開いても文が戻らない");
  await page2.goto(`${BASE}/drafts`);
  await until(() => visible(page2, "ほかの端末で続きを書く下書き"), "下書きの一覧に戻れない");
  await page2.getByLabel("この下書きを消す").first().click();
  await until(
    async () => {
      const list = (await query({ kinds: [31234], authors: [me.pk], "#d": [d] })).sort((a, b) => b.created_at - a.created_at);
      return list[0]?.content === "";
    },
    "消した下書きが、空の 31234 で上げ直されない",
    25_000,
  );
  return page2;
});

test("Amethyst・通知と投稿：知らない種類は alt の文と「ほかのアプリで開く」（NIP-89・なければ njump.me）、コード・ファイル・Wiki はカードで出る", async () => {
  const me = user("e2e-am-kind-me");
  const friend = user("e2e-am-kind-friend");
  for (const u of [me, friend]) await profile(u);
  await contacts(me, [friend]);
  const nev = (e) => nip19.neventEncode({ id: e.id, kind: e.kind, author: e.pubkey, relays: [RELAY] });
  const odd = await publish(friend, { kind: 4242, content: '{"secret":"生の中身"}', tags: [["alt", "テスト用のふしぎな記録"]] });
  const bare = await publish(friend, { kind: 4243, content: '{"y":2}' });
  const code = await publish(friend, { kind: 1337, content: 'console.log("のろし");\nconst a = 1;', tags: [["l", "javascript"], ["name", "hello.js"]] });
  const file = await publish(friend, { kind: 1063, content: "設計図です", tags: [["url", "https://files.example/plan.pdf"], ["m", "application/pdf"], ["size", "20480"], ["x", "00"]] });
  await publish(friend, { kind: 30818, content: "= のろし\n\nのろしは、煙で遠くへ知らせる方法です。", tags: [["d", "noroshi"], ["title", "のろし"]] });
  await publish(friend, { kind: 31990, content: JSON.stringify({ name: "ふしぎアプリ" }), tags: [["d", "fushigi"], ["k", "4242"], ["web", "https://fushigi.example/e/<bech32>", "nevent"]] });
  await note(friend, `ふしぎな引用 nostr:${nev(odd)}`, 50);
  await note(friend, `alt のない引用 nostr:${nev(bare)}`, 40);
  await note(friend, `コードの引用 nostr:${nev(code)}`, 30);
  await note(friend, `ファイルの引用 nostr:${nev(file)}`, 20);
  await note(friend, `Wiki の引用 nostr:${nip19.naddrEncode({ kind: 30818, pubkey: friend.pk, identifier: "noroshi", relays: [RELAY] })}`, 10);
  const page = await open(me);
  await until(() => visible(page, "テスト用のふしぎな記録"), "知らない種類の引用に alt の文が出ない", 15_000);
  await until(async () => (await page.getByLabel("ふしぎアプリ で開く").count()) > 0, "その種類を扱えるアプリ（kind 31990）で開く入り口が出ない", 15_000);
  // アプリの名前はだれでも書けるので、開く先のホスト名も出す
  if ((await page.getByLabel("ふしぎアプリ で開く（fushigi.example）").count()) === 0) throw new Error("ほかのアプリで開く入り口に、開く先のホスト名が出ない");
  if (await visible(page, "生の中身")) throw new Error("知らない種類の生の中身（JSON）をそのまま出した");
  await until(() => visible(page, "このアプリでは表示できない種類の投稿（kind 4243）"), "alt のない知らない種類に説明が出ない", 15_000);
  await until(async () => (await page.getByLabel("njump.me で開く").count()) > 0, "扱えるアプリがないとき njump.me の入り口が出ない", 15_000);
  await until(() => visible(page, "hello.js"), "コードの断片（kind 1337）のカードに名前が出ない", 15_000);
  await until(() => visible(page, "javascript"), "コードの断片の言語が出ない");
  await until(async () => (await page.getByLabel("コードをコピー").count()) > 0, "コードのコピーのボタンがない");
  await until(() => visible(page, "plan.pdf"), "ファイルの説明（kind 1063）のカードに名前が出ない", 15_000);
  await until(() => visible(page, "application/pdf · 20 KB"), "ファイルの種類と大きさが出ない");
  await until(() => visible(page, "のろしは、煙で遠くへ知らせる方法です。"), "Wiki（kind 30818）の頭の数行が出ない", 15_000);
  if (process.env.SHOT) {
    await page.screenshot({ path: path.join(process.env.SHOT, "am-kinds-1.png") });
    await page.getByText("hello.js").first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.SHOT, "am-kinds-2.png") });
  }
  // 知らない種類のスレッド
  await page.goto(`${BASE}/thread/${odd.id}`);
  await until(() => visible(page, "テスト用のふしぎな記録"), "知らない種類のスレッドに alt の文が出ない", 15_000);
  if (await visible(page, "生の中身")) throw new Error("知らない種類のスレッドで生の中身を出した");
  return page;
});

test("Amethyst・通知と投稿：橋渡しされた投稿（NIP-48）に「ActivityPub から」、件名（NIP-14）は太字で、スレッドの主役に「via ○○」。アプリの名前（client タグ）は設定でオンにしたときだけ付ける", async () => {
  const me = user("e2e-am-meta-me");
  const friend = user("e2e-am-meta-friend");
  for (const u of [me, friend]) await profile(u);
  await contacts(me, [friend]);
  await publish(friend, { kind: 1, created_at: now() - 30, content: "Misskey から来た投稿", tags: [["proxy", "https://misskey.example/notes/abc", "activitypub"]] });
  const subj = await publish(friend, { kind: 1, created_at: now() - 20, content: "件名つきの本文", tags: [["subject", "今日のお知らせ"], ["client", "Amethyst"]] });
  const page = await open(me);
  await until(async () => (await page.getByLabel("ActivityPub から橋渡しされた投稿。元の投稿を開く").count()) > 0, "橋渡しされた投稿に「ActivityPub から」の札が出ない", 15_000);
  await until(() => visible(page, "今日のお知らせ"), "件名（subject）が出ない", 15_000);
  if (await visible(page, "via Amethyst")) throw new Error("一覧の行にまで「via ○○」を出した（スレッドの主役だけ）");
  await page.goto(`${BASE}/thread/${subj.id}`);
  await until(() => visible(page, "via Amethyst"), "スレッドの主役に「via Amethyst」が出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-meta-thread.png") });

  // 自分の投稿：初めはアプリの名前を付けない。設定でオンにすると ["client","Noroshi"]
  const post = async (text) => {
    await page.goto(`${BASE}/compose`);
    await page.locator("textarea").first().fill(text);
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
    await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === text), `「${text}」が上がらない`, 15_000);
    return (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === text);
  };
  const plain = await post("アプリの名前なしの投稿");
  if (plain.tags.some((t) => t[0] === "client")) throw new Error("設定がオフなのに client タグを付けた");
  await page.goto(`${BASE}/settings?section=posting`);
  await page.getByRole("switch", { name: "アプリの名前を付ける" }).click();
  const named = await post("アプリの名前つきの投稿");
  if (!named.tags.some((t) => t[0] === "client" && t[1] === "Noroshi")) throw new Error("設定をオンにしても client タグが付かない");
  return page;
});

// ─── Amethyst・動画と写真 ───────────────────────────────

test("Amethyst・動画と写真：ライブ配信のカードからアプリの中の画面を開き、チャット（kind 1311）を書くと別のアカウントで読める（偽の署名・ミュートした人のチャットは出ない）", async () => {
  const me = user("e2e-live-me");
  const host = user("e2e-live-host");
  const viewer = user("e2e-live-viewer");
  const muted = user("e2e-live-muted");
  for (const u of [host, viewer, muted]) await profile(u);
  await contacts(me, [host]);
  await contacts(viewer, [host]);
  await publish(host, {
    kind: 30311,
    content: "",
    tags: [["d", "chat1"], ["title", "チャットの配信"], ["status", "live"], ["streaming", "https://example.com/live.m3u8"], ["p", host.pk, "", "host"]],
  });
  const coord = `30311:${host.pk}:chat1`;
  const naddr = nip19.naddrEncode({ kind: 30311, pubkey: host.pk, identifier: "chat1" });
  await publish(muted, { kind: 1311, created_at: now() - 30, content: "ミュートした人のチャット", tags: [["a", coord, "", "root"]] });
  await sendRaw(forge(viewer, { kind: 1311, created_at: now() - 20, content: "偽物のチャット", tags: [["a", coord, "", "root"]] }));
  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  await page.goto(`${BASE}/live`);
  await until(() => visible(page, "チャットの配信"), "ライブ配信が一覧に出ない", 15_000);
  await page.getByLabel(/^ライブ中：チャットの配信。押すと配信の画面を開きます/).filter({ visible: true }).first().click();
  await until(() => page.url().includes(`/stream/${naddr}`), "カードを押しても、アプリの中の配信の画面が開かない");
  // Chrome は HLS を読めないので、黒い枠にせずわけと「外で開く」を出す（読めるブラウザなら <video> で再生する）
  await until(
    async () => (await visible(page, /HLS/)) || (await page.locator('video[src*="live.m3u8"]').count()) > 0,
    "配信の映像も、再生できないわけも出ない",
  );
  await page.getByLabel("チャットに書く").fill("こんばんは、配信見てます");
  await page.getByLabel("チャットに送る").click();
  let mine;
  await until(
    async () => {
      mine = (await query({ kinds: [1311], authors: [me.pk] }))[0];
      return !!mine;
    },
    "チャット（kind 1311）が上がらない",
    15_000,
  );
  if (!mine.tags.some((t) => t[0] === "a" && t[1] === coord)) throw new Error("チャットの a タグが配信を指していない");
  await until(() => visible(page, "こんばんは、配信見てます"), "書いたチャットが画面に出ない");
  if (await visible(page, "ミュートした人のチャット")) throw new Error("ミュートした人のチャットを出した");

  // 別のアカウントで読める（ミュートしていないので、ほかの人のチャットも出る。偽の署名のものは出さない）
  const other = await open(viewer);
  await other.goto(`${BASE}/stream/${naddr}`);
  await until(() => visible(other, "こんばんは、配信見てます"), "別のアカウントでチャットが読めない", 15_000);
  await until(() => visible(other, "ミュートした人のチャット"), "ほかの人のチャットが読めない");
  if (await visible(other, "偽物のチャット")) throw new Error("署名の偽物のチャットを出した");
  // Zap の画面へ（配信に Zap）
  await other.getByLabel("配信に Zap を送る").click();
  await until(() => other.url().includes("/zap"), "配信の Zap の画面が開かない");
  return page;
});

test("Amethyst・動画と写真：動画の投稿（NIP-71）は動画のカードで出て、押すとその場で再生する。縦の短い動画も出て、ホームに「動画」を足せる", async () => {
  const me = user("e2e-video-me");
  const friend = user("e2e-video-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const clip = `${BASE}/e2e-media/clip.webm`;
  const thumb = `${BASE}/e2e/icon-192.png`;
  const video = await publish(friend, {
    kind: 21,
    created_at: now() - 120,
    content: "夕焼けの動画です",
    tags: [["title", "夕焼けの丘"], ["imeta", `url ${clip}`, "m video/webm", "dim 160x90", `image ${thumb}`, "duration 2"], ["duration", "2"]],
  });
  await publish(friend, {
    kind: 34236,
    created_at: now() - 60,
    content: "縦の動画です",
    tags: [["d", "short1"], ["title", "縦のけむり"], ["imeta", `url ${clip}`, "m video/webm", "dim 90x160", `image ${thumb}`]],
  });
  await note(friend, "動画でないふつうの投稿", 30);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${video.id}`);
  const card = page.getByLabel(/^動画「夕焼けの丘」、0:02。押すと再生/).filter({ visible: true });
  await until(async () => (await card.count()) > 0, "動画の投稿が、題と長さのある動画のカードで出ない", 15_000);
  await until(() => visible(page, "夕焼けの動画です"), "動画の説明が出ない");
  if ((await page.locator("video").count()) > 0) throw new Error("押す前から動画を読んでいる");
  await card.first().click();
  await until(async () => (await page.locator('video[src*="clip.webm"]').count()) > 0, "押しても、その場で動画を再生しない");
  await until(
    async () => page.locator('video[src*="clip.webm"]').first().evaluate((v) => v.readyState >= 1 || v.currentTime > 0),
    "動画が読み込まれない",
  );
  // ホームの「フォロー」にも、動画の投稿が並ぶ
  await page.goto(`${BASE}/`);
  await until(async () => (await page.getByLabel(/^動画「夕焼けの丘」/).filter({ visible: true }).count()) > 0, "フォローのタイムラインに動画の投稿が出ない", 15_000);
  // ＋ の「ホームのフィード」から「動画」を足す
  await page.goto(`${BASE}/home-feeds`);
  await until(async () => (await page.getByLabel("動画 をホームに足す", { exact: true }).count()) > 0, "足せるフィードに「動画」がない");
  await page.getByLabel("動画 をホームに足す", { exact: true }).click();
  await page.goto(`${BASE}/`);
  await until(async () => (await page.getByRole("tab", { name: "動画", exact: true }).count()) > 0, "ホームに「動画」が出ない", 15_000);
  await page.getByRole("tab", { name: "動画", exact: true }).click();
  await until(async () => (await page.getByLabel(/^動画「縦のけむり」、縦の動画。押すと再生/).filter({ visible: true }).count()) > 0, "「動画」に縦の短い動画が出ない", 15_000);
  await until(async () => (await page.getByLabel(/^動画「夕焼けの丘」/).filter({ visible: true }).count()) > 0, "「動画」にふつうの動画が出ない");
  if (await visible(page, "動画でないふつうの投稿")) throw new Error("「動画」に動画でない投稿が出た");
  return page;
});

test("Amethyst・動画と写真：写真を添付して「写真として出す」を選ぶと kind 20（imeta に写真、本文は説明）で上がり、タイムラインでも写真で出る", async () => {
  const me = user("e2e-pic-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  // 添付がないあいだは選べない
  await sleep(500);
  await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
  await until(() => composeMoreOpen(page), "「そのほか」が開かない");
  if ((await page.getByRole("button", { name: "写真として出す", exact: true }).count()) > 0) throw new Error("添付がないのに「写真として出す」が出ている");
  await page.locator("textarea").first().fill("丘の上の写真 #のろし");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "選んだ写真が並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "写真を置き終わらない");
  await composeTool(page, "写真として出す");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [20], authors: [me.pk] }))[0];
      return !!ev;
    },
    "写真の投稿（kind 20）が上がらない",
    15_000,
  );
  if (ev.content !== "丘の上の写真 #のろし") throw new Error(`写真の投稿の本文が説明だけになっていない（${ev.content}）`);
  const imeta = ev.tags.find((t) => t[0] === "imeta") ?? [];
  const url = imeta.find((v) => v.startsWith("url "))?.slice(4);
  if (!url || !imeta.includes("m image/png")) throw new Error("写真の投稿の imeta に写真がない");
  if (!ev.tags.some((t) => t[0] === "x") || !ev.tags.some((t) => t[0] === "m" && t[1] === "image/png")) throw new Error("写真の投稿に x・m のタグがない");
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("ふつうの投稿（kind 1）でも上げた");
  // タイムライン（フォロー。自分の投稿も並ぶ）に、写真のカードで出る
  await page.goto(`${BASE}/`);
  await until(() => visible(page, "丘の上の写真"), "写真の投稿がタイムラインに出ない", 15_000);
  const hash = url.split("/").pop().split(".")[0];
  await until(async () => (await page.locator(`img[src*="${hash}"]`).filter({ visible: true }).count()) > 0, "写真の投稿の写真がタイムラインに出ない");
  return page;
});

// ─── 落書き（docs/doodle.md）────────────────

/** 落書きの紙の位置（下から出てくる動きが終わって、止まるまで待つ） */
async function doodlePaper(page) {
  const paper = page.getByLabel(/^落書きの紙/).filter({ visible: true }).first();
  await paper.waitFor({ timeout: 15_000 });
  let box = null;
  await until(async () => {
    const prev = box;
    box = await paper.boundingBox();
    return !!prev && !!box && prev.y === box.y && prev.x === box.x && prev.width === box.width;
  }, "落書きの紙の位置が決まらない");
  return box;
}

/** 紙の上に 1 本の線を引く（from・to は紙の中の割合） */
async function doodleStroke(page, box, from, to) {
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  for (let i = 1; i <= 16; i++) {
    const t = i / 16;
    await page.mouse.move(box.x + box.width * (from[0] + (to[0] - from[0]) * t), box.y + box.height * (from[1] + (to[1] - from[1]) * t + Math.sin(t * 6) * 0.05));
  }
  await page.mouse.up();
}

/**
 * 画像の中の点を数える（ページの中で読む。CSP が eval を禁じているので、条件は数の範囲で渡す）。
 * picks：名前 → { min: [r, g, b, a], max: [r, g, b, a], box?: [x0, y0, x1, y1]（絵の中の割合） }
 */
const countPixels = (page, src, picks, { frame = "first" } = {}) =>
  page.evaluate(
    async ({ src, picks, frame }) => {
      const blob = await (await fetch(src)).blob();
      let bmp;
      let frames = 1;
      if (frame === "last") {
        // 動く GIF のいちばん最後のコマ（前のコマを重ねた、できあがった絵）。ImageDecoder は重ねたコマを返す
        const dec = new ImageDecoder({ data: blob.stream(), type: "image/gif" });
        await dec.tracks.ready;
        frames = dec.tracks.selectedTrack.frameCount;
        bmp = (await dec.decode({ frameIndex: frames - 1 })).image;
      } else bmp = await createImageBitmap(blob);
      const c = document.createElement("canvas");
      c.width = bmp.displayWidth ?? bmp.width;
      c.height = bmp.displayHeight ?? bmp.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(bmp, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const out = { width: c.width, height: c.height, total: c.width * c.height, frames };
      const rules = Object.entries(picks).map(([k, p]) => ({ k, min: p.min ?? [0, 0, 0, 0], max: p.max ?? [255, 255, 255, 255], box: p.box }));
      for (const r of rules) out[r.k] = 0;
      for (let i = 0; i < d.length; i += 4) {
        const n = i / 4;
        const x = (n % c.width) / c.width;
        const y = Math.floor(n / c.width) / c.height;
        for (const r of rules) {
          if (r.box && (x < r.box[0] || y < r.box[1] || x > r.box[2] || y > r.box[3])) continue;
          let ok = true;
          for (let ch = 0; ch < 4; ch++) if (d[i + ch] < r.min[ch] || d[i + ch] > r.max[ch]) ok = false;
          if (ok) out[r.k]++;
        }
      }
      return out;
    },
    { src, picks, frame },
  );

/** 投稿が指している描き順のイベント（kind 2773）を取ってきて、形を確かめる。返すのは { ref: タグ, event, doc: 中身 } */
async function strokesOf(ev, author) {
  const ref = ev.tags.find((t) => t[0] === "noroshi-doodle");
  if (!ref) throw new Error(`投稿に、描き順への参照（noroshi-doodle）がない（${JSON.stringify(ev.tags)}）`);
  const x = imetaOf(ev).x;
  if (!/^[0-9a-f]{64}$/.test(ref[1]) || ref[3] !== x) throw new Error(`描き順への参照がおかしい（${JSON.stringify(ref)}）`);
  if (ev.tags.some((t) => t[0] === "e" && t[1] === ref[1])) throw new Error("描き順のイベントを e タグで指している（返信・メンションと読まれる）");
  let event;
  await until(async () => {
    event = (await query({ kinds: [2773], authors: [author.pk] })).find((e) => e.id === ref[1]);
    return !!event;
  }, "描き順のイベント（kind 2773）が上がらない");
  if (!event.tags.some((t) => t[0] === "x" && t[1] === x)) throw new Error("描き順のイベントに、絵のハッシュ（x）がない");
  if (!event.tags.some((t) => t[0] === "alt")) throw new Error("描き順のイベントに alt（NIP-31）がない");
  if (event.tags.some((t) => ["p", "t", "e"].includes(t[0]))) throw new Error(`描き順のイベントに、中身から作ったタグが付いた（${JSON.stringify(event.tags)}）`);
  if (event.content.length > 40_000) throw new Error(`描き順のデータが大きすぎる（${event.content.length} 文字）`);
  const doc = JSON.parse(event.content);
  if (doc.v !== 1 || !Array.isArray(doc.s)) throw new Error("描き順のデータの形がおかしい");
  return { ref, event, doc };
}

/** タイムライン・スレッドで「描くところを見る」を押し、再生が始まって、終わるとふつうの画像に戻るのを確かめる */
async function watchReplay(page, { skip = false } = {}) {
  const play = page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true }).first();
  await play.waitFor({ timeout: 15_000 });
  await play.click();
  const playing = page.getByLabel(/^描くところを再生しています/).filter({ visible: true });
  await until(async () => (await playing.count()) > 0, "描くところの再生が始まらない");
  // 再生のあいだ、線が増えていく（SVG の path の数を見る）
  const paths = () => playing.first().locator("path").count();
  if (skip) {
    await playing.first().click();
    await until(async () => (await playing.count()) === 0, "押しても再生が終わらない", 2000);
  } else {
    let most = 0;
    await until(
      async () => {
        most = Math.max(most, await paths().catch(() => 0));
        return (await playing.count()) === 0;
      },
      "再生が終わらない（数秒に縮めているはず）",
      9000,
    );
    if (most < 1) throw new Error("再生のあいだ、線が 1 本も出なかった");
  }
  await until(async () => (await page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true }).count()) > 0, "再生のあと、ボタンが戻らない");
}

/** imeta タグの値を名前で引く */
const imetaOf = (ev) => {
  const tag = ev.tags.find((t) => t[0] === "imeta") ?? [];
  return Object.fromEntries(tag.slice(1).map((v) => [v.slice(0, v.indexOf(" ")), v.slice(v.indexOf(" ") + 1)]));
};

test("落書き：線を描いて（色・太さ・ひとつ戻す・やり直す）添付すると、描いていく様子の動く GIF（720 四方）の URL と imeta が kind 1 に入り、描きかけは閉じても戻る", async () => {
  const me = user("e2e-draw-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("描いてみた");
  await composeTool(page, "落書き");
  let box = await doodlePaper(page);
  await doodleStroke(page, box, [0.15, 0.3], [0.85, 0.35]);
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.2, 0.7], [0.8, 0.6]);
  await doodleStroke(page, box, [0.5, 0.1], [0.5, 0.9]);
  // ひとつ戻す（最後の線だけ消える）→ やり直す（戻る）→ もう一度戻す
  await page.getByLabel("ひとつ戻す").click();
  await page.getByLabel("やり直す").click();
  await page.getByLabel("ひとつ戻す").click();
  // 誤って閉じても、描きかけは残る：閉じて開き直す・ページを読み込み直して開き直す、のどちらでも続きから描ける
  await page.getByLabel("落書きを閉じる").click();
  await until(async () => (await page.getByLabel(/^落書きの紙/).filter({ visible: true }).count()) === 0, "落書きが閉じない");
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("描いてみた");
  await composeTool(page, "落書き");
  box = await doodlePaper(page);
  await until(() => visible(page, "描きかけを戻しました"), "読み込み直したあと、描きかけが戻らない");
  // 戻した絵で、戻す・やり直すも続けられる
  await page.getByLabel("ひとつ戻す").click();
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.2, 0.7], [0.8, 0.6]);
  await shotIf(page, "doodle-pad");
  await page.getByRole("button", { name: "この絵を添付する" }).click();
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "描いた絵が添付に並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "描いた絵を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("描いてみた"));
      return !!ev;
    },
    "落書きの投稿が上がらない",
    15_000,
  );
  const imeta = imetaOf(ev);
  if (!imeta.url || !ev.content.includes(imeta.url)) throw new Error("描いた絵の URL が投稿に入っていない");
  if (imeta.m !== "image/gif" || imeta.dim !== "720x720" || !/^[0-9a-f]{64}$/.test(imeta.x ?? "") || imeta.alt !== "落書き") throw new Error(`描いた絵の imeta がおかしい（${JSON.stringify(imeta)}）`);
  const stored = blobs.get(imeta.x);
  if (!stored || stored.subarray(0, 6).toString() !== "GIF89a") throw new Error("置いた絵が GIF でない（ほかのクライアントで描く過程が見えない）");
  // 最初のコマは白紙（ここから描いていく）
  const first = await countPixels(page, imeta.url, { paper: { min: [0xfb - 7, 0xf6 - 7, 0xea - 7, 250], max: [255, 0xf6 + 7, 0xea + 7, 255] } });
  if (first.paper !== first.total) throw new Error(`GIF の最初のコマが白紙でない（${JSON.stringify(first)}）`);
  // 紙の色でない点（線）があり、朱の線も入っている。最後の線（縦の線）は「ひとつ戻す」で消えている
  // 和紙の色（#fbf6ea）のまわり
  const PAPER_MIN = [0xfb - 7, 0xf6 - 7, 0xea - 7, 250];
  const PAPER_MAX = [255, 0xf6 + 7, 0xea + 7, 255];
  const counts = await countPixels(page, imeta.url, {
    paper: { min: PAPER_MIN, max: PAPER_MAX },
    red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] },
    // 縦の線のあったところ（真ん中の上のほう）
    topAll: { box: [0.497, 0.147, 0.503, 0.153] },
    topPaper: { min: PAPER_MIN, max: PAPER_MAX, box: [0.497, 0.147, 0.503, 0.153] },
  }, { frame: "last" });
  const ink = counts.total - counts.paper;
  if (counts.width !== 720 || counts.height !== 720) throw new Error(`絵の大きさが 720 四方でない（${counts.width}x${counts.height}）`);
  if (counts.frames < 3) throw new Error(`GIF が動かない（コマが ${counts.frames}）`);
  if (ink < 900 || counts.red < 450) throw new Error(`描いた線が GIF のできあがりに入っていない（${JSON.stringify(counts)}）`);
  if (counts.topAll === 0 || counts.topPaper !== counts.topAll) throw new Error(`「ひとつ戻す」で消した線が残っている（${JSON.stringify(counts)}）`);
  // 添付したあとは、描きかけを残さない（次に開くと白い紙）
  await page.goto(`${BASE}/compose`);
  await composeTool(page, "落書き");
  await doodlePaper(page);
  if (await visible(page, "描きかけを戻しました")) throw new Error("添付した絵が、描きかけとして残っている");
  return page;
});

test("落書きの再生：描き順は別のイベント（kind 2773）で上げ、投稿から独自のタグで指す。タイムラインの「描くところ」で描いた順に再生し、押すと終わる。投稿を消すと描き順も消す", async () => {
  const me = user("e2e-replay-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("描く順番も見てね");
  await composeTool(page, "落書き");
  const box = await doodlePaper(page);
  await doodleStroke(page, box, [0.15, 0.25], [0.85, 0.3]);
  await page.getByLabel("筆の色：空").click();
  await doodleStroke(page, box, [0.2, 0.5], [0.8, 0.55]);
  // 紙の色のある絵の消しゴムは、紙の色で塗る線になる
  await page.getByLabel("消しゴム").click();
  await doodleStroke(page, box, [0.5, 0.15], [0.5, 0.65]);
  await page.getByLabel("消しゴム").click();
  await page.getByLabel("筆の色：朱").click();
  await doodleStroke(page, box, [0.2, 0.8], [0.8, 0.75]);
  await page.getByRole("button", { name: "この絵を添付する" }).click();
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0 && (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "描いた絵を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("描く順番も見てね"));
      return !!ev;
    },
    "落書きの投稿が上がらない",
    15_000,
  );
  const { event, doc } = await strokesOf(ev, me);
  if (doc.w !== 1000 || doc.h !== 1000 || doc.bg !== "#fbf6ea" || doc.base !== undefined) throw new Error(`描き順のデータの紙がおかしい（${JSON.stringify({ ...doc, s: undefined })}）`);
  // 線は 4 本：色・太さ・開始時刻（最初の線が 0、あとの線ほど大きい）・かかった時間・点
  if (doc.s.length !== 4) throw new Error(`線の数がおかしい（${doc.s.length} 本）`);
  const colors = doc.s.map((x) => x[0]);
  if (colors[0] !== "#2a2723" || colors[1] !== "#3a8ee6" || colors[2] !== "" || colors[3] !== "#e0452f") throw new Error(`線の色（消しゴムは空の文字）がおかしい（${JSON.stringify(colors)}）`);
  const times = doc.s.map((x) => x[2]);
  if (times[0] !== 0 || !(times[1] > times[0] && times[2] > times[1] && times[3] > times[2])) throw new Error(`線の開始時刻がおかしい（${JSON.stringify(times)}）`);
  if (doc.s.some((x) => typeof x[4] !== "string" || x[4].length < 8 || !(x[3] > 0))) throw new Error("線の点・かかった時間が入っていない");
  // タイムラインに、ふつうの画像として出て、「描くところ」のボタンが付く。押すと描いた順に再生し、終わると元の画像に戻る
  await page.goto(`${BASE}/`);
  const hash = imetaOf(ev).x;
  await until(async () => (await page.locator(`img[src*="${hash}"]`).filter({ visible: true }).count()) > 0, "落書きがタイムラインに画像として出ない", 15_000);
  await watchReplay(page);
  await shotIf(page, "doodle-timeline");
  // 押すと、途中で終わる
  await watchReplay(page, { skip: true });
  // 投稿を消すと、描き順のイベントも一緒に消す（削除の依頼に e タグが 2 つ）
  await page.goto(`${BASE}/thread/${ev.id}`);
  await noteMenuItem(page, "この投稿を削除");
  let del;
  await until(async () => {
    del = (await query({ kinds: [5], authors: [me.pk] })).find((d) => d.tags.some((t) => t[0] === "e" && t[1] === ev.id));
    return !!del;
  }, "削除の依頼が上がらない");
  if (!del.tags.some((t) => t[0] === "e" && t[1] === event.id)) throw new Error("投稿を消したのに、描き順のイベントを消していない");
  return page;
});

test("落書きの再生：ほかの人が書いた描き順は使わず、ふつうの画像のまま（再生しない）", async () => {
  const me = user("e2e-replay-bad-me");
  const author = user("e2e-replay-bad-author");
  const other = user("e2e-replay-bad-other");
  await profile(author);
  await contacts(me, [author]);
  const x = "ab".repeat(32);
  const imeta = ["imeta", `url ${BASE}/e2e/icon-192.png`, "m image/png", `x ${x}`, "dim 192x192"];
  const good = { v: 1, w: 1000, h: 1000, bg: "#ffffff", s: [["#e0452f", 14, 0, 500, "ZGTIAcgB"]] };
  // ほかの人が書いた描き順（中身は正しい）を指した投稿
  const stolen = await publish(other, { kind: 2773, content: JSON.stringify(good), tags: [["x", x], ["alt", "x"]] });
  await publish(author, { kind: 1, created_at: now() - 30, content: `ほかの人の描き順 ${BASE}/e2e/icon-192.png`, tags: [imeta, ["noroshi-doodle", stolen.id, RELAY, x]] });
  const page = await open(me);
  await page.goto(`${BASE}/`);
  const play = page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true });
  await until(async () => (await play.count()) === 1, "描き順への参照のある投稿に、ボタンが出ない", 15_000);
  await play.first().click();
  await until(() => visible(page, "描くところのデータが見つかりませんでした"), "ほかの人が書いた描き順なのに、知らせが出ない", 20_000);
  if ((await page.getByLabel(/^描くところを再生しています/).count()) > 0) throw new Error("ほかの人が書いた描き順を再生した");
  // 画像はそのまま出ている
  if ((await page.locator('img[src*="/e2e/icon-192"]').filter({ visible: true }).count()) === 0) throw new Error("再生できなかったあと、画像が出ていない");
  return page;
});

test("落書きの再生：形のおかしい描き順（線の色が色でない）は読まず、ふつうの画像のまま（再生しない）", async () => {
  const me = user("e2e-replay-broken-me");
  const author = user("e2e-replay-broken-author");
  await profile(author);
  await contacts(me, [author]);
  const x = "cd".repeat(32);
  const imeta = ["imeta", `url ${BASE}/e2e/icon-192.png`, "m image/png", `x ${x}`, "dim 192x192"];
  const broken = await publish(author, { kind: 2773, content: JSON.stringify({ v: 1, w: 1000, h: 1000, bg: "#ffffff", s: [["url(#x)", 14, 0, 500, "ZGTIAcgB"]] }), tags: [["x", x], ["alt", "x"]] });
  await publish(author, { kind: 1, created_at: now() - 30, content: `こわれた描き順 ${BASE}/e2e/icon-192.png`, tags: [imeta, ["noroshi-doodle", broken.id, RELAY, x]] });
  const page = await open(me);
  await page.goto(`${BASE}/`);
  const play = page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true });
  await until(async () => (await play.count()) === 1, "ボタンが出ない", 15_000);
  await play.first().click();
  await until(() => visible(page, "描くところのデータが見つかりませんでした"), "形のおかしい描き順なのに、知らせが出ない", 20_000);
  if ((await page.getByLabel(/^描くところを再生しています/).count()) > 0) throw new Error("形のおかしい描き順を再生した");
  return page;
});

test("手描きスタンプ：正方形・透明な紙に描いて 256px の透明な PNG にし、名前を付けて絵文字リスト（kind 10030）に足す。リアクション（kind 7）に :名前: と emoji タグで使え、一覧から外せる", async () => {
  const me = user("e2e-doodle-stamp-me");
  const friend = user("e2e-doodle-stamp-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const target = await publish(friend, { kind: 1, content: "手描きのスタンプください", tags: [] });
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/stamps`);
  await page.getByRole("button", { name: "描いて作る" }).click();
  const box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - 1) > 0.02) throw new Error("スタンプの紙が正方形でない");
  await until(() => visible(page, "スタンプを描く"), "スタンプを描く画面の見出しが出ない");
  // 紙の色は選べない（透明）
  if ((await page.getByLabel(/^紙の色：/).count()) > 0) throw new Error("スタンプなのに、紙の色を選べる");
  await page.getByLabel("筆の色：朱").click();
  await doodleStroke(page, box, [0.2, 0.3], [0.8, 0.3]);
  await doodleStroke(page, box, [0.2, 0.7], [0.8, 0.7]);
  // 消しゴムは線を本当に消す（透明に戻る）：上の線の真ん中
  await page.getByLabel("消しゴム").click();
  await doodleStroke(page, box, [0.5, 0.15], [0.5, 0.45]);
  await shotIf(page, "doodle-stamp");
  // 描いた線が、透明のしるしの市松模様の上に見えている（Web 版で、市松模様が線の上にかぶっていた）
  const onTop = await page.evaluate(
    ({ x, y }) => {
      const svgs = document.elementsFromPoint(x, y).map((el) => el.closest("svg")).filter(Boolean);
      const ink = svgs.findIndex((el) => el.getAttribute("viewBox") === "0 0 1000 1000");
      const checker = svgs.findIndex((el) => el.getAttribute("viewBox") !== "0 0 1000 1000");
      return ink >= 0 && (checker < 0 || ink < checker);
    },
    { x: box.x + box.width * 0.3, y: box.y + box.height * 0.7 },
  );
  if (!onTop) throw new Error("スタンプの紙で、描いた線が市松模様の下に隠れている");
  await page.getByRole("button", { name: "スタンプにする" }).click();
  await until(async () => (await page.getByLabel("スタンプの画像を選び直す").count()) > 0, "描いた絵が、スタンプの画像に入らない");
  // 名前は半角の英数字と _ だけ（ほかの文字は入らない）
  await page.getByLabel("スタンプの名前").fill("neko-ねこ_1");
  if ((await page.getByLabel("スタンプの名前").inputValue()) !== "neko_1") throw new Error("スタンプの名前に、英数字と _ のほかの文字が入った");
  await page.getByText("スタンプを足す").click();
  let list;
  await until(
    async () => {
      list = (await query({ kinds: [10030], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "neko_1"));
      return !!list;
    },
    "手描きスタンプが絵文字リスト（kind 10030）に入らない",
    15_000,
  );
  const url = list.tags.find((t) => t[0] === "emoji" && t[1] === "neko_1")[2];
  if (!url.startsWith(`${BASE}/blossom/`)) throw new Error(`スタンプの画像の置き場所がおかしい（${url}）`);
  // 256 四方の透明な PNG：線のないところは透明、朱の線があり、消しゴムで消したところは透明に戻っている
  const counts = await countPixels(page, url, {
    clear: { max: [255, 255, 255, 0] },
    red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] },
    erasedAll: { box: [0.492, 0.25, 0.508, 0.35] },
    erasedClear: { max: [255, 255, 255, 0], box: [0.492, 0.25, 0.508, 0.35] },
  });
  if (counts.width !== 256 || counts.height !== 256) throw new Error(`スタンプの大きさが 256 四方でない（${counts.width}x${counts.height}）`);
  if (counts.clear < 40_000 || counts.red < 800) throw new Error(`スタンプが透明な地に線、になっていない（${JSON.stringify(counts)}）`);
  if (counts.erasedAll === 0 || counts.erasedClear !== counts.erasedAll) throw new Error(`消しゴムで消したところが透明に戻っていない（${JSON.stringify(counts)}）`);
  // 一覧に並ぶ
  await until(async () => (await page.getByLabel(":neko_1: を外す").count()) > 0, "足したスタンプが一覧に出ない");
  // リアクションのピッカーの「自分のスタンプ」から選んで送る：kind 7、中身は :neko_1:、emoji タグに画像の URL
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "手描きのスタンプください"), "投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
  await page.getByLabel(":neko_1:").first().click();
  let reaction;
  await until(
    async () => {
      reaction = (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).find((e) => e.content === ":neko_1:");
      return !!reaction;
    },
    "手描きスタンプのリアクション（kind 7）が送られない",
    15_000,
  );
  const tag = reaction.tags.find((t) => t[0] === "emoji");
  if (!tag || tag[1] !== "neko_1" || tag[2] !== url) throw new Error(`リアクションの emoji タグがおかしい（${JSON.stringify(tag)}）`);
  // 投稿の下に、絵として出る
  await until(async () => (await page.locator(`img[src="${url}"]`).filter({ visible: true }).count()) > 0, "送ったスタンプが、投稿の下に絵で出ない");
  // 一覧から外す（絵文字リストから消える）
  await page.goto(`${BASE}/stamps`);
  await page.getByLabel(":neko_1: を外す").click();
  await until(async () => !(await latestOwn(me, 10030))?.tags.some((t) => t[0] === "emoji" && t[1] === "neko_1"), "外したスタンプが、絵文字リストに残っている", 15_000);
  return page;
});

test("手書き DM：描いたメモは送る前の欄に置き、送信で暗号化してから置いて kind 15 で送る（サーバーには暗号文だけ。公開のイベントには何も出ない）。受け取った側には絵で出る", async () => {
  const me = user("e2e-doodle-dm-me");
  const peer = user("e2e-doodle-dm-peer");
  await profile(peer);
  await profile(me);
  await dmRelays(me, [RELAY]);
  await dmRelays(peer, [RELAY]);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await sleep(1000);
  const before = blobs.size;
  await page.getByLabel("そのほかの道具").click();
  await page.getByText("手書きメモを送る（暗号化）", { exact: true }).filter({ visible: true }).first().click();
  let box = await doodlePaper(page);
  await until(() => visible(page, "手書きメモ"), "手書きメモの見出しが出ない");
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.15, 0.4], [0.85, 0.45]);
  // 誤って閉じても、この会話の描きかけは残る
  await page.getByLabel("落書きを閉じる").click();
  await until(async () => (await page.getByLabel(/^落書きの紙/).filter({ visible: true }).count()) === 0, "手書きメモが閉じない");
  await page.getByLabel("そのほかの道具").click();
  await page.getByText("手書きメモを送る（暗号化）", { exact: true }).filter({ visible: true }).first().click();
  box = await doodlePaper(page);
  await until(() => visible(page, "描きかけを戻しました"), "手書きメモの描きかけが戻らない");
  await doodleStroke(page, box, [0.15, 0.7], [0.85, 0.65]);
  await shotIf(page, "doodle-dm-pad");
  await page.getByRole("button", { name: "このメモを使う" }).click();
  // 送る前の欄に置く（まだ送らない・まだ何も置かない）
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "描いたメモが送る前の欄に置かれない", 5000);
  await sleep(1200);
  if ((await rumorsFor(peer, (r) => r.kind === 15)).length > 0) throw new Error("描いただけで、メモが送られた");
  if (blobs.size !== before) throw new Error("送る前に、メモをサーバーに置いた");
  await shotIf(page, "doodle-dm-staged");
  await page.getByLabel("送信", { exact: true }).click();
  let rumor;
  await until(
    async () => {
      rumor = (await rumorsFor(peer, (r) => r.kind === 15))[0];
      return !!rumor;
    },
    "手書きメモ（kind 15）が相手に届かない",
    20_000,
  );
  const tag = (n) => rumor.tags.find((t) => t[0] === n)?.[1];
  if (tag("file-type") !== "image/png" || tag("encryption-algorithm") !== "aes-gcm" || tag("dim") !== "1080x1080") throw new Error(`手書きメモのタグがおかしい（${JSON.stringify(rumor.tags)}）`);
  // サーバーにあるのは暗号文だけ。相手の鍵で開くと PNG になる
  const stored = blobs.get(tag("x"));
  if (!stored) throw new Error("暗号化したメモがサーバーにない");
  if (stored.subarray(1, 4).toString() === "PNG") throw new Error("サーバーに、暗号化していない絵が置かれている");
  if (blobs.size !== before + 1) throw new Error(`サーバーに置いたものが 1 つでない（${blobs.size - before}）`);
  const plain = Buffer.from(gcm(hexToBytes(tag("decryption-key")), hexToBytes(tag("decryption-nonce"))).decrypt(new Uint8Array(stored)));
  if (plain.subarray(1, 4).toString() !== "PNG") throw new Error("相手の鍵で開いたメモが PNG でない");
  // 公開のイベントには何も出ない（投稿・描き順のイベントを作らない。鍵と URL は封筒の中だけ）
  const mine = await query({ authors: [me.pk], kinds: [1, 20, 1111, 2773] });
  if (mine.length > 0) throw new Error(`手書き DM で、公開のイベントが上がった（kind ${mine.map((e) => e.kind).join(", ")}）`);
  const wraps = await query({ kinds: [1059], "#p": [peer.pk] });
  if (wraps.some((w) => w.content.includes(tag("x")) || JSON.stringify(w.tags).includes(tag("decryption-key")))) throw new Error("封筒の外に、メモの置き場所か鍵が出ている");
  // 送った側の画面に、絵で出る
  await until(async () => (await page.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0, "送ったメモが吹き出しに出ない", 10_000);
  // 送ったあとは、描きかけを残さない
  await page.getByLabel("そのほかの道具").click();
  await page.getByText("手書きメモを送る（暗号化）", { exact: true }).filter({ visible: true }).first().click();
  await doodlePaper(page);
  if (await visible(page, "描きかけを戻しました")) throw new Error("送ったメモが、描きかけとして残っている");
  await page.context().close();
  // 受け取った側：会話に絵で出る（復号して出す）
  const other = await open(peer);
  await other.goto(`${BASE}/dm/${me.pk}`);
  await until(async () => (await other.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0, "受け取った手書きメモが、絵で出ない", 20_000);
  await until(async () => (await other.locator('img[src^="blob:"]').filter({ visible: true }).count()) > 0, "受け取った手書きメモを復号した絵が出ない", 15_000);
  await shotIf(other, "doodle-dm-received");
  return other;
});

/** 投稿の「返信」を長押しして、「落書きで返信」を選ぶ（スレッドの画面で） */
async function openDoodleReply(page, noteId) {
  await page.goto(`${BASE}/thread/${noteId}`);
  const reply = page.getByLabel(/^返信 \d+件。返信する/).filter({ visible: true }).first();
  await reply.waitFor({ timeout: 15_000 });
  await reply.click({ delay: 800 });
  await page.getByRole("button", { name: "落書きで返信", exact: true }).filter({ visible: true }).first().click();
}

/** 落書きを添付して、返信として上げる。上がった返信（kind 1）を返す */
async function attachAndReply(page, me, text) {
  await page.getByRole("button", { name: "この絵を添付する" }).click();
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "描いた絵が添付に並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "描いた絵を置き終わらない");
  await composeBox(page).fill(text);
  await page.getByText("返信する").filter({ visible: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith(text));
      return !!ev;
    },
    "落書きの返信が上がらない",
    15_000,
  );
  return ev;
}

test("落書きで返信（テキストの投稿）：投稿のカードの上に描いて 1 枚の PNG にし、NIP-10 の root / reply と p タグで返信する", async () => {
  const me = user("e2e-doodle-reply-me");
  const alice = user("e2e-doodle-reply-alice");
  const bob = user("e2e-doodle-reply-bob");
  await profile(alice);
  await profile(bob);
  const root = await note(alice, "スレッドのはじまり", 300);
  // bob の返信（root の印つき）に、落書きで返信する
  const mid = await publish(bob, {
    kind: 1,
    created_at: now() - 120,
    content: "今夜は駅前でハードウェアウォレットの勉強会。セルフカストディを始めたい人ぜひ来てください #bitcoin",
    tags: [["e", root.id, "", "root", alice.pk], ["p", alice.pk]],
  });
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await openDoodleReply(page, mid.id);
  const box = await doodlePaper(page);
  // カードは横長（幅 1000 × 高さ 620）
  if (Math.abs(box.width / box.height - 1000 / 620) > 0.03) throw new Error(`カードの紙の縦横比がおかしい（${box.width}x${box.height}）`);
  await until(() => visible(page, "元の投稿のカードの上に描けます"), "カードに描く案内が出ない");
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.1, 0.85], [0.9, 0.8]);
  await shotIf(page, "doodle-reply-card");
  const ev = await attachAndReply(page, me, "いいね！行きます");
  // NIP-10：root は元の投稿、reply は返信先。p は返信先の人が先頭
  const e = ev.tags.filter((t) => t[0] === "e");
  if (e.length !== 2 || e[0][1] !== root.id || e[0][3] !== "root" || e[1][1] !== mid.id || e[1][3] !== "reply" || e[1][4] !== bob.pk) throw new Error(`返信の e タグがおかしい（${JSON.stringify(e)}）`);
  const p = ev.tags.filter((t) => t[0] === "p").map((t) => t[1]);
  if (p[0] !== bob.pk || !p.includes(alice.pk) || p.includes(me.pk)) throw new Error(`返信の p タグがおかしい（${JSON.stringify(p)}）`);
  const imeta = imetaOf(ev);
  if (!ev.content.includes(imeta.url) || imeta.m !== "image/png" || imeta.dim !== "1080x670" || imeta.alt !== "落書きの返信") throw new Error(`返信の絵の imeta がおかしい（${JSON.stringify(imeta)}）`);
  // 1 枚の絵に、カード（白い地と文字）と朱の線が入っている
  const counts = await countPixels(page, imeta.url, {
    white: { min: [250, 250, 250, 255] },
    red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] },
    // カードの文字（濃い色）：本文のあたり
    text: { max: [90, 90, 100, 255], box: [0.06, 0.3, 0.94, 0.6] },
    clear: { max: [255, 255, 255, 5] },
  });
  if (counts.width !== 1080 || counts.height !== 670) throw new Error(`返信の絵の大きさがおかしい（${counts.width}x${counts.height}）`);
  if (counts.white < 300_000 || counts.red < 1000 || counts.text < 500 || counts.clear > 0) throw new Error(`カードと線が 1 枚に重なっていない（${JSON.stringify(counts)}）`);
  // 描き順のデータには、線と、下に敷いたカード（名前・日付・折り返した行）が入る。再生は、カードの上で線だけを描く
  const { doc } = await strokesOf(ev, me);
  if (doc.bg !== null || doc.base?.t !== "card" || doc.base.name !== "e2e-doodle-reply-bob" || !doc.base.lines.join("").includes("ハードウェアウォレット") || doc.w !== 1000 || doc.h !== 620)
    throw new Error(`描き順のデータに、カードが入っていない（${JSON.stringify({ ...doc, s: undefined })}）`);
  if (doc.s.length !== 1 || doc.s[0][0] !== "#e0452f") throw new Error("描き順のデータの線がおかしい");
  await page.goto(`${BASE}/thread/${ev.id}`);
  await watchReplay(page);
  return page;
});

test("落書きで返信（画像の投稿）：元の画像を下に敷いて描き、縦横比を保った 1 枚にする。何枚かあれば選び、読めない画像はカードに描く", async () => {
  const me = user("e2e-doodle-image-me");
  const author = user("e2e-doodle-image-author");
  await profile(author);
  // 横長の写真 1 枚（同じサーバーなので、中身を読める）
  const photo = `${BASE}/e2e-media/gps.jpg`;
  const one = await note(author, `丘の写真 ${photo}`, 200);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  const size = await page.evaluate(async (src) => {
    const bmp = await createImageBitmap(await (await fetch(src)).blob());
    return { w: bmp.width, h: bmp.height };
  }, photo);
  await openDoodleReply(page, one.id);
  let box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - size.w / size.h) > 0.03) throw new Error(`紙の縦横比が、元の画像と違う（${box.width}x${box.height}、画像 ${size.w}x${size.h}）`);
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.1, 0.5], [0.9, 0.5]);
  // 消しゴムは、線だけを消す（下の画像は消えない）：線の真ん中を縦に消す
  await page.getByLabel("消しゴム").click();
  await doodleStroke(page, box, [0.5, 0.2], [0.5, 0.8]);
  await shotIf(page, "doodle-reply-image");
  const ev = await attachAndReply(page, me, "ここ！");
  const e = ev.tags.filter((t) => t[0] === "e");
  if (e.length !== 1 || e[0][1] !== one.id || e[0][3] !== "root") throw new Error(`返信の e タグがおかしい（${JSON.stringify(e)}）`);
  const imeta = imetaOf(ev);
  const [w, h] = imeta.dim.split("x").map(Number);
  if (Math.max(w, h) !== 1080 || Math.abs(w / h - size.w / size.h) > 0.02) throw new Error(`合成した絵が、元の画像の縦横比でない（${imeta.dim}）`);
  const counts = await countPixels(page, imeta.url, {
    red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] },
    clear: { max: [255, 255, 255, 250] },
    // 消しゴムで消したところ（線の真ん中）に、朱が残っていない
    erasedRed: { min: [201, 0, 0, 250], max: [255, 109, 89, 255], box: [0.495, 0.3, 0.505, 0.7] },
  });
  if (counts.red < 1000) throw new Error(`線が絵に入っていない（${JSON.stringify(counts)}）`);
  if (counts.clear > 0) throw new Error(`消しゴムで下の画像まで消えた・透明なところがある（${JSON.stringify(counts)}）`);
  if (counts.erasedRed > 0) throw new Error(`消しゴムで線が消えていない（${JSON.stringify(counts)}）`);
  // 描き順のデータには、元の画像の URL と線（朱の線と、消しゴムの線）が入る。再生は、元の画像の上で線だけを描く
  const strokes = await strokesOf(ev, me);
  if (strokes.doc.bg !== null || strokes.doc.base?.t !== "image" || strokes.doc.base.url !== photo) throw new Error(`描き順のデータに、元の画像が入っていない（${JSON.stringify(strokes.doc.base)}）`);
  if (strokes.doc.s.length !== 2 || strokes.doc.s[0][0] !== "#e0452f" || strokes.doc.s[1][0] !== "") throw new Error("描き順のデータの線（朱・消しゴム）がおかしい");
  await page.goto(`${BASE}/thread/${ev.id}`);
  await watchReplay(page);
  // 再生のあいだは、元の画像が下に出ている
  await page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel(/^描くところを再生しています/).locator(`image[href*="gps.jpg"]`).count()) > 0, "再生のとき、元の画像が下に出ていない");
  await shotIf(page, "doodle-replay-image");
  await page.getByLabel(/^描くところを再生しています/).first().click();

  // 何枚かある投稿：どの絵に描くかを選ぶ
  const two = await note(author, `2 枚あります ${BASE}/e2e/icon-192.png ${photo}`, 100);
  await openDoodleReply(page, two.id);
  await until(() => visible(page, "どの絵に描きますか？"), "何枚かあるのに、選ぶ画面が出ない");
  await shotIf(page, "doodle-reply-pick");
  await page.getByLabel("画像 1 に描く").click();
  box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - 1) > 0.03) throw new Error("選んだ画像（正方形）の縦横比になっていない");
  // 選び直す → 投稿のカードに描く
  await page.getByRole("button", { name: "下の絵を選び直す" }).click();
  await page.getByRole("button", { name: "投稿のカードに描く" }).click();
  box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - 1000 / 620) > 0.03) throw new Error("カードを選んだのに、カードの紙になっていない");
  await page.getByLabel("落書きを閉じる").click();

  // 中身を読ませないサーバーの画像（別のオリジンで、CORS を許していない）：カードに描く、と知らせる
  const blocked = await note(author, `読めない画像 http://127.0.0.1:${WEB_PORT}/e2e/icon-512.png`, 50);
  await openDoodleReply(page, blocked.id);
  await until(() => visible(page, "この画像は読み込めなかったので、投稿のカードに描きます"), "読めない画像のとき、カードに切り替わらない", 30_000);
  box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - 1000 / 620) > 0.03) throw new Error("読めない画像のとき、カードの紙になっていない");
  // 画像が読めないことは、画面のエラー（CORS のコンソールの行）にしない
  page.errors.length = 0;
  return page;
});

test("Amethyst・動画と写真：「画像を押すまで読まない」「動画を押すまで読まない」で、投稿の画像・動画の表紙が灰色の枠になり、押すと出る", async () => {
  const me = user("e2e-lazy-me");
  const author = user("e2e-lazy-author");
  await profile(author);
  const target = await note(author, `写真です ${BASE}/e2e/icon-192.png`, 60);
  const clip = await publish(author, {
    kind: 21,
    created_at: now() - 30,
    content: "表紙のある動画",
    tags: [["title", "表紙の動画"], ["imeta", `url ${BASE}/e2e-media/clip.webm`, "m video/webm", `image ${BASE}/e2e/icon-512.png`]],
  });
  const page = await open(me, { prefs: { imagesOnTap: true, videosOnTap: true } });
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(async () => (await page.getByLabel("画像を押して読む").filter({ visible: true }).count()) > 0, "画像が灰色の枠にならない", 15_000);
  if ((await page.locator('img[src*="/e2e/icon-192"]').count()) > 0) throw new Error("押す前から画像を読んでいる");
  await page.getByLabel("画像を押して読む").filter({ visible: true }).first().click();
  await until(async () => (await page.locator('img[src*="/e2e/icon-192"]').count()) > 0, "押しても画像が出ない");
  await page.goto(`${BASE}/thread/${clip.id}`);
  await until(async () => (await page.getByLabel("動画を押して読む").filter({ visible: true }).count()) > 0, "動画の表紙が灰色の枠にならない", 15_000);
  if ((await page.locator('img[src*="/e2e/icon-512"]').count()) > 0) throw new Error("押す前から動画の表紙を読んでいる");
  await page.getByLabel("動画を押して読む").filter({ visible: true }).first().click();
  await until(async () => (await page.locator('img[src*="/e2e/icon-512"]').count()) > 0, "押しても動画の表紙が出ない");
  // 設定 → 表示 で切り替えられる
  await page.goto(`${BASE}/settings?section=display`);
  await until(async () => (await page.getByRole("switch", { name: "画像を押すまで読まない" }).count()) > 0, "設定に「画像を押すまで読まない」がない");
  await until(async () => (await page.getByRole("switch", { name: "動画を押すまで読まない" }).count()) > 0, "設定に「動画を押すまで読まない」がない");
  return page;
});

// ─── Amethyst・記事と予定（NIP-52 の予定を作る・NIP-23 の記事を書く・NIP-84 のハイライト・NIP-7D の話題） ───

test("Amethyst・記事と予定：予定を作ると kind 31923（日本時間・D）が届いて一覧に出て、参加にすると 1 時間前に「通知」で知らせる", async () => {
  const me = user("e2e-cal-make-me");
  await profile(me);
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/events`);
  await page.getByRole("button", { name: "予定を作る" }).first().click();
  await page.getByLabel("予定の名前").fill("e2e 勉強会");
  await page.getByLabel("予定の場所").fill("駅前のカフェ");
  await page.getByLabel("予定の説明").fill("持ち物はノートです");
  await page.getByLabel("予定のハッシュタグ").fill("#勉強会");
  // はじめは明日の 19 時（日本時間）。1 時間後にして 20 時に（終わりも同じだけ動く）
  await page.getByLabel("始まりの時を後にする").click();
  await until(() => visible(page, "20 時"), "始まりの時が動かない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "event-new.png"), fullPage: true });
  await page.getByRole("button", { name: "予定を出す" }).click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [31923], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "title" && t[1] === "e2e 勉強会"));
      return !!ev;
    },
    "予定（kind 31923）が届かない",
    15_000,
  );
  const tag = (n) => ev.tags.find((t) => t[0] === n)?.[1];
  const jst = new Date(Date.now() + 9 * 3600_000);
  const want = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate() + 1, 20 - 9, 0) / 1000;
  if (Number(tag("start")) !== want) throw new Error(`始まりが明日の 20 時（日本時間）でない：${tag("start")} / ${want}`);
  if (Number(tag("end")) !== want + 2 * 3600) throw new Error(`終わりが 2 時間後でない：${tag("end")}`);
  if (tag("start_tzid") !== "Asia/Tokyo") throw new Error("start_tzid が Asia/Tokyo でない");
  if (tag("D") !== String(Math.floor(want / 86400))) throw new Error(`日の番号（D）が合わない：${tag("D")}`);
  if (tag("location") !== "駅前のカフェ" || tag("t") !== "勉強会" || ev.content !== "持ち物はノートです") throw new Error("場所・タグ・説明が入っていない");
  // タイムラインへのお知らせ（予定のカードが付く naddr）
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.includes("予定を作りました") && e.content.includes("nostr:naddr1")), "タイムラインへのお知らせが届かない", 15_000);
  // くわしい画面が開き、参加にすると 1 時間前に知らせる
  await until(() => visible(page, "まだ参加の返事はありません"), "予定のくわしい画面が開かない", 15_000);
  await page.getByLabel("参加と返事する").filter({ visible: true }).first().click();
  await until(
    async () => (await query({ kinds: [31925], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "status" && t[1] === "accepted")),
    "参加の返事（kind 31925）が上がらない",
    15_000,
  );
  await until(() => visible(page, /に知らせます$/), "参加にしても、知らせる時刻を出さない");
  await until(() => visible(page, "参加（1 人）"), "参加する人の一覧に自分が出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "event-detail.png") });
  // 一覧に出て、参加の人数も出る
  await page.goto(`${BASE}/events`);
  await until(() => visible(page, "e2e 勉強会"), "作った予定が「イベント」に出ない", 15_000);
  await until(() => visible(page, "1 人が参加"), "一覧に参加の人数が出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "events.png") });
  // 1 時間前になると「通知」に出る
  await page.goto(`${BASE}/alerts`);
  await until(() => page.getByLabel(/^あとで知らせる投稿 1 件/).isVisible(), "始まる前の知らせが待っている一覧に入らない", 15_000);
  if (await visible(page, "もうすぐ始まります")) throw new Error("時刻の前に知らせた");
  await page.clock.setSystemTime((want - 3600 + 30) * 1000);
  await page.clock.runFor(61_000);
  await until(() => visible(page, /もうすぐ始まります：e2e 勉強会/), "1 時間前になっても「通知」に出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "event-reminder.png") });
  return page;
});

test("Amethyst・記事と予定：自分の予定を書き直すと同じ d の新しい版（招いた人は残る）、取り消すと kind 5 が届いて一覧から消える", async () => {
  const me = user("e2e-cal-edit-me");
  const friend = user("e2e-cal-edit-friend");
  await profile(me);
  await profile(friend);
  // 分の単位の時刻（書き直す画面は分まで選ぶ）
  const start = Math.floor((now() + 3 * 86400) / 60) * 60;
  await publish(me, {
    kind: 31923,
    created_at: now() - 60,
    content: "はじめの説明",
    tags: [["d", "e2e-edit"], ["title", "書き直す前の予定"], ["start", String(start)], ["start_tzid", "Asia/Tokyo"], ["p", friend.pk]],
  });
  const naddr = nip19.naddrEncode({ kind: 31923, pubkey: me.pk, identifier: "e2e-edit" });
  const page = await open(me);
  await page.goto(`${BASE}/event/${naddr}`);
  await until(() => visible(page, "書き直す前の予定"), "予定のくわしい画面が開かない", 15_000);
  await page.getByRole("button", { name: "書き直す" }).click();
  await until(async () => (await page.getByLabel("予定の名前").inputValue().catch(() => "")) === "書き直す前の予定", "書き直す画面に、前の中身が入らない", 15_000);
  await page.getByLabel("予定の名前").fill("書き直した予定");
  await page.getByRole("button", { name: "書き直して出す" }).click();
  let latest;
  await until(
    async () => {
      const list = (await query({ kinds: [31923], authors: [me.pk], "#d": ["e2e-edit"] })).sort((a, b) => b.created_at - a.created_at);
      latest = list[0];
      return list.length >= 2 && latest.tags.some((t) => t[0] === "title" && t[1] === "書き直した予定");
    },
    "書き直した版（同じ d）が届かない",
    15_000,
  );
  if (!latest.tags.some((t) => t[0] === "p" && t[1] === friend.pk)) throw new Error("書き直したら、招いた人（p）が消えた");
  if (Number(latest.tags.find((t) => t[0] === "start")?.[1]) !== start) throw new Error("書き直しで始まりの時刻が変わった");
  await until(() => visible(page, "書き直した予定"), "書き直したあと、新しい名前で出ない", 15_000);
  await page.getByRole("button", { name: "取り消す" }).click();
  await until(
    async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === `31923:${me.pk}:e2e-edit`)),
    "取り消し（kind 5 の a タグ）が届かない",
    15_000,
  );
  await page.goto(`${BASE}/events`);
  await sleep(2500);
  if (await visible(page, "書き直した予定")) throw new Error("取り消した予定が一覧に出ている");
  return page;
});

test("Amethyst・記事と予定：記事を下書き（30024）で置いて公開（30023）し、書き直しても同じ d。ホームのフィードに「記事」を足せる", async () => {
  const me = user("e2e-article-me");
  await profile(me);
  const page = await open(me);
  await page.goto(`${BASE}/articles`);
  await page.getByRole("button", { name: "記事を書く" }).first().click();
  await page.getByLabel("記事の題").fill("e2e の記事");
  await page.getByLabel("記事の本文").fill("## はじめに\n\nこれは **e2e** の記事です。~~古い~~ と *斜体* も使えます。\n\n- いち\n  - 入れ子\n- [x] 済んだこと\n\n| 名前 | 数 |\n| --- | ---: |\n| りんご | 3 |");
  await page.getByLabel("記事のハッシュタグ").fill("#Nostr #日記");
  // 本文の下に、記事の画面と同じ部品で見え方が出る（見出し・箇条書き・表）
  const preview = page.getByLabel("記事の見え方の見本");
  await until(async () => (await preview.getByText("はじめに").count()) > 0 && (await preview.getByText("りんご").count()) > 0 && (await preview.getByText("入れ子").count()) > 0, "見え方の見本が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "article-new.png") });
  if (process.env.SHOT) {
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.SHOT, "article-new-preview.png") });
  }
  await page.getByRole("button", { name: "下書きとして置く" }).click();
  let draft;
  await until(
    async () => {
      draft = (await query({ kinds: [30024], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "title" && t[1] === "e2e の記事"));
      return !!draft;
    },
    "下書き（kind 30024）が届かない",
    15_000,
  );
  const d = draft.tags.find((t) => t[0] === "d")[1];
  await page.getByRole("button", { name: "公開する" }).click();
  let pub;
  await until(
    async () => {
      pub = (await query({ kinds: [30023], authors: [me.pk], "#d": [d] }))[0];
      return !!pub;
    },
    "公開した記事（kind 30023・下書きと同じ d）が届かない",
    15_000,
  );
  const ptag = (e, n) => e.tags.filter((t) => t[0] === n).map((t) => t[1]);
  if (!ptag(pub, "published_at")[0]) throw new Error("published_at がない");
  if (ptag(pub, "t").join(",") !== "nostr,日記") throw new Error(`ハッシュタグが小文字の t タグで入らない：${ptag(pub, "t")}`);
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === `30024:${me.pk}:${d}`)), "公開したあと、下書きを取り消さない", 15_000);
  await until(() => visible(page, "の記事です"), "公開したあと、記事の画面が開かない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "article-read.png"), fullPage: true });
  // 書き直す（同じ d・はじめて公開した時刻はそのまま）
  await page.getByLabel("この記事を書き直す").click();
  await until(async () => (await page.getByLabel("記事の題").inputValue().catch(() => "")) === "e2e の記事", "書き直す画面に、前の中身が入らない", 15_000);
  await page.getByLabel("記事の題").fill("e2e の記事（改）");
  await page.getByRole("button", { name: "書き直して公開" }).click();
  await until(
    async () => {
      const list = (await query({ kinds: [30023], authors: [me.pk], "#d": [d] })).sort((a, b) => b.created_at - a.created_at);
      return list.length >= 2 && ptag(list[0], "title")[0] === "e2e の記事（改）" && ptag(list[0], "published_at")[0] === ptag(pub, "published_at")[0];
    },
    "書き直した記事（同じ d・同じ published_at）が届かない",
    15_000,
  );
  // 自分の記事：公開したものだけで、下書きは残らない
  await page.goto(`${BASE}/articles`);
  await page.getByRole("tab", { name: "自分の記事" }).click();
  await until(() => visible(page, "e2e の記事（改）"), "自分の記事に出ない", 15_000);
  if (await visible(page, /^下書き · /)) throw new Error("公開したあとも下書きが残っている");
  // ホームのフィードに「記事」を足す
  await page.goto(`${BASE}/home-feeds`);
  await page.getByLabel("記事 をホームに足す").click();
  await page.goto(BASE);
  await page.getByRole("tab", { name: "記事", exact: true }).click();
  await until(() => visible(page, "e2e の記事（改）"), "ホームの「記事」に記事が出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "home-articles.png") });
  if (await visible(page, /^e2e の記事$/)) throw new Error("書き直す前の版も並んでいる");
  return page;
});

test("Amethyst・記事と予定：記事の文を選ぶとハイライト（kind 9802）が出て、記事の画面に印、タイムラインでは引用のカードになる", async () => {
  const me = user("e2e-hl-me");
  const author = user("e2e-hl-author");
  const other = user("e2e-hl-other");
  for (const u of [me, author, other]) await profile(u);
  await contacts(me, [author, other]);
  const article = await publish(author, {
    kind: 30023,
    created_at: now() - 600,
    content: "## 見出し\n\n最初の段落です。とても大事なことが書いてあります。\n\n二つ目の段落です。",
    tags: [["d", "e2e-hl"], ["title", "e2e ハイライトの記事"], ["published_at", String(now() - 600)]],
  });
  const coord = `30023:${author.pk}:e2e-hl`;
  await publish(other, { kind: 9802, created_at: now() - 300, content: "二つ目の段落", tags: [["a", coord], ["p", author.pk, "", "author"]] });
  const naddr = nip19.naddrEncode({ kind: 30023, pubkey: author.pk, identifier: "e2e-hl" });
  const page = await open(me);
  await page.goto(`${BASE}/article/${naddr}`);
  await until(() => visible(page, "とても大事なこと"), "記事が開かない", 15_000);
  await until(() => visible(page, "ハイライト 1 件"), "ほかの人のハイライトの数が出ない", 15_000);
  // マウスで文を選ぶ（Web 版）
  await page.evaluate((needle) => {
    const body = document.getElementById("article-body");
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.nodeValue.indexOf(needle);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + needle.length);
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
    throw new Error("文が見つからない");
  }, "とても大事なこと");
  await page.getByRole("button", { name: "選んだ文をハイライト" }).click();
  await page.getByLabel("ハイライトに添えるひとこと").fill("ここが好き");
  await page.getByRole("button", { name: "ハイライトを出す" }).click();
  let hl;
  await until(
    async () => {
      hl = (await query({ kinds: [9802], authors: [me.pk] }))[0];
      return !!hl;
    },
    "ハイライト（kind 9802）が届かない",
    15_000,
  );
  const htag = (n) => hl.tags.find((t) => t[0] === n);
  if (hl.content !== "とても大事なこと") throw new Error(`ハイライトの文が違う：${hl.content}`);
  if (htag("a")?.[1] !== coord) throw new Error("a タグで記事を指していない");
  if (htag("e")?.[1] !== article.id) throw new Error("e タグで記事の版を指していない");
  if (htag("p")?.[1] !== author.pk || htag("p")?.[3] !== "author") throw new Error("p タグに書いた人（author）が入っていない");
  if (!htag("context")?.[1]?.includes("最初の段落です")) throw new Error("context にまわりの段落が入っていない");
  if (htag("comment")?.[1] !== "ここが好き") throw new Error("comment にひとことが入っていない");
  // 記事の画面：数が増え、段落に印
  await until(() => visible(page, "ハイライト 2 件"), "自分のハイライトで数が増えない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "article-highlights.png") });
  await until(async () => (await page.getByLabel("この段落のハイライト 1 件を見る").count()) >= 2, "ハイライトされた段落に印が付かない", 15_000);
  // タイムライン：引用のカード（ひとこと・文・記事の題）
  await page.goto(BASE);
  await until(async () => (await page.getByLabel("ハイライト：とても大事なこと").count()) > 0, "タイムラインにハイライトのカードが出ない", 15_000);
  await until(() => visible(page, "ここが好き"), "ハイライトのひとことが出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "home-highlight.png") });
  if (await visible(page, "への返信")) throw new Error("ハイライトを、もとの記事への返信として出している");
  // ハイライトへの返信（kind 1111）は、ハイライトのスレッドに出る（もとの記事のスレッドにしない）
  await publish(other, { kind: 1111, content: "わかる", tags: [["E", hl.id, "", me.pk], ["K", "9802"], ["P", me.pk], ["e", hl.id, "", me.pk], ["k", "9802"], ["p", me.pk]] });
  await page.goto(`${BASE}/thread/${hl.id}`);
  await until(() => visible(page, "わかる"), "ハイライトへの返信が、ハイライトのスレッドに出ない", 15_000);
  await until(async () => (await page.getByLabel("ハイライトのもとの記事「e2e ハイライトの記事」を開く").count()) > 0, "ハイライトのもとの記事の題が出ない", 15_000);
  await page.getByLabel("ハイライトのもとの記事「e2e ハイライトの記事」を開く").first().click();
  await until(() => visible(page, "二つ目の段落です"), "ハイライトから記事が開かない", 15_000);
  await until(() => visible(page, "ハイライト 2 件"), "開き直した記事に、ハイライトの数が出ない", 15_000);
  return page;
});

test("Amethyst・記事と予定：部屋（NIP-29）で話題（kind 11）を立てて返信（kind 1111）でき、フォローの人の話題はタイムラインで題つきのカードになる", async () => {
  const me = user("e2e-topic-me");
  const host = user("e2e-topic-relay");
  const friend = user("e2e-topic-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await publish(host, { kind: 39000, content: "", tags: [["d", "topicroom"], ["name", "話題の部屋"], ["public"], ["open"]] });
  await publish(host, { kind: 39002, content: "", tags: [["d", "topicroom"], ["p", friend.pk], ["p", me.pk]] });
  const topic = await publish(friend, { kind: 11, created_at: now() - 120, content: "薪の組み方について話しましょう", tags: [["h", "topicroom"], ["title", "焚き火の作り方"]] });
  // 部屋の外のふつうの話題（ほかのクライアントで書いたもの）
  await publish(friend, { kind: 11, created_at: now() - 60, content: "なんでも話そう", tags: [["title", "雑談スレ"]] });
  const page = await open(me);
  await page.goto(`${BASE}/group/topicroom?relay=${encodeURIComponent(RELAY)}`);
  await page.getByLabel("この部屋の話題（スレッド）を見る").click({ timeout: 15_000 });
  await until(() => visible(page, "焚き火の作り方"), "部屋の話題が一覧に出ない", 15_000);
  await page.getByRole("button", { name: "話題を立てる" }).click();
  await page.getByLabel("話題の題").fill("e2e の話題");
  await page.getByLabel("話題の本文").fill("みんなでどう？");
  await page.getByRole("button", { name: "話題を立てる" }).click();
  await until(
    async () => (await query({ kinds: [11], authors: [me.pk], "#h": ["topicroom"] })).some((e) => e.content === "みんなでどう？" && e.tags.some((t) => t[0] === "title" && t[1] === "e2e の話題")),
    "話題（kind 11、h と title）が届かない",
    15_000,
  );
  await until(() => visible(page, "e2e の話題"), "立てた話題が一覧に出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "group-topics.png") });
  await page.getByLabel(/^話題：焚き火の作り方/).click();
  await until(() => visible(page, "薪の組み方について話しましょう"), "話題を開いても本文が出ない", 15_000);
  await page.getByLabel("話題に返信する").fill("いいですね");
  await page.getByLabel("返信を送る").click();
  let reply;
  await until(
    async () => {
      reply = (await query({ kinds: [1111], authors: [me.pk] }))[0];
      return !!reply;
    },
    "話題への返信（kind 1111）が届かない",
    15_000,
  );
  const rt = (n) => reply.tags.find((t) => t[0] === n)?.[1];
  if (rt("h") !== "topicroom" || rt("E") !== topic.id || rt("e") !== topic.id || rt("K") !== "11" || rt("k") !== "11") throw new Error(`返信のタグが NIP-22・NIP-29 の形でない：${JSON.stringify(reply.tags)}`);
  await until(() => visible(page, "いいですね"), "返信が話題に出ない");
  await until(() => visible(page, "返信 1 件"), "返信の数が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "group-topic.png") });
  // タイムライン：フォローの人の話題は、題と本文のカード
  await page.goto(BASE);
  await until(() => visible(page, "雑談スレ"), "タイムラインに話題の題が出ない", 15_000);
  await until(() => visible(page, "なんでも話そう"), "タイムラインに話題の本文が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "home-topics.png") });
  return page;
});

// ─── Amethyst・お金（ウォレットなしの Zap・ワンタップでつなぐ・名前を出さない Zap・Zap を分ける・もらった Zap・ウォレットの記録） ───

/**
 * Lightning アドレス（LNURL）のサーバーのまね。https://<domain>/.well-known/lnurlp/<名前> と請求書の取り先を page.route で答える。
 * provider：受領に署名する鍵（nostrPubkey）。invoices に、出した請求書・preimage・受け取った Zap のリクエストを残す
 */
async function lnurlMock(page, { domain, provider }) {
  const m = { invoices: [] };
  await page.route(`https://${domain}/**`, async (route) => {
    const url = new URL(route.request().url());
    const headers = { "content-type": "application/json", "access-control-allow-origin": "*" };
    if (url.pathname.startsWith("/.well-known/lnurlp/")) {
      const name = url.pathname.split("/").pop();
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ tag: "payRequest", callback: `https://${domain}/cb/${name}`, minSendable: 1000, maxSendable: 100_000_000_000, metadata: "[]", allowsNostr: true, nostrPubkey: provider.pk }),
      });
    }
    if (url.pathname.startsWith("/cb/")) {
      const msat = Number(url.searchParams.get("amount"));
      const raw = url.searchParams.get("nostr");
      const request = JSON.parse(raw ?? "null");
      const [pr, preimage] = payableInvoice(msat / 1000, raw ?? undefined);
      m.invoices.push({ pr, preimage, request, msat });
      return route.fulfill({ status: 200, headers, body: JSON.stringify({ pr, routes: [] }) });
    }
    return route.fulfill({ status: 404, headers, body: "{}" });
  });
  /** 受領（kind 9735）を出す。from を変えると、ほかの人が書いた偽物 */
  m.receipt = (inv, from = provider) => {
    const tagOf = (name) => inv.request.tags.find((t) => t[0] === name)?.[1];
    const e = tagOf("e");
    return publish(from, { kind: 9735, tags: [["p", tagOf("p")], ...(e ? [["e", e]] : []), ["bolt11", inv.pr], ["description", JSON.stringify(inv.request)]] });
  };
  return m;
}

/** SHOT=フォルダ のとき、この画面を撮って残す（見た目を確かめるため） */
const moneyShot = async (page, name, wait = 600) => {
  if (!process.env.SHOT) return;
  await sleep(wait);
  await page.screenshot({ path: path.join(process.env.SHOT, `money-${name}.png`) });
};

/** lud16 を書いたプロフィール */
const lnProfile = (u, lud16) => publish(u, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: u.name, lud16 }) });

test("Amethyst・お金：ウォレットをつないでいなくても Zap できる（請求書の QR・ウォレットのアプリで払う・コピー。偽の受領では「送りました」にならず、本物の受領で「送りました」）", async () => {
  const me = user("e2e-zapnw-me");
  const friend = user("e2e-zapnw-friend");
  const provider = user("e2e-zapnw-ln");
  await profile(me);
  await lnProfile(friend, "friend@ln.example.com");
  const post = await note(friend, "ウォレットなしで Zap してね", 60);
  const page = await open(me);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  await goInApp(page, `/zap?event=${post.id}`);
  await until(() => visible(page, /ウォレットをつないでいません/), "ウォレットがないときの案内が出ない", 15_000);
  await page.getByLabel("金額（sats）").fill("21");
  await page.getByLabel("コメント").fill("いつもありがとう");
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, "21 sats の請求書"), "請求書が出ない", 25_000);
  if (!(await visible(page, "ウォレットのアプリで払う"))) throw new Error("「ウォレットのアプリで払う」がない");
  if ((await page.getByLabel(/^請求書の QR コード/).count()) === 0) throw new Error("請求書の QR コードがない");
  await moneyShot(page, "invoice");
  // 頼んだ金額・宛先の Zap のリクエストを、自分の鍵で署名している
  const inv = ln.invoices[0];
  if (!inv || inv.msat !== 21_000) throw new Error(`頼んだ金額が違う：${inv?.msat}`);
  const tag = (name) => inv.request.tags.find((t) => t[0] === name)?.[1];
  if (inv.request.kind !== 9734 || inv.request.pubkey !== me.pk || tag("e") !== post.id || tag("p") !== friend.pk || inv.request.content !== "いつもありがとう")
    throw new Error(`Zap のリクエストがおかしい：${JSON.stringify(inv.request)}`);
  if (inv.request.tags.some((t) => t[0] === "anon")) throw new Error("名前を出さないにしていないのに anon が付いた");
  await page.getByRole("button", { name: "請求書をコピー" }).click();
  await until(() => visible(page, "請求書をコピーしました"), "請求書をコピーできない");
  const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
  if (copied !== inv.pr) throw new Error("コピーした請求書が違う");
  // ほかの人が書いた受領（中のリクエストは本物）では「送りました」にしない
  await ln.receipt(inv, user("e2e-zapnw-impostor"));
  await sleep(2500);
  if (await visible(page, /送りました/)) throw new Error("ほかの人が書いた受領で「送りました」にした");
  // 相手のサーバーが書いた受領が届くと「送りました」
  await ln.receipt(inv);
  await until(() => visible(page, /送りました/), "本物の受領が届いても「送りました」にならない", 20_000);
  return page;
});

test("Amethyst・お金：投稿の請求書の「払う」は、ウォレットをつないでいなければウォレットのアプリ・コピー・QR コードで払う", async () => {
  const me = user("e2e-invnw-me");
  const friend = user("e2e-invnw-friend");
  await profile(friend);
  const [pr] = payableInvoice(42);
  const post = await note(friend, `この請求書をお願いします ${pr}`, 30);
  const page = await open(me);
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "この請求書をお願いします"), "投稿の画面に移れない", 15_000);
  await page.getByRole("button", { name: "払う", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "42 sats の請求書"), "ウォレットがないのに、払い方のメニューが出ない", 10_000);
  if (!(await visible(page, "ウォレットのアプリで払う")) || !(await visible(page, "請求書をコピー"))) throw new Error("払い方の選びが足りない");
  await moneyShot(page, "pay-elsewhere");
  if (page.dialogs.some((d) => /払いますか/.test(d))) throw new Error("ウォレットがないのに NWC で払う確認を出した");
  return page;
});

test("Amethyst・お金：名前を出さない Zap は、使い捨ての鍵で署名して anon を付ける（つないだウォレットで払う）", async () => {
  const me = user("e2e-zapanon-me");
  const friend = user("e2e-zapanon-friend");
  const provider = user("e2e-zapanon-ln");
  await profile(me);
  await lnProfile(friend, "friend@ln.example.com");
  const post = await note(friend, "名前を出さずに Zap してね", 60);
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me);
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  // ウォレットは、LNURL のまねが出した請求書なら払う（preimage を知っている）
  wallet.onAsk = (method, params) => {
    if (method !== "pay_invoice") return;
    const inv = ln.invoices.find((i) => i.pr === params.invoice);
    if (inv) wallet.preimages.set(params.invoice, inv.preimage);
  };
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  await goInApp(page, `/zap?event=${post.id}`);
  await until(() => visible(page, "名前を出さずに送る"), "「名前を出さずに送る」がない", 15_000);
  await moneyShot(page, "zap-wallet");
  await page.getByLabel("金額（sats）").fill("21");
  await page.getByLabel("コメント").fill("だれでしょう");
  await page.getByRole("switch", { name: "名前を出さずに送る" }).click();
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, "⚡ 21 sats を送りました"), "名前を出さない Zap を払えない", 30_000);
  const inv = ln.invoices[0];
  const { verifyEvent } = await import("nostr-tools/pure");
  if (!inv) throw new Error("請求書を取りに来ていない");
  if (inv.request.pubkey === me.pk) throw new Error("名前を出さない Zap なのに、自分の鍵で署名した");
  if (!inv.request.tags.some((t) => t[0] === "anon" && t.length === 1)) throw new Error(`anon タグがない：${JSON.stringify(inv.request.tags)}`);
  if (!verifyEvent(inv.request)) throw new Error("使い捨ての鍵の署名が正しくない");
  if (inv.request.content !== "だれでしょう" || inv.request.tags.find((t) => t[0] === "e")?.[1] !== post.id) throw new Error("ひとこと・投稿がリクエストに入っていない");
  if (!wallet.asks.some((a) => a.method === "pay_invoice" && a.params.invoice === inv.pr)) throw new Error("ウォレットに払いを頼んでいない");
  wallet.close();
  return page;
});

test("Amethyst・お金：ウォレットのアプリから戻ってきたら（satsosnostr://nwc-connect）つながる。頼んでいない返事は、つなぐ前に聞く", async () => {
  const me = user("e2e-nwcdl-me");
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me);
  // 読めない返事
  await page.goto(`${BASE}/nwc-connect?value=${encodeURIComponent("nostr+walletconnect://だめ")}`);
  await until(() => visible(page, "受け取った接続を読み取れませんでした"), "読めない返事を知らせない", 15_000);
  // このアプリから頼んでいない返事（だれかのリンク）：つなぐ前に聞く
  await page.goto(`${BASE}/nwc-connect?value=${encodeURIComponent(wallet.uri)}`);
  await until(() => visible(page, "ウォレットから接続が届きました"), "頼んでいない返事なのに、つなぐ前に聞かない", 15_000);
  await moneyShot(page, "nwc-ask");
  await sleep(1500);
  if (wallet.asks.length > 0) throw new Error("押す前にウォレットにつないだ");
  const secretHex = wallet.uri.match(/secret=([0-9a-f]+)/)[1];
  if (page.url().includes(secretHex)) throw new Error(`接続文字列が URL に残っている：${page.url()}`);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "「つなぐ」を押してもつながらない", 20_000);
  // 記録（list_transactions）に答えないウォレットでは、最近の出入りを出さない
  if (await visible(page, "最近の出入り")) throw new Error("記録に答えないウォレットなのに、最近の出入りを出した");

  // このアプリから頼んだ返事（合言葉が合う）：聞かずにつなぐ
  const wallet2 = fakeWallet();
  await wallet2.start();
  const page2 = await open(me);
  const state = "ab".repeat(12);
  await page2.evaluate((s) => localStorage.setItem("noroshi.nwc.pairing", JSON.stringify({ state: s, at: Date.now() })), state);
  // ウォレットによっては、callback（?state=…）のうしろにさらに「?value=」を付ける。それでも読む
  await page2.goto(`${BASE}/nwc-connect?state=${state}?value=${encodeURIComponent(wallet2.uri)}`);
  await until(() => visible(page2, "e2e wallet"), "頼んだ返事なのに、つながらない", 20_000);
  if (await visible(page2, "ウォレットから接続が届きました")) throw new Error("頼んだ返事なのに、つなぐ前に聞いた");
  if (await page2.evaluate(() => localStorage.getItem("noroshi.nwc.pairing"))) throw new Error("使った合言葉が残っている（2 回使える）");
  wallet.close();
  wallet2.close();
  return page2;
});

test("Amethyst・お金：投稿の「Zap を分ける」で人と割合を決めると、zap タグ（NIP-57 付録 G）が付く", async () => {
  const me = user("e2e-split-me");
  const friend = user("e2e-split-friend");
  await profile(me);
  await profile(friend);
  await contacts(me, [friend]);
  const page = await open(me);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("みんなで分ける投稿");
  await composeTool(page, "Zap を分ける");
  await until(() => visible(page, "Zap を分ける人を選ぶ"), "分ける人を選ぶ画面が出ない");
  await page.getByRole("checkbox", { name: friend.name }).click();
  await page.getByText("1 人と分ける").click();
  await until(() => visible(page, "この投稿への Zap を分けます"), "分ける人と割合が出ない");
  await until(() => visible(page, "50%"), "はじめは同じ割合（50%）で分けない");
  await page.getByRole("button", { name: `${friend.name} の割合を増やす` }).click();
  await until(() => visible(page, "67%"), "割合を増やせない");
  await moneyShot(page, "compose-split");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "みんなで分ける投稿"), "投稿がリレーに届かない", 20_000);
  const sent = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === "みんなで分ける投稿");
  const zaps = sent.tags.filter((t) => t[0] === "zap");
  const of = (pk) => zaps.find((t) => t[1] === pk);
  if (zaps.length !== 2 || of(me.pk)?.[3] !== "1" || of(friend.pk)?.[3] !== "2" || zaps.some((t) => t.length !== 4))
    throw new Error(`zap タグがおかしい：${JSON.stringify(zaps)}`);
  return page;
});

test("Amethyst・お金：Zap を分けた投稿（[\"zap\", 公開鍵, リレー, 重み]）にウォレットなしで Zap すると、重みどおり人ごとに請求書が出る", async () => {
  const me = user("e2e-splitzap-me");
  const a = user("e2e-splitzap-a");
  const b = user("e2e-splitzap-b");
  const provider = user("e2e-splitzap-ln");
  await profile(me);
  await lnProfile(a, "a@ln.example.com");
  await lnProfile(b, "b@ln.example.com");
  const post = await publish(a, { kind: 1, created_at: now() - 60, content: "分けて受け取る投稿", tags: [["zap", a.pk, RELAY, "1"], ["zap", b.pk, RELAY, "3"]] });
  const page = await open(me);
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  await goInApp(page, `/zap?event=${post.id}`);
  await until(() => visible(page, /ウォレットをつないでいません/), "Zap の画面が出ない", 15_000);
  await page.getByLabel("金額（sats）").fill("100");
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, /2 人に分けて払います/), "分けた人ごとの請求書が出ない", 25_000);
  await moneyShot(page, "invoice-split");
  const forPk = (pk) => ln.invoices.find((i) => i.request.tags.find((t) => t[0] === "p")?.[1] === pk);
  if (forPk(a.pk)?.msat !== 25_000 || forPk(b.pk)?.msat !== 75_000) throw new Error(`重みどおりに分けていない：${ln.invoices.map((i) => i.msat).join(",")}`);
  await ln.receipt(forPk(a.pk));
  await ln.receipt(forPk(b.pk));
  await until(() => visible(page, /100 sats を送りました/), "2 人とも払われても「送りました」にならない", 20_000);
  return page;
});

test("Zap：受け取る人の Lightning アドレスは、署名を確かめたいちばん新しいプロフィールから読む（押したあとの問い合わせに偽のプロフィールを返すリレーがあっても、偽のアドレスに請求書を頼まない）", async () => {
  const me = user("e2e-zapaddr-me");
  const friend = user("e2e-zapaddr-friend");
  const provider = user("e2e-zapaddr-ln");
  await profile(me);
  await lnProfile(friend, "friend@ln.example.com");
  const post = await note(friend, "本物の Lightning アドレスに Zap してね", 60);
  // 偽物：Lightning アドレスだけ差し替えた、より新しいプロフィール（悪いリレーだけが返す）
  const fake = forge(friend, { kind: 0, created_at: now() - 30, content: JSON.stringify({ name: friend.name, lud16: "friend@evil.example.com" }) });
  const page = await open(me);
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  const evil = await lnurlMock(page, { domain: "evil.example.com", provider: user("e2e-zapaddr-thief") });
  const evilAsked = [];
  page.on("request", (r) => {
    if (r.url().includes("evil.example.com")) evilAsked.push(r.url());
  });
  // 悪いリレーのまね：armed のあいだ、この人の kind 0 の問い合わせのうち skip 回目より後のものに、偽物を本物より先に返す
  const bad = { armed: false, skip: 0, asked: 0 };
  await page.routeWebSocket(new RegExp(`^ws://localhost:${RELAY_PORT}/?$`), (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      try {
        const msg = JSON.parse(String(m));
        if (bad.armed && msg[0] === "REQ" && msg.slice(2).some((f) => f?.kinds?.includes(0) && f?.authors?.includes(friend.pk))) {
          bad.asked += 1;
          if (bad.asked > bad.skip) ws.send(JSON.stringify(["EVENT", msg[1], fake]));
        }
      } catch {
        // 読めないものはそのまま渡す
      }
      server.send(m);
    });
  });
  // 読み込み直して、リレーへの接続を悪いリレーのまねに通す
  await page.goto(`${BASE}/zap?event=${post.id}`);
  await until(() => visible(page, /ウォレットをつないでいません/), "Zap の画面が出ない", 20_000);
  await page.getByLabel("金額（sats）").fill("21");
  // 1 回目：押したあとの 2 つ目からの問い合わせにだけ偽物を返す（確かめたプロフィールとは別に、宛先を読み直していないか）
  Object.assign(bad, { armed: true, skip: 1, asked: 0 });
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, "21 sats の請求書"), "請求書が出ない", 25_000);
  await sleep(500);
  if (evil.invoices.length > 0 || evilAsked.length > 0) throw new Error(`偽のプロフィールの Lightning アドレスに請求書を頼んだ：${evilAsked[0] ?? ""}`);
  if (ln.invoices.length !== 1 || ln.invoices[0].msat !== 21_000) throw new Error(`本物の Lightning アドレスに頼んでいない：${ln.invoices.length}`);
  // 2 回目：押したあとの問い合わせ全部に偽物を返す（偽物の署名を確かめて捨て、本物のアドレスに頼む）
  Object.assign(bad, { armed: false, skip: 0, asked: 0 });
  await goInApp(page, "/");
  await until(() => visible(page, "フォロー"), "ホームに戻れない", 10_000);
  await goInApp(page, `/zap?event=${post.id}`);
  await until(() => visible(page, /ウォレットをつないでいません/), "Zap の画面をもう一度開けない", 15_000);
  await page.getByLabel("金額（sats）").fill("42");
  bad.armed = true;
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, "42 sats の請求書"), "偽のプロフィールが届くと、本物にも請求書を頼まない", 25_000);
  await sleep(500);
  if (bad.asked === 0) throw new Error("押したあとに、プロフィールを問い合わせていない（偽物を返せていない）");
  if (evil.invoices.length > 0 || evilAsked.length > 0) throw new Error("偽のプロフィールの Lightning アドレスに請求書を頼んだ（2 回目）");
  if (ln.invoices.length !== 2 || ln.invoices[1].msat !== 42_000) throw new Error(`本物の Lightning アドレスに 2 回目を頼んでいない：${ln.invoices.length}`);
  return page;
});

test("Zap を分ける投稿は、払う前に Zap の画面で受け取る人と割合を出す（⚡ の長押しの金額からも、すぐには払わずにこの画面を開く）", async () => {
  const me = user("e2e-splitshow-me");
  const a = user("e2e-splitshow-a");
  const b = user("e2e-splitshow-b");
  const provider = user("e2e-splitshow-ln");
  await profile(me);
  await lnProfile(a, "a@ln.example.com");
  await lnProfile(b, "b@ln.example.com");
  await contacts(me, [a]);
  await publish(a, { kind: 1, created_at: now() - 60, content: "分けて受け取る投稿（受け取る人を見せる）", tags: [["zap", a.pk, RELAY, "1"], ["zap", b.pk, RELAY, "3"]] });
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me);
  await lnurlMock(page, { domain: "ln.example.com", provider });
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  // タイムラインの ⚡ を長押しして金額を選ぶ：分ける投稿なので、払わずに Zap の画面を開く
  await goInApp(page, "/");
  await until(() => visible(page, "分けて受け取る投稿（受け取る人を見せる）"), "投稿がタイムラインに出ない", 15_000);
  await page.getByLabel(/長押しで金額を選んですぐ送る/).filter({ visible: true }).first().click({ delay: 800 });
  await until(() => visible(page, "すぐ Zap"), "⚡ の長押しで金額の並びが出ない", 10_000);
  await page.getByText(/^\d[\d,]* sats$/).filter({ visible: true }).first().click();
  await until(() => visible(page, "この投稿への Zap は 2 人で分けます"), "分ける投稿なのに、受け取る人を見せずに送った", 15_000);
  await until(() => visible(page, b.name), "受け取る人の名前が出ない");
  if (!(await visible(page, "75%")) || !(await visible(page, "25%"))) throw new Error("受け取る人ごとの割合が出ない");
  await sleep(1500);
  if (wallet.asks.some((x) => x.method === "pay_invoice")) throw new Error("⚡ の長押しの金額で、分ける投稿にすぐ払った");
  await moneyShot(page, "zap-split-recipients");
  wallet.close();
  return page;
});

test("Amethyst・お金：プロフィールの「Zap」タブに、もらった Zap（金額・送った人・ひとこと）。名前を出さない Zap はそう出し、ほかの人が書いた受領は出さない", async () => {
  const me = user("e2e-rzap-me");
  const friend = user("e2e-rzap-friend");
  const sender = user("e2e-rzap-sender");
  const provider = user("e2e-rzap-ln");
  await profile(sender);
  await lnProfile(friend, "friend@ln.example.com");
  const request = (from, sats, content, extra = []) =>
    finalizeEvent({ kind: 9734, created_at: now() - 120, content, tags: [["p", friend.pk], ["amount", String(sats * 1000)], ["relays", RELAY], ...extra] }, from.sk);
  const receipt = (from, req, sats, ago) =>
    publish(from, { kind: 9735, created_at: now() - ago, tags: [["p", friend.pk], ["bolt11", fakeBolt11(sats)], ["description", JSON.stringify(req)]] });
  await receipt(provider, request(sender, 21, "おめでとう！"), 21, 300);
  await receipt(provider, request(user("e2e-rzap-throwaway"), 210, "ないしょの応援", [["anon"]]), 210, 200);
  // ほかの人が書いた受領（中のリクエストは本物の署名）：100 万 sats もらったように見せる
  await receipt(user("e2e-rzap-impostor"), request(sender, 1_000_000, "水増し"), 1_000_000, 100);
  const page = await open(me);
  await lnurlMock(page, { domain: "ln.example.com", provider });
  await goInApp(page, `/user/${friend.pk}`);
  await page.getByRole("tab", { name: "Zap", exact: true }).click();
  await until(() => visible(page, "おめでとう！"), "もらった Zap のひとことが出ない", 15_000);
  await until(() => visible(page, sender.name), "送った人の名前が出ない");
  await until(() => visible(page, "名前を出さない Zap"), "名前を出さない Zap がそう出ない");
  await until(() => visible(page, "ないしょの応援"), "名前を出さない Zap のひとことが出ない");
  await until(() => visible(page, /もらった Zap 2 件 · 231 sats/), "件数と合計が出ない（ほかの人が書いた受領を数えた？）", 10_000);
  if (await visible(page, "水増し")) throw new Error("ほかの人が書いた受領を出した");
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, 900);
  await moneyShot(page, "received-zaps");
  return page;
});

test("Amethyst・お金：ウォレットが記録（list_transactions）に答えるなら、設定に最近の出入りを出す", async () => {
  const me = user("e2e-walletlog-me");
  const wallet = fakeWallet();
  await wallet.start();
  // ふだんの答え（記録のない get_info）は遅らせ、下の答え（記録つき）を先に届ける
  wallet.delayMs = 1200;
  wallet.onAsk = (method, _params, req) => {
    if (method === "get_info")
      wallet.reply(req, { result_type: "get_info", result: { alias: "e2e 記録つき", methods: ["pay_invoice", "get_balance", "get_info", "list_transactions"] } });
    if (method === "list_transactions")
      wallet.reply(req, {
        result_type: "list_transactions",
        result: {
          transactions: [
            { type: "incoming", amount: 2_100_000, created_at: now() - 60, settled_at: now() - 60, description: "Zap のお礼", payment_hash: "aa".repeat(32) },
            { type: "outgoing", amount: 21_000, fees_paid: 1000, created_at: now() - 3600, settled_at: now() - 3600, payment_hash: "bb".repeat(32) },
            { type: "incoming", amount: 5_000, state: "expired", created_at: now() - 7200, description: "払われなかった請求書" },
          ],
        },
      });
  };
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e 記録つき"), "ウォレットにつながらない", 20_000);
  await until(() => visible(page, "最近の出入り"), "記録に答えるウォレットなのに、最近の出入りが出ない", 15_000);
  await until(() => visible(page, "受け取り +2,100 sats"), "受け取りの行が出ない", 15_000);
  await until(() => visible(page, "支払い −21 sats"), "支払いの行が出ない");
  await until(() => visible(page, /手数料 1 sats/), "手数料が出ない");
  await until(() => visible(page, /Zap のお礼/), "説明が出ない");
  if (await visible(page, /払われなかった請求書/)) throw new Error("期限の切れた請求書を出した");
  await moneyShot(page, "wallet-history");
  wallet.close();
  return page;
});

// ─── Amethyst・重さ（見えている行だけ聞く・まとめて取り寄せる・さかのぼりの抜け・裏で止める・プロフィールの聞き直し・先読み） ───

/** ページが送った・受け取った WebSocket のメッセージ（読み込み直す前に呼ぶ。読めないものは捨てる） */
function wsLog(page) {
  const out = { sent: [], received: [] };
  const parse = (f) => {
    try {
      return JSON.parse(typeof f.payload === "string" ? f.payload : f.payload.toString());
    } catch {
      return null;
    }
  };
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => {
      const m = parse(f);
      if (m) out.sent.push(m);
    });
    ws.on("framereceived", (f) => {
      const m = parse(f);
      if (m) out.received.push(m);
    });
  });
  return out;
}
/** 送った REQ の条件（1 つの REQ に条件がいくつもあれば、それぞれ） */
const sentFilters = (f) => f.sent.filter((m) => m[0] === "REQ").map((m) => ({ id: m[1], filters: m.slice(2) }));

test("Amethyst・重さ：反応の数は、見えている行と少し下の行の分だけを聞き、下へ読むとその分を聞く（メモリを減らしても一覧は壊れない）", async () => {
  const me = user("e2e-perf-stats-me");
  const author = user("e2e-perf-stats-author");
  await profile(author);
  await contacts(me, [author]);
  const notes = [];
  for (let i = 0; i < 40; i++) notes.push(await note(author, `見える数の確認 ${i} 番`, 60 + i * 60));
  const page = await open(me);
  // 開き直して、はじめから REQ を見る（ログインは残っている）
  const frames = wsLog(page);
  await page.goto(BASE);
  await until(() => visible(page, "見える数の確認 0 番"), "ホームに投稿が出ない", 15_000);
  await sleep(2500);
  const asked = () => new Set(sentFilters(frames).flatMap((r) => r.filters.filter((f) => f["#e"] && f.kinds?.includes(7)).flatMap((f) => f["#e"])));
  if (!asked().has(notes[0].id)) throw new Error("見えている投稿の反応の数を聞いていない");
  const far = notes.slice(20).filter((n) => asked().has(n.id)).length;
  // 直す前は、読み込んだ 40 件を全部聞いていた
  if (far > 0) throw new Error(`見えていない下の投稿 ${far} 件の反応の数まで聞いた`);
  // 下へ読み進めると、その分を聞く
  for (let i = 0; i < 40 && !(await visible(page, "見える数の確認 30 番")); i++) {
    await page.mouse.move(195, 600);
    await page.mouse.wheel(0, 700);
    await sleep(250);
  }
  await until(() => asked().has(notes[30].id), "下へ読んだ投稿の反応の数を聞かない", 8000);
  // メモリが足りないときに覚えているもの（解析した本文・画像の大きさ・取り寄せた投稿）を減らしても、一覧はそのまま読める
  await page.evaluate(() => window.__noroshiTrimMemory?.("hard"));
  await page.mouse.wheel(0, -20_000);
  await until(() => visible(page, "見える数の確認 0 番"), "メモリを減らしたあと、先頭に戻っても投稿が出ない", 8000);
  return page;
});

test("Amethyst・重さ：引用された投稿は、1 件ずつではなく、まとめて 1 つの問い合わせで取り寄せる", async () => {
  const me = user("e2e-perf-quote-me");
  const author = user("e2e-perf-quote-author");
  const stranger = user("e2e-perf-quote-stranger");
  await Promise.all([profile(author), profile(stranger)]);
  await contacts(me, [author]);
  // 引用されるのは、フォローしていない人の投稿（ホームには入っていないので、取り寄せる）
  const targets = [];
  for (let i = 0; i < 6; i++) targets.push(await note(stranger, `引用されたのろし ${i} 番`, 7200 + i));
  for (let i = 0; i < 6; i++) await note(author, `引用します ${i} nostr:${nip19.noteEncode(targets[i].id)}`, 60 + i * 30);
  const page = await open(me);
  const frames = wsLog(page);
  await page.goto(BASE);
  await until(async () => {
    for (let i = 0; i < 3; i++) if (!(await visible(page, `引用されたのろし ${i} 番`))) return false;
    return true;
  }, "引用された投稿が出ない", 15_000);
  const wanted = new Set(targets.map((t) => t.id));
  const reqs = sentFilters(frames).filter((r) => r.filters.some((f) => f.ids?.some((id) => wanted.has(id))));
  if (process.env.E2E_TRACE) log(`      引用を取り寄せた REQ：${reqs.length}`);
  // 直す前は、引用 1 つにつき 1 つの REQ を送っていた
  if (reqs.length > 2) throw new Error(`引用された投稿を ${reqs.length} 回に分けて取り寄せた`);
  if (!reqs.some((r) => r.filters.some((f) => (f.ids ?? []).filter((id) => wanted.has(id)).length >= 3))) throw new Error("いくつもの引用を 1 つの条件にまとめていない");
  return page;
});

test("Amethyst・重さ：さかのぼって読むとき、新着の多いリレーと少ないリレーが混ざっていても、間の投稿を飛ばさない", async () => {
  // 2 つ目のテスト用リレー（新着の少ないリレー）。この確認のあいだだけ立てる
  const port2 = 7795 + PORT_OFFSET;
  const relay2 = `ws://localhost:${port2}`;
  const proc = await startRelay(port2);
  const ws2 = new WebSocket(relay2);
  await new Promise((r) => ws2.on("open", r));
  const send2 = (event) =>
    new Promise((resolve) => {
      const on = (d) => {
        const m = JSON.parse(String(d));
        if (m[0] === "OK" && m[1] === event.id) {
          ws2.off("message", on);
          resolve();
        }
      };
      ws2.on("message", on);
      ws2.send(JSON.stringify(["EVENT", event]));
    });
  try {
    const me = user("e2e-perf-gap-me");
    const owner = user("e2e-perf-gap-owner");
    await profile(owner);
    // 2 つ目のリレーを、はじめからつないでおく（自分の DM 用リレーにする）
    await dmRelays(me, [relay2]);
    await publish(owner, { kind: 34550, content: "", tags: [["d", "gap"], ["name", "すきまの丘"], ["description", "x"], ["p", owner.pk, "", "moderator"], ["relay", RELAY], ["relay", relay2]] });
    const coord = `34550:${owner.pk}:gap`;
    const post = (content, ago) =>
      finalizeEvent({ kind: 1111, created_at: now() - ago, content, tags: [["A", coord, ""], ["a", coord, ""], ["K", "34550"], ["k", "34550"], ["P", owner.pk], ["p", owner.pk]] }, owner.sk);
    // 新着の多いリレー：1 分おきに 70 件（1 回に返す 50 件では 50 分前までしか届かない）。少ないリレー：3 日前の 5 件
    for (let i = 0; i < 70; i++) await sendRaw(post(`にぎやかなリレー ${i} 番`, 60 + i * 60));
    for (let i = 0; i < 5; i++) await send2(post(`しずかなリレー ${i} 番`, 3 * 86400 + i * 3600));
    const page = await open(me);
    await sleep(2500);
    await goInApp(page, `/community/${nip19.naddrEncode({ kind: 34550, pubkey: owner.pk, identifier: "gap" })}`);
    await until(() => visible(page, "にぎやかなリレー 0 番"), "コミュニティの投稿が出ない", 15_000);
    // 下まで読み進めながら、出てきた投稿を数える（一覧は画面のまわりの行しか描かない）
    const seen = new Set();
    const collect = async () => {
      const text = await page.evaluate(() => document.body.innerText);
      for (const m of text.matchAll(/(にぎやかなリレー|しずかなリレー) (\d+) 番/g)) seen.add(`${m[1]} ${m[2]}`);
    };
    // 終わりの印が出てからも、いちばん下まで読み進めて数える（カードの背が高いと、印が先に描かれ、下の行はまだ描かれていない）
    let tail = 0;
    for (let i = 0; i < 120 && tail < 5; i++) {
      await collect();
      if (await visible(page, "これより前の投稿はありません")) tail += 1;
      await page.mouse.move(195, 600);
      await page.mouse.wheel(0, 900);
      await sleep(350);
    }
    await collect();
    const missingBusy = Array.from({ length: 70 }, (_, i) => i).filter((i) => !seen.has(`にぎやかなリレー ${i}`));
    const missingQuiet = Array.from({ length: 5 }, (_, i) => i).filter((i) => !seen.has(`しずかなリレー ${i}`));
    // 直す前は、少ないリレーの 3 日前を下限にして、にぎやかなリレーの 50〜69 番を取りに行かなかった
    if (missingBusy.length > 0) throw new Error(`にぎやかなリレーの投稿が抜けた（${missingBusy.slice(0, 8).join("・")} 番など ${missingBusy.length} 件）`);
    if (missingQuiet.length > 0) throw new Error(`しずかなリレーの投稿が出ない（${missingQuiet.join("・")} 番）`);
    return page;
  } finally {
    ws2.close();
    proc.kill();
  }
});

test("Amethyst・重さ：裏に回って 30 秒たつとタイムラインの購読を止め、戻ると離れていたあいだの投稿が出る", async () => {
  const me = user("e2e-perf-bg-me");
  const friend = user("e2e-perf-bg-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "裏に回る前ののろし", 120);
  const page = await open(me, { clock: true });
  const frames = wsLog(page);
  await page.goto(BASE);
  await until(() => visible(page, "裏に回る前ののろし"), "ホームに投稿が出ない", 15_000);
  await sleep(1500);
  // ホームのタイムラインの購読（フォローの人の投稿、さかのぼる読み込みでないもの）
  const feedSubs = sentFilters(frames)
    .filter((r) => r.filters.some((f) => f.authors?.includes(friend.pk) && f.kinds?.includes(1) && f.kinds?.includes(6) && f.until === undefined))
    .map((r) => r.id);
  if (feedSubs.length === 0) throw new Error("ホームのタイムラインの購読が見つからない");
  const setVisible = (shown) =>
    page.evaluate((v) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (v ? "visible" : "hidden") });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => !v });
      document.dispatchEvent(new Event("visibilitychange"));
    }, shown);
  await setVisible(false);
  await page.clock.runFor(31_000);
  const closed = () => feedSubs.every((id) => frames.sent.some((m) => m[0] === "CLOSE" && m[1] === id));
  // 直す前は、隠れているあいだもずっと購読し続けていた
  await until(closed, "裏に回って 30 秒たっても、タイムラインの購読を閉じない", 6000);
  const hidden = await note(friend, "裏にいるあいだののろし");
  await sleep(1500);
  if (frames.received.some((m) => m[0] === "EVENT" && feedSubs.includes(m[1]) && m[2]?.id === hidden.id)) throw new Error("止めたはずのタイムラインの購読に新着が届いた");
  await setVisible(true);
  await until(() => visible(page, "裏にいるあいだののろし"), "戻っても、離れていたあいだの投稿が出ない", 15_000);
  return page;
});

test("Amethyst・重さ：はじめに読み込めなかったプロフィールも、間をあけて聞き直し、あとで名前になる", async () => {
  const me = user("e2e-perf-prof-me");
  const late = user("e2e-perf-prof-late");
  await contacts(me, [late]);
  await note(late, "名前はあとから付けます", 120);
  const page = await open(me);
  await until(() => visible(page, "名前はあとから付けます"), "ホームに投稿が出ない", 15_000);
  // はじめの問い合わせ（プロフィールなし）が終わってから、プロフィールを出す
  await sleep(3000);
  await publish(late, { kind: 0, content: JSON.stringify({ name: "あとから来た名前" }) });
  // 直す前は 1 回きりで、開き直すまで名前にならなかった
  await until(() => visible(page, "あとから来た名前"), "あとから出したプロフィールを聞き直さない（名前にならない）", 40_000);
  return page;
});

test("Amethyst・重さ：次に出てくる行の画像を、その行が出る前に読んでおく", async () => {
  const me = user("e2e-perf-img-me");
  const author = user("e2e-perf-img-author");
  await profile(author);
  await contacts(me, [author]);
  // 大きさのタグ（imeta）のない画像の投稿を 30 件（行ごとに別の URL）
  for (let i = 0; i < 30; i++) await note(author, `写真ののろし ${i} 番\n${BASE}/e2e/noroshi-art.png?row=${i}`, 60 + i * 60);
  const page = await open(me);
  const requested = new Set();
  page.on("request", (r) => {
    const m = r.url().match(/noroshi-art\.png\?row=(\d+)/);
    if (m) requested.add(Number(m[1]));
  });
  // 一度でも画面に置いた行（一覧は、はじめに多めに描いてから減らすことがある）
  await page.context().addInitScript(() => {
    window.__drawnRows = new Set();
    const scan = () => {
      for (const m of (document.body?.textContent ?? "").matchAll(/写真ののろし (\d+) 番/g)) window.__drawnRows.add(Number(m[1]));
    };
    new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.goto(BASE);
  await until(() => visible(page, "写真ののろし 0 番"), "ホームに投稿が出ない", 15_000);
  await sleep(2000);
  // 少し読み進める（開いた直後は、一覧が多めに描くので）
  for (let i = 0; i < 4; i++) {
    await page.mouse.move(195, 600);
    await page.mouse.wheel(0, 500);
    await sleep(500);
  }
  await sleep(2000);
  const lastDrawn = await page.evaluate(() => Math.max(...window.__drawnRows));
  // 描いていない行の画像も、先に読んでいる（直す前は、行が出てから読んでいた）
  // （いちばん古い行の画像は、Kemuri の列が先に読む。それは数えない）
  const ahead = [...requested].filter((i) => i > lastDrawn && i < 20);
  if (process.env.E2E_TRACE) log(`      描いた行：${lastDrawn} 番まで、読んだ画像：${[...requested].sort((a, b) => a - b).join("・")}`);
  if (ahead.length === 0) throw new Error(`まだ出ていない行の画像を先に読まない（描いた行は ${lastDrawn} 番まで、読んだ画像は ${[...requested].sort((a, b) => a - b).join("・")}）`);
  return page;
});

// ─── Amethyst・リレー通信（つなぎ直し・断り・送り残し・用途ごとのリレー） ───────────────

/** ほかのポートのテスト用リレー（あとから立てる・止める） */
const EXTRA_RELAY = (n) => `ws://localhost:${7790 + n + PORT_OFFSET}`;
const portOf = (url) => Number(url.split(":").at(-1));
/** テスト用リレーに 1 つ送る・読む・数を聞く（このテストの接続から。CONFIG を送った接続ではない） */
async function relayCall(url, msg, pick) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${url} が返事をしない`)), 5000);
      ws.on("message", (d) => {
        const v = pick(JSON.parse(String(d)));
        if (v !== undefined) {
          clearTimeout(timer);
          resolve(v);
        }
      });
      ws.send(JSON.stringify(msg));
    });
  } finally {
    ws.close();
  }
}
const statsAt = (url) => relayCall(url, ["STATS", { recent: true }], (m) => (m[0] === "STATS" ? m[1] : undefined));

/**
 * ふだんのリレー（RELAY）が t より後に受け取った REQ のうち、「購読の作り直し」に見えるものの数。
 * 自分の一覧（authors が自分だけ）・id での取り寄せ・プロフィール（kind 0）の取り寄せは、開いてから決まった間で読みにいく
 * ものなので数えない（つなぎ直しの確かめで、たまたま同じ時間に重なると数がぶれていた）
 */
async function resubscribedSince(t, me) {
  const oneOff = (f) =>
    (Array.isArray(f.ids) && f.ids.length > 0) ||
    (Array.isArray(f.authors) && f.authors.length === 1 && f.authors[0] === me && !Object.keys(f).some((k) => k.startsWith("#"))) ||
    (Array.isArray(f.kinds) && f.kinds.length === 1 && f.kinds[0] === 0);
  const recent = (await statsAt(RELAY)).recent ?? [];
  const hits = recent.filter((r) => r.at > t && !r.filters.every(oneOff));
  if (process.env.E2E_TRACE) for (const r of hits) log(`      作り直しに見えた REQ：${JSON.stringify(r.filters).slice(0, 200)}`);
  return hits.length;
}
const sendAt = (url, event) => relayCall(url, ["EVENT", event], (m) => (m[0] === "OK" && m[1] === event.id ? m[2] : undefined));
const queryAt = (url, filter) => {
  const got = [];
  return relayCall(url, ["REQ", "q", filter], (m) => {
    if (m[0] === "EVENT") got.push(m[2]);
    return m[0] === "EOSE" ? got : undefined;
  });
};
/** いちばん上のテスト用リレーのふるまいを変える（null で戻す）。送ったこのテストの接続には効かない */
async function configRelay(cfg) {
  await new Promise((resolve) => {
    const on = (d) => {
      if (JSON.parse(String(d))[0] === "CONFIG") {
        socket.off("message", on);
        resolve();
      }
    };
    socket.on("message", on);
    socket.send(JSON.stringify(["CONFIG", cfg]));
  });
}
test("投票：relay タグのリレーには、投票が画面に出ただけではつながず、投票したときに答えを送る", async () => {
  // 投票の relay タグは投票を作った人が決めたもの。前は投票が出ただけでつなぎ、開いた人の IP がそのリレーにわかっていた
  const url = EXTRA_RELAY(14);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-pollrelay-me");
    const friend = user("e2e-pollrelay-friend");
    await profile(friend);
    await contacts(me, [friend]);
    const poll = await publish(friend, {
      kind: 1068,
      content: "どの色が好き？",
      tags: [["option", "a", "あか"], ["option", "b", "あお"], ["polltype", "singlechoice"], ["endsAt", String(now() + 3600)], ["relay", url]],
    });
    const page = await open(me);
    await until(() => visible(page, "どの色が好き？"), "投票がホームに出ない", 15_000);
    await goInApp(page, `/thread/${poll.id}`);
    await until(() => visible(page, "あお"), "投票の選択肢が出ない", 15_000);
    await sleep(3000);
    if ((await statsAt(url)).browserConnections > 0) throw new Error("投票が出ただけで、投票の relay タグのリレーにつないだ");
    await page.getByLabel(/^あお/).first().click();
    await until(
      async () => (await queryAt(url, { kinds: [1018], authors: [me.pk] })).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === poll.id)),
      "投票したとき、投票の relay タグのリレーに答えを送らない",
      15_000,
    );
    await until(() => visible(page, "1 人が投票"), "投票したあと、数が出ない");
    return page;
  } finally {
    extra.kill();
  }
});

test("Amethyst・リレー通信：一時的につないだリレー（投票の relay タグ）がつなぎ直しても、そのリレーにだけ新しい分を聞き直し、新しい答えが届く", async () => {
  // NDK は socket が戻っても REQ を送り直さない。前は「使うと決めたリレー」のときだけ全部の購読を作り直し、
  // 一時的につないだリレー（フォローの人の書き込みリレー・投票の relay タグなど）は、戻っても黙って何も届かなくなっていた
  const url = EXTRA_RELAY(6);
  let extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-replay-me");
    const friend = user("e2e-replay-friend");
    const voter = user("e2e-replay-voter");
    await profile(friend);
    const poll = await publish(friend, {
      kind: 1068,
      content: "どの季節が好き？",
      tags: [["option", "a", "春"], ["option", "b", "秋"], ["polltype", "singlechoice"], ["endsAt", String(now() + 3600)], ["relay", url]],
    });
    const page = await open(me);
    await goInApp(page, `/thread/${poll.id}`);
    await until(() => visible(page, "秋"), "投票の選択肢が出ない", 15_000);
    // 投票の relay タグのリレーは、出ただけではつながず、投票したあとに読む（polls.ts）
    await page.getByLabel(/^春/).first().click();
    await until(() => visible(page, "1 人が投票"), "投票したあと、数が出ない", 15_000);
    await until(async () => (await statsAt(url)).reqs >= 1, "投票したあと、投票のリレーに答えを聞きにいかない", 10_000);
    await sleep(1500);
    const mainBefore = Date.now();
    extra.kill();
    await sleep(1500);
    extra = await startRelay(portOf(url));
    // 戻ったリレーにだけ、新しい分（since 付き）を聞き直す
    await until(
      async () => (await statsAt(url)).recent.some((r) => r.filters.some((f) => f.kinds?.includes(1018) && typeof f.since === "number")),
      "つなぎ直した一時的なリレーに、続く購読を送り直さない（since 付きで）",
      20_000,
    );
    await sendAt(url, finalizeEvent({ kind: 1018, created_at: now(), content: "", tags: [["e", poll.id], ["response", "b"]] }, voter.sk));
    await until(() => visible(page, "2 人が投票"), "つなぎ直したあとの新しい答えが届かない", 15_000);
    const extraMain = await resubscribedSince(mainBefore, me.pk);
    if (process.env.E2E_TRACE) log(`      ほかのリレーに増えた REQ：${extraMain}`);
    if (extraMain > 2) throw new Error(`1 つのリレーがつなぎ直しただけで、ほかのリレーに ${extraMain} 個の REQ を送った`);
    return page;
  } finally {
    extra.kill();
  }
});

test("Amethyst・リレー通信：DM 用リレーがつなぎ直しても、ほかのリレーの購読は作り直さず、そのリレーにだけ 2 日前からを聞き直す（時刻を散らした封筒も届く）", async () => {
  const url = EXTRA_RELAY(7);
  let extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-replay-dm-me");
    const friend = user("e2e-replay-dm-friend");
    await profile(friend);
    await dmRelays(me, [url]);
    const page = await open(me);
    await until(async () => (await statsAt(url)).recent.some((r) => r.filters.some((f) => f.kinds?.includes(1059))), "DM 用リレーに DM を聞きにいかない", 15_000);
    await sleep(3000);
    const before = Date.now();
    extra.kill();
    await sleep(1500);
    extra = await startRelay(portOf(url));
    await until(
      async () =>
        (await statsAt(url)).recent.some((r) => r.filters.some((f) => f.kinds?.includes(1059) && typeof f.since === "number" && f.since <= now() - 2 * 86400)),
      "つなぎ直した DM 用リレーに、2 日前からの封筒を聞き直さない",
      30_000,
    );
    // 36 時間前の時刻の封筒（NIP-59 は時刻を 2 日まで散らす）
    await sendAt(url, wrapAt(friend, me.pk, "つなぎ直したあとの、時刻を散らした DM", now(), now() - 36 * 3600));
    await sleep(4000);
    const extraMain = await resubscribedSince(before, me.pk);
    if (process.env.E2E_TRACE) log(`      ほかのリレーに増えた REQ：${extraMain}`);
    // 直す前は、通知・DM・ホームの購読を全部作り直して 3 つ以上増えていた
    if (extraMain > 1) throw new Error(`DM 用リレーがつなぎ直しただけで、ふだんのリレーに ${extraMain} 個の購読を作り直した`);
    await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
    await until(() => visible(page, "e2e-replay-dm-friend"), "つなぎ直したあとに届いた、時刻を散らした DM が出ない", 15_000);
    return page;
  } finally {
    extra.kill();
  }
});

test("Amethyst・リレー通信：裏から戻ったとき、通知・DM は新しい分だけ聞き直す（300 件・500 通を読み直さない）", async () => {
  const me = user("e2e-resume-me");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await sleep(2500);
  const setVis = (v) =>
    page.evaluate((state) => {
      window.__vis = state;
      if (!window.__visPatched) {
        window.__visPatched = true;
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.__vis });
        Object.defineProperty(document, "hidden", { configurable: true, get: () => window.__vis === "hidden" });
      }
      document.dispatchEvent(new Event("visibilitychange"));
    }, v);
  await setVis("hidden");
  await sleep(21_000);
  const startedAt = Date.now();
  await setVis("visible");
  await sleep(4000);
  const reqs = (await statsAt(RELAY)).recent.filter((r) => r.at >= startedAt);
  const mineReqs = reqs.filter((r) => r.filters.some((f) => f["#p"]?.includes(me.pk) && (f.kinds?.includes(7) || f.kinds?.includes(1059))));
  if (process.env.E2E_TRACE) log(`      戻ったときの REQ：${JSON.stringify(reqs.map((r) => r.filters))}`);
  const full = mineReqs.filter((r) => r.filters.some((f) => f["#p"]?.includes(me.pk) && f.since === undefined));
  if (full.length > 0) throw new Error(`戻ったときに、通知・DM を since なしで読み直した（${full.length} 個）`);
  if (!mineReqs.some((r) => r.filters.some((f) => f.kinds?.includes(7)))) throw new Error("戻ったときに、通知の新しい分を聞き直さない");
  return page;
});

test("Amethyst・リレー通信：auth-required で断られた購読は、認証が済んだらそのリレーにだけ送り直す（NIP-29 の部屋）", async () => {
  const me = user("e2e-closed-auth-me");
  const host = user("e2e-closed-auth-host");
  const friend = user("e2e-closed-auth-friend");
  await profile(friend);
  await publish(host, { kind: 39000, content: "", tags: [["d", "authroom"], ["name", "認証の部屋"], ["about", "認証が要る部屋"], ["public"], ["open"]] });
  await publish(host, { kind: 39002, content: "", tags: [["d", "authroom"], ["p", friend.pk]] });
  await publish(friend, { kind: 9, content: "認証したら読める発言", tags: [["h", "authroom"]] });
  await configRelay({ authKinds: [9] });
  try {
    const page = await open(me);
    await goInApp(page, "/groups");
    await until(() => visible(page, "認証の部屋"), "部屋の一覧に部屋が出ない", 15_000);
    await page.getByLabel("部屋 認証の部屋").click();
    await until(() => visible(page, "認証したら読める発言"), "auth-required で断られたあと、認証しても部屋の発言が出ない", 20_000);
    // 認証のあとに来た新しい発言は、続く購読でしか届かない（ほかの読み込みに混ざって届いたのではないことを確かめる）
    await sleep(2000);
    await publish(friend, { kind: 9, content: "認証のあとの新しい発言", tags: [["h", "authroom"]] });
    await until(() => visible(page, "認証のあとの新しい発言"), "auth-required で断られた続く購読が、認証のあとも戻らない（新しい発言が届かない）", 15_000);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("Amethyst・リレー通信：rate-limited で断られた通知の購読は、間をあけて送り直し、あとのいいねが届く", async () => {
  const me = user("e2e-closed-rate-me");
  const friend = user("e2e-closed-rate-friend");
  await profile(friend);
  // いいねの先は、どこにも出ていない投稿（ほかの読み込み（反応の数など）に混ざって届かないように）
  const mine = { id: bytesToHex(sha256(new TextEncoder().encode(`not-shown-${Date.now()}`))) };
  const refusedBefore = (await statsAt(RELAY)).refused;
  // 通知の購読（自分宛ての反応を 100 件。alerts.ts の INITIAL_LIMIT）だけを断る
  await configRelay({ closeNext: [{ match: { "#p": [me.pk], kinds: [7], limit: 100 }, reason: "rate-limited: slow down", count: 1 }] });
  try {
    const page = await open(me);
    await until(async () => (await statsAt(RELAY)).refused > refusedBefore, "通知の購読が断られない（テストの準備）", 10_000);
    await sleep(6000);
    await publish(friend, { kind: 7, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
    await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
    await until(() => visible(page, "e2e-closed-rate-friend"), "rate-limited で断られたあと、通知の購読が戻らない（いいねが届かない）", 15_000);
    if (process.env.E2E_TRACE)
      log(`      自分宛ての REQ：${JSON.stringify((await statsAt(RELAY)).recent.filter((r) => r.filters.some((f) => f["#p"]?.includes(me.pk) || f.kinds?.includes(7))).map((r) => [r.subId, r.at % 100000, r.filters]))}`);
    // 重さの記録に、リレーごとの断りのわけが出る
    await until(
      async () => /リレーの断り: [^\n]*rate-limited=1/.test(await page.evaluate(() => globalThis.__noroshiDiagnostics?.() ?? "")),
      "重さの記録に、リレーの断りのわけ（rate-limited）が出ない",
      15_000,
    );
    return page;
  } finally {
    await configRelay(null);
  }
});

test("Amethyst・リレー通信：送るときにつながらなかったリレーにも、つながったら送る（送り残し）", async () => {
  const url = EXTRA_RELAY(8);
  let extra = null;
  try {
    const me = user("e2e-owed-me");
    const peer = user("e2e-owed-peer");
    await profile(peer);
    await dmRelays(peer, [RELAY, url]);
    const page = await open(me);
    await goInApp(page, `/dm/${peer.pk}`);
    await page.getByLabel("メッセージ", { exact: true }).fill("送り残しの DM");
    await page.getByLabel("送信", { exact: true }).click();
    await until(
      async () => (await query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "送り残しの DM"),
      "1 つ目のリレーに届かない",
      20_000,
    );
    // 2 つ目のリレーの返事を待ちきってから（20 秒）、リレーを立てる
    await sleep(22_000);
    extra = await startRelay(portOf(url));
    await until(
      async () => (await queryAt(url, { kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "送り残しの DM"),
      "あとからつながったリレーに、送り残した DM を送らない",
      45_000,
    );
    return page;
  } finally {
    extra?.kill();
  }
});

// ─── リレー通信の効率（同じ理由でつないだリレーを数える・投稿の送り先・DM の購読・フィードのリレー） ───

/** 裏に回した・戻したことにする（react-native-web の AppState は visibilitychange を見る） */
const setPageVisibility = (page, v) =>
  page.evaluate((state) => {
    window.__vis = state;
    if (!window.__visPatched) {
      window.__visPatched = true;
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.__vis });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => window.__vis === "hidden" });
    }
    document.dispatchEvent(new Event("visibilitychange"));
  }, v);

test("リレー通信：部屋（NIP-29）の話題を開いて戻っても、部屋のリレーを切らず、部屋の新しい発言が届く", async () => {
  // 同じ理由（nip29）でリレーをつないだ画面が重なっていても、先に閉じた画面（話題）が、まだ開いている部屋の画面のリレーを切っていた
  const url = EXTRA_RELAY(9);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-nest-room-me");
    const host = user("e2e-nest-room-host");
    const friend = user("e2e-nest-room-friend");
    await profile(friend);
    const at = (u, t) => sendAt(url, finalizeEvent({ created_at: now(), content: "", tags: [], ...t }, u.sk));
    await at(host, { kind: 39000, tags: [["d", "nestroom"], ["name", "重ねる部屋"], ["public"], ["open"]] });
    await at(host, { kind: 39002, tags: [["d", "nestroom"], ["p", friend.pk], ["p", me.pk]] });
    await at(friend, { kind: 9, created_at: now() - 120, content: "はじめの発言", tags: [["h", "nestroom"]] });
    await at(friend, { kind: 11, created_at: now() - 60, content: "重ねる話題の本文", tags: [["h", "nestroom"], ["title", "重ねる話題"]] });
    const page = await open(me);
    await goInApp(page, `/group/nestroom?relay=${encodeURIComponent(url)}`);
    await until(() => visible(page, "はじめの発言"), "部屋の発言が出ない", 15_000);
    await page.getByLabel("この部屋の話題（スレッド）を見る").filter({ visible: true }).first().click();
    await until(() => visible(page, "重ねる話題"), "部屋の話題が出ない", 15_000);
    await page.getByLabel(/^話題：重ねる話題/).filter({ visible: true }).first().click();
    await until(() => visible(page, "重ねる話題の本文"), "話題を開いても本文が出ない", 15_000);
    const before = (await statsAt(url)).browserConnections;
    // 話題 → 話題の一覧 → 部屋へ戻る
    await page.getByLabel("戻る").filter({ visible: true }).first().click();
    await sleep(1000);
    await page.getByLabel("戻る").filter({ visible: true }).first().click();
    await sleep(1500);
    await at(friend, { kind: 9, content: "戻ったあとの発言", tags: [["h", "nestroom"]] });
    await until(() => visible(page, "戻ったあとの発言"), "話題を開いて戻ったら、部屋の新しい発言が届かない（まだ開いている部屋のリレーを切った）", 15_000);
    const after = (await statsAt(url)).browserConnections;
    if (after !== before) throw new Error(`話題を開いて戻ったら、部屋のリレーにつなぎ直した（${after - before} 回）`);
    return page;
  } finally {
    extra.kill();
  }
});

test("リレー通信：いいねは、自分の DM 用リレーのように読むためにつないでいるだけのリレーには送らない", async () => {
  // NDK の送り先は、つながっている「使うと決めたリレー」全部（DM 用リレー・部屋・検索・フィードのリレー）を足していた
  const url = EXTRA_RELAY(10);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-like-targets-me");
    const author = user("e2e-like-targets-author");
    await profile(author);
    const target = await note(author, "送り先を確かめる投稿", 60);
    await dmRelays(me, [url]);
    const page = await open(me);
    await until(async () => (await statsAt(url)).recent.some((r) => r.filters.some((f) => f.kinds?.includes(1059))), "DM 用リレーにつながらない（テストの準備）", 15_000);
    await goInApp(page, `/thread/${target.id}`);
    await until(() => visible(page, "送り先を確かめる投稿"), "投稿が出ない", 15_000);
    await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
    await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0, "いいねがふだんのリレーに届かない", 15_000);
    await sleep(2000);
    if ((await queryAt(url, { kinds: [7], authors: [me.pk] })).length > 0) throw new Error("いいねを、読むためにつないでいるだけの DM 用リレーにも送った");
    return page;
  } finally {
    extra.kill();
  }
});

test("リレー通信：コミュニティ（NIP-72）への投稿は、定義に書かれたリレー全部に送る（a タグの 1 つ目だけにしない）", async () => {
  const url = EXTRA_RELAY(13);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-comm-relays-me");
    const owner = user("e2e-comm-relays-owner");
    await profile(owner);
    await publish(owner, { kind: 34550, content: "", tags: [["d", "hill"], ["name", "リレーの丘"], ["description", "x"], ["p", owner.pk, "", "moderator"], ["relay", RELAY], ["relay", url]] });
    const page = await open(me);
    await goInApp(page, `/community/${nip19.naddrEncode({ kind: 34550, pubkey: owner.pk, identifier: "hill" })}`);
    await until(() => visible(page, "リレーの丘"), "コミュニティが開けない", 15_000);
    await page.getByText("ここに投稿", { exact: true }).click();
    await page.locator("textarea").first().fill("丘のリレー全部へ");
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
    await until(async () => (await query({ kinds: [1111], authors: [me.pk] })).some((e) => e.content === "丘のリレー全部へ"), "コミュニティへの投稿が上がらない", 15_000);
    await until(
      async () => (await queryAt(url, { kinds: [1111], authors: [me.pk] })).some((e) => e.content === "丘のリレー全部へ"),
      "コミュニティの 2 つ目のリレーに投稿が届かない",
      15_000,
    );
    return page;
  } finally {
    extra.kill();
  }
});

test("リレー通信：自分の DM 用リレーには、封筒（kind 1059）を読む REQ を 1 つだけ送る（ふだんの購読と二重にしない）", async () => {
  const url = EXTRA_RELAY(11);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-inbox-once-me");
    await dmRelays(me, [url]);
    const page = await open(me);
    const wraps = async () =>
      (await statsAt(url)).recent.filter((r) => r.filters.some((f) => f.kinds?.includes(1059) && f["#p"]?.includes(me.pk) && f.since === undefined));
    await until(async () => (await wraps()).length > 0, "DM 用リレーに封筒を聞きにいかない", 15_000);
    await sleep(5000);
    const got = await wraps();
    if (process.env.E2E_TRACE) log(`      DM 用リレーへの封筒の REQ：${JSON.stringify(got.map((r) => r.filters))}`);
    if (got.length !== 1) throw new Error(`自分の DM 用リレーに、封筒を読む REQ を ${got.length} 個送った`);
    // ふだんのリレーにも、封筒を聞いている（DM 用リレーを出していない人の DM・前の DM のため）
    const main = (await statsAt(RELAY)).recent.filter((r) => r.filters.some((f) => f.kinds?.includes(1059) && f["#p"]?.includes(me.pk)));
    if (main.length === 0) throw new Error("ふだんのリレーに封筒を聞きにいかない");
    return page;
  } finally {
    extra.kill();
  }
});

test("リレー通信：リレーを決めて読むフィードは、裏から戻って読み直しても、そのリレーを切ってつなぎ直さない", async () => {
  const url = EXTRA_RELAY(12);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-feed-hold-me");
    const friend = user("e2e-feed-hold-friend");
    await profile(friend);
    await sendAt(url, finalizeEvent({ kind: 1, created_at: now() - 60, content: "決めたリレーの投稿", tags: [] }, friend.sk));
    const page = await open(me, { prefs: { globalRelay: url, homeFeeds: ["relay"] } });
    await page.getByText("リレー", { exact: true }).filter({ visible: true }).first().click();
    await until(() => visible(page, "決めたリレーの投稿"), "リレーのフィードに投稿が出ない", 15_000);
    await sleep(1500);
    const before = await statsAt(url);
    // 20 秒より長く裏にいてから戻ると、フィードを読み直す
    await setPageVisibility(page, "hidden");
    await sleep(21_000);
    await setPageVisibility(page, "visible");
    await until(
      async () => (await statsAt(url)).recent.some((r) => r.at > Date.now() - 8000 && r.filters.some((f) => f.kinds?.includes(1) && typeof f.since === "number")),
      "戻ってもフィードを読み直さない（テストの準備）",
      10_000,
    );
    await sleep(1500);
    const after = await statsAt(url);
    if (after.browserConnections !== before.browserConnections)
      throw new Error(`読み直すたびに、フィードのリレーを切ってつなぎ直した（${after.browserConnections - before.browserConnections} 回）`);
    return page;
  } finally {
    extra.kill();
  }
});

test("Kemuri：フォローを足しても、写真つき投稿の 24 時間ぶんをフォロー全員から読み直さず、足した人のぶんだけ読む（上限つき）", async () => {
  const me = user("e2e-kemuri-follow-me");
  const a = user("e2e-kemuri-follow-a");
  const c = user("e2e-kemuri-follow-c");
  await profile(a);
  await profile(c);
  await contacts(me, [a]);
  await note(c, "あとからフォローする人の投稿", 300);
  // 画面の中のリンクで行き来する（ページの URL を書き換えると、アプリごと作り直しになる）
  await note(a, `この人をフォローしよう nostr:${nip19.npubEncode(c.pk)}`, 200);
  const page = await open(me);
  // けむりの写真つき投稿の読み込み（kind 1 だけ・ちょうど 24 時間前から。プロフィールののろしの記録などは、もっと前から読む）
  const isPhotoRead = (f) => f.kinds?.length === 1 && f.kinds[0] === 1 && typeof f.since === "number" && Math.abs(f.since - (now() - 24 * 3600)) < 600 && Array.isArray(f.authors);
  const photoReqs = async (after) => (await statsAt(RELAY)).recent.filter((r) => r.at >= after && r.filters.some(isPhotoRead));
  const started = Date.now() - 60_000;
  await until(async () => (await photoReqs(started)).some((r) => r.filters.some((f) => isPhotoRead(f) && f.authors.includes(a.pk))), "けむりの写真つき投稿を読みにいかない（テストの準備）", 15_000);
  const unlimited = (await photoReqs(started)).filter((r) => r.filters.some((f) => isPhotoRead(f) && f.limit === undefined));
  if (unlimited.length > 0) throw new Error("フォロー全員の 24 時間ぶんの投稿を、上限なしに読んだ");
  const t = Date.now();
  await page.getByText("@e2e-kemuri-follow-c").filter({ visible: true }).first().click({ timeout: 15_000 });
  await until(() => visible(page, "あとからフォローする人の投稿"), "プロフィールが開かない", 15_000);
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await sleep(1500);
  // ホームに戻ると、けむりの列がフォローの変わったのを受け取る
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await until(async () => (await photoReqs(t)).some((r) => r.filters.some((f) => isPhotoRead(f) && f.authors.includes(c.pk))), "足した人の写真つき投稿を読まない", 15_000);
  await sleep(1500);
  const again = (await photoReqs(t)).filter((r) => r.filters.some((f) => isPhotoRead(f) && f.authors.includes(a.pk)));
  if (again.length > 0) throw new Error("フォローを足しただけで、前からフォローしている人の 24 時間ぶんを読み直した");
  return page;
});

test("Amethyst・リレー通信：通知・キーワード通知・反応の数は、DM 用リレーに問い合わせない", async () => {
  const me = user("e2e-roles-me");
  const friend = user("e2e-roles-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "のろしの話をしよう", 300);
  await dmRelays(me, [AUTH_RELAY]);
  const shapesBefore = (await statsAt(AUTH_RELAY)).shapes;
  const page = await open(me, { prefs: { alertWords: ["のろし"] } });
  await until(() => visible(page, "のろしの話をしよう"), "ホームに投稿が出ない", 15_000);
  await sleep(6000);
  const shapes = (await statsAt(AUTH_RELAY)).shapes;
  const grew = Object.keys(shapes).filter((k) => (shapes[k] ?? 0) > (shapesBefore[k] ?? 0));
  if (process.env.E2E_TRACE) log(`      DM 用リレーに来た REQ の形：${grew.join(" / ")}`);
  const wrong = grew.filter((k) => k === "kinds[1]" || k.startsWith("#p+kinds[1,6,16,7,9735]") || k.startsWith("#e+kinds[1,6,16,7,9735]"));
  if (wrong.length > 0) throw new Error(`DM 用リレーに、通知・キーワード・反応の数の REQ を送った：${wrong.join(" / ")}`);
  return page;
});

test("Amethyst・リレー通信：つながないと決めたリレー（フィルタで断ったリレー）には、送るときも WebSocket を開かない", async () => {
  // 投票の relay タグに、つながないリレー（開発モードでは、このパソコンでないリレー）を書いておく。
  // NDK はフィルタで断ったリレーの部品も送り先に入れ、送るときにその場でつないでいた
  const me = user("e2e-filter-me");
  const friend = user("e2e-filter-friend");
  await profile(friend);
  const blocked = "wss://blocked.invalid";
  const poll = await publish(friend, {
    kind: 1068,
    content: "フィルタの確認",
    tags: [["option", "a", "はい"], ["option", "b", "いいえ"], ["polltype", "singlechoice"], ["endsAt", String(now() + 3600)], ["relay", blocked]],
  });
  const page = await open(me);
  // この画面から開いた WebSocket を数える（名前の引けないリレーは、ブラウザの WebSocket の知らせに出ないことがあるので、作るところで数える）
  await page.evaluate(() => {
    const Native = window.WebSocket;
    window.__opened = [];
    window.WebSocket = class extends Native {
      constructor(url, protocols) {
        window.__opened.push(String(url));
        super(url, protocols);
      }
    };
  });
  await goInApp(page, `/thread/${poll.id}`);
  await until(() => visible(page, "いいえ"), "投票の選択肢が出ない", 15_000);
  await page.getByLabel(/^いいえ/).first().click();
  await until(
    async () => (await query({ kinds: [1018], authors: [me.pk] })).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === poll.id)),
    "投票の答えがふだんのリレーに届かない",
    15_000,
  );
  await sleep(3000);
  const bad = (await page.evaluate(() => window.__opened)).filter((u) => u.includes("blocked.invalid"));
  if (bad.length > 0) throw new Error(`つながないと決めたリレーに WebSocket を開いた（${bad.length} 回）`);
  return page;
});

test("Amethyst・リレー通信：1 週間つながっていない DM 用リレーは、設定の画面で知らせる", async () => {
  const me = user("e2e-silent-me");
  await profile(me);
  await dmRelays(me, [DEAD_RELAY]);
  const page = await open(me);
  // 8 日前から試していて、一度もつながっていない（端末に覚えたつながり方。中身はリレーの名前と時刻だけ）
  await page.evaluate((url) => {
    const t = Date.now();
    localStorage.setItem("noroshi.relay.seen.v1", JSON.stringify({ [`${url}/`]: { first: t - 8 * 86400_000, tried: t } }));
  }, DEAD_RELAY);
  await page.goto(`${BASE}/settings?section=dmRelays`);
  await until(() => visible(page, /に 1 週間つながっていません/), "1 週間つながっていない DM 用リレーを知らせない", 15_000);
  if (process.env.E2E_SHOTS) {
    await page.getByText(/に 1 週間つながっていません/).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "dm-inbox-silent.png") });
  }
  return page;
});

test("Amethyst・リレー通信：リレーに断られた（restricted）1 回の問い合わせは、時間切れを待たずに終わる", async () => {
  const me = user("e2e-settle-me");
  const missing = bytesToHex(sha256(new TextEncoder().encode(`missing-${Date.now()}`)));
  await configRelay({ closeNext: [{ match: { ids: [missing] }, reason: "restricted: not allowed", count: 10 }] });
  try {
    const page = await open(me);
    const t0 = Date.now();
    await goInApp(page, `/thread/${missing}`);
    // 前は、リレーが断っても EOSE が来ないので、12 秒の時間切れまで「読み込み中」だった
    await until(() => visible(page, "投稿が見つかりません"), "断られた問い合わせが、時間切れまで終わらない", 6000);
    if (process.env.E2E_TRACE) log(`      見つからないと出るまで：${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("Amethyst・リレー通信：リレーが 1 回に返す数を切っても、反応の数を前へさかのぼって数え、自分のいいねもわかる", async () => {
  const me = user("e2e-cap-me");
  const author = user("e2e-cap-author");
  await profile(author);
  const target = await note(author, "人気の投稿", 3600);
  // 自分のいいねがいちばん古い（リレーが新しい順に 100 件で切ると、入らない）
  await publish(me, { kind: 7, created_at: now() - 3000, content: "+", tags: [["e", target.id], ["p", author.pk]] });
  for (let i = 0; i < 150; i++) {
    const fan = user(`fan-${i}`);
    await publish(fan, { kind: 7, created_at: now() - 2000 + i, content: "+", tags: [["e", target.id], ["p", author.pk]] });
  }
  await configRelay({ maxLimit: 100 });
  try {
    const page = await open(me);
    await goInApp(page, `/thread/${target.id}`);
    await until(() => visible(page, "人気の投稿"), "投稿が出ない", 15_000);
    await until(
      async () => (await page.getByLabel(/^リアクション 151件、.*でリアクション済み/).count()) > 0,
      "リレーが 100 件で切ると、反応の数が 151 にならない・自分のいいねが「リアクション済み」にならない",
      20_000,
    );
    return page;
  } finally {
    await configRelay(null);
  }
});

// ─── Amethyst・細かい動き（書く）（返信の通知先・nostr: の形・秘密鍵を止める・@ の候補の並び・Zap の金額・メニューからフォロー・設定の検索・文字の大きさ） ───

/** 投稿画面の本文の欄（返信・新しい投稿とも、いちばん上の textarea） */
const composeBox = (page) => page.getByLabel(/^(返信|投稿)の本文$/).filter({ visible: true }).first();
/** SHOT=フォルダ のとき、この画面を撮って残す（見た目を確かめるため） */
const uxShot = async (page, name) => {
  if (!process.env.SHOT) return;
  await sleep(600);
  await page.screenshot({ path: path.join(process.env.SHOT, `ux2-${name}.png`) });
};

test("Amethyst・細かい動き（書く）：返信の「通知が届く人」で 1 人外すと、その人の p タグを付けない（返信先の作者は外せない）", async () => {
  const me = user("e2e-ux2-aud-me");
  const author = user("e2e-ux2-aud-author");
  const b = user("e2e-ux2-aud-b");
  const c = user("e2e-ux2-aud-c");
  await Promise.all([profile(author), profile(b), profile(c)]);
  const target = await publish(author, { kind: 1, created_at: now() - 60, content: "みんなで話そう ux2", tags: [["p", b.pk], ["p", c.pk]] });
  const page = await open(me);
  await goInApp(page, `/compose?reply=${target.id}`);
  await until(() => visible(page, "みんなで話そう ux2"), "返信先が出ない", 15_000);
  const row = page.getByLabel(/^通知が届く人：3 人/).filter({ visible: true });
  await until(async () => (await row.count()) > 0, "返信の「通知が届く人」が出ない（3 人）");
  await row.first().click();
  const authorSwitch = page.getByRole("switch", { name: "e2e-ux2-aud-author に知らせる" });
  await until(async () => (await authorSwitch.count()) > 0, "通知が届く人のシートに、返信先の人が出ない");
  if (!(await authorSwitch.first().isDisabled())) throw new Error("返信先の作者を外せてしまう");
  await uxShot(page, "audience-sheet");
  const bSwitch = page.getByRole("switch", { name: "e2e-ux2-aud-b に知らせる" });
  await bSwitch.click();
  await until(async () => (await bSwitch.getAttribute("aria-checked")) === "false", "外した人のスイッチが切れない");
  await page.getByRole("button", { name: "閉じる", exact: true }).last().click();
  await until(async () => (await page.getByLabel(/^通知が届く人：2 人（1 人を外しています）/).count()) > 0, "外したことが投稿画面に出ない");
  await uxShot(page, "audience-row");
  await composeBox(page).fill("返信です（b さんには知らせない）");
  await page.getByText("返信する").last().click();
  let reply;
  await until(async () => {
    [reply] = await query({ kinds: [1], authors: [me.pk] });
    return !!reply;
  }, "返信がリレーに届かない", 15_000);
  const ps = reply.tags.filter((t) => t[0] === "p").map((t) => t[1]);
  if (!ps.includes(author.pk)) throw new Error("返信先の作者の p タグがない");
  if (!ps.includes(c.pk)) throw new Error("外していない人の p タグがない");
  if (ps.includes(b.pk)) throw new Error("外した人の p タグが付いている");
  if (!reply.tags.some((t) => t[0] === "e" && t[1] === target.id)) throw new Error("返信先の e タグがない");
  return page;
});

test("Amethyst・細かい動き（書く）：本文に貼った npub・nevent・naddr（nostr: なし）は nostr: の形になり、人には p タグ、投稿には q タグが付く（URL の中・壊れたものは触らない）", async () => {
  const me = user("e2e-ux2-ref-me");
  const friend = user("e2e-ux2-ref-friend");
  await profile(friend);
  const post = await note(friend, "引用される投稿 ux2", 60);
  const npub = nip19.npubEncode(friend.pk);
  const nevent = nip19.neventEncode({ id: post.id, author: friend.pk });
  const naddr = nip19.naddrEncode({ kind: 30023, pubkey: friend.pk, identifier: "ux2-kiji" });
  // チェックサムの合わない npub（最後の 1 文字を変える）
  const bad = `${npub.slice(0, -1)}${npub.endsWith("q") ? "p" : "q"}`;
  const page = await open(me);
  await goInApp(page, "/compose");
  await composeBox(page).fill(`こんにちは${npub} さん\n（${nevent}）\n記事 @${naddr}\nURL https://njump.me/${npub}\n壊れた ${bad}`);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(async () => {
    [ev] = await query({ kinds: [1], authors: [me.pk] });
    return !!ev;
  }, "投稿がリレーに届かない", 15_000);
  const c = ev.content;
  if (!c.includes(`こんにちはnostr:${npub} さん`)) throw new Error(`日本語のすぐあとの npub に nostr: が付かない：${c}`);
  if (!c.includes(`（nostr:${nevent}）`)) throw new Error(`かっこの中の nevent に nostr: が付かない：${c}`);
  if (!c.includes(`記事 nostr:${naddr}`)) throw new Error(`@naddr が nostr: の形にならない：${c}`);
  if (!c.includes(`https://njump.me/${npub}`) || c.includes("njump.me/nostr:")) throw new Error(`URL の中の npub を書き換えた：${c}`);
  if (!c.includes(`壊れた ${bad}`) || c.includes(`nostr:${bad}`)) throw new Error(`壊れた npub に nostr: を付けた：${c}`);
  if (!ev.tags.some((t) => t[0] === "p" && t[1] === friend.pk)) throw new Error("貼った npub の人に p タグが付かない（通知が届かない）");
  if (!ev.tags.some((t) => t[0] === "q" && t[1] === post.id)) throw new Error("貼った nevent に q タグが付かない");
  if (!ev.tags.some((t) => t[0] === "q" && t[1] === `30023:${friend.pk}:ux2-kiji`)) throw new Error("貼った naddr に q タグが付かない");
  return page;
});

test("Amethyst・細かい動き（書く）：秘密鍵（nsec）を投稿・DM に書いて送ろうとすると止めて、わけを出す（送らない・打った文は残る）", async () => {
  const me = user("e2e-ux2-nsec-me");
  const friend = user("e2e-ux2-nsec-friend");
  await profile(friend);
  const nsec = nip19.nsecEncode(generateSecretKey());
  const page = await open(me);
  await goInApp(page, "/compose");
  await composeBox(page).fill(`鍵のメモ ${nsec}`);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => page.dialogs.some((d) => d.includes("秘密鍵が入っています")), "nsec を書いて投稿しようとしても止めない");
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("秘密鍵の入った投稿がリレーに届いた");
  if (!(await composeBox(page).inputValue()).includes(nsec)) throw new Error("止めたあと、打った文が消えた");
  // DM でも止める
  const before = page.dialogs.length;
  await goInApp(page, `/dm/${friend.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill(`これ ${nsec.toUpperCase()}`);
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => page.dialogs.slice(before).some((d) => d.includes("秘密鍵が入っています")), "DM に nsec を書いて送ろうとしても止めない");
  await sleep(1500);
  if ((await query({ kinds: [1059], "#p": [friend.pk] })).length > 0) throw new Error("秘密鍵の入った DM が送られた");
  if (!(await page.getByLabel("メッセージ", { exact: true }).inputValue()).includes(nsec.toUpperCase())) throw new Error("DM で止めたあと、打った文が消えた");
  // npub はふつうに送れる（止めすぎない）
  await page.getByLabel("メッセージ", { exact: true }).fill(`公開鍵は ${nip19.npubEncode(me.pk)} です`);
  await page.getByLabel("送信", { exact: true }).click();
  await until(async () => (await query({ kinds: [1059], "#p": [friend.pk] })).length > 0, "npub を書いた DM まで止めた", 15_000);
  return page;
});

test("Amethyst・細かい動き（書く）：返信の @ の候補は、そのスレッドの人が先頭（フォローしている人より先）", async () => {
  const me = user("e2e-ux2-men-me");
  const author = user("e2e-ux2-men-b-author");
  const inThread = user("e2e-ux2-men-c-thread");
  const followed = user("e2e-ux2-men-a-follow");
  await Promise.all([profile(author), profile(inThread), profile(followed)]);
  await contacts(me, [followed]);
  const target = await publish(author, { kind: 1, created_at: now() - 60, content: "スレッドです ux2men", tags: [["p", inThread.pk]] });
  const page = await open(me);
  await goInApp(page, `/compose?reply=${target.id}`);
  await until(() => visible(page, "スレッドです ux2men"), "返信先が出ない", 15_000);
  await sleep(1500);
  await composeBox(page).fill("@e2e-ux2-men");
  const picks = page.getByLabel(/^e2e-ux2-men-.* をメンション$/).filter({ visible: true });
  await until(async () => (await picks.count()) >= 3, "@ の候補が 3 人出ない", 15_000);
  const labels = await picks.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  if (!labels[0]?.startsWith("e2e-ux2-men-b-author")) throw new Error(`候補の先頭が返信先の人でない：${labels.join(" / ")}`);
  if (!labels[1]?.startsWith("e2e-ux2-men-c-thread")) throw new Error(`2 番目がスレッドの人でない：${labels.join(" / ")}`);
  if (labels.findIndex((l) => l?.startsWith("e2e-ux2-men-a-follow")) < 2) throw new Error(`フォローしている人がスレッドの人より先：${labels.join(" / ")}`);
  await uxShot(page, "mentions");
  return page;
});

test("Amethyst・細かい動き（書く）：Zap の金額の並びを設定で変えると、Zap の画面の札と ⚡ の長押しのメニューに出る", async () => {
  const me = user("e2e-ux2-zap-me");
  const friend = user("e2e-ux2-zap-friend");
  await profile(friend);
  const post = await note(friend, "Zap の金額の並び ux2", 60);
  const page = await open(me);
  await goInApp(page, "/settings?section=wallet");
  const sixth = page.getByLabel("Zap の金額 6");
  await until(async () => (await sixth.count()) > 0, "設定に Zap の金額の並びがない");
  if ((await sixth.inputValue()) !== "21000") throw new Error(`初めの並びの 6 つ目が 21000 でない：${await sixth.inputValue()}`);
  await sixth.fill("5000");
  await sixth.press("Enter");
  await until(() => visible(page, "いまの並び：21・100・210・1,000・2,100・5,000 sats"), "金額の並びが変わらない");
  // 「既定の金額」の札も同じ並び
  if ((await page.getByRole("button", { name: "5,000", exact: true }).filter({ visible: true }).count()) === 0) throw new Error("既定の金額の札に、変えた金額が出ない");
  await uxShot(page, "zap-settings");
  // Zap の画面の札
  await goInApp(page, `/zap?event=${post.id}`);
  await until(async () => (await page.getByRole("button", { name: "5,000", exact: true }).filter({ visible: true }).count()) > 0, "Zap の画面に、変えた金額の札が出ない", 15_000);
  if ((await page.getByRole("button", { name: "21,000", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("外した金額（21,000）が Zap の画面に残っている");
  await uxShot(page, "zap-screen");
  // ⚡ の長押しのメニュー（いつもの金額が先頭、並びの金額が続く。長押しだけでは送らない）
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "Zap の金額の並び ux2"), "投稿の画面に移れない", 15_000);
  await page.getByLabel(/^Zap 0 sats。長押しで金額を選んで/).filter({ visible: true }).first().click({ delay: 800 });
  await until(() => visible(page, "5,000 sats"), "⚡ の長押しで金額の並びが出ない");
  if (!(await visible(page, "いつもの金額"))) throw new Error("⚡ の長押しのメニューに、いつもの金額の印がない");
  await uxShot(page, "zap-longpress");
  if (await visible(page, "21,000 sats")) throw new Error("外した金額が ⚡ の長押しのメニューに残っている");
  return page;
});

test("Amethyst・細かい動き（書く）：投稿の「⋯」→「そのほか…」から、その人をフォローでき（kind 3 に入る）、リストに追加も開ける", async () => {
  const me = user("e2e-ux2-fol-me");
  const friend = user("e2e-ux2-fol-friend");
  const other = user("e2e-ux2-fol-other");
  await Promise.all([profile(friend), profile(other)]);
  await contacts(me, [other]);
  const post = await note(friend, "フォローしてね ux2fol", 30);
  const page = await open(me);
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "フォローしてね ux2fol"), "投稿の画面に移れない", 15_000);
  await sleep(1000);
  await noteMenuItem(page, "e2e-ux2-fol-friend をフォロー", true);
  await until(async () => {
    const list = await query({ kinds: [3], authors: [me.pk] });
    const newest = list.sort((a, b) => b.created_at - a.created_at)[0];
    return !!newest?.tags.some((t) => t[0] === "p" && t[1] === friend.pk) && newest.tags.some((t) => t[0] === "p" && t[1] === other.pk);
  }, "メニューからフォローしても、フォロー一覧（kind 3）に入らない（前からフォローしている人が消えた）", 15_000);
  await until(() => visible(page, "e2e-ux2-fol-friend をフォローしました"), "フォローしたと知らせない");
  // もう一度開くと「フォローを外す」と「リストに追加…」
  await sleep(800);
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-ux2-fol-friend のフォローを外す"), "フォローしたあと、メニューが「フォローを外す」にならない");
  await uxShot(page, "note-more-menu");
  await page.getByText("リストに追加…", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-ux2-fol-friend をリストに追加"), "「リストに追加…」でリストのメニューが開かない");
  return page;
});

test("Amethyst・細かい動き（書く）：設定の中を探すと、当たったまとまりが出て、押すとそのまとまりが開く（見つからないときは知らせる）", async () => {
  const me = user("e2e-ux2-set-me");
  const page = await open(me);
  await goInApp(page, "/settings");
  const box = page.getByLabel("設定をさがす");
  await until(async () => (await box.count()) > 0, "設定の一覧に検索の欄がない", 15_000);
  await box.fill("おやすみ");
  await until(async () => (await page.getByRole("button", { name: "通知の設定", exact: true }).filter({ visible: true }).count()) > 0, "「おやすみ」で「通知」が出ない");
  if ((await page.getByRole("button", { name: "見た目の設定" }).filter({ visible: true }).count()) > 0) throw new Error("当たらないまとまりまで出ている");
  await uxShot(page, "settings-search");
  // カタカナ・ひらがなのちがいは同じとみる（「ウォレット」を「うぉれっと」で）
  await box.fill("うぉれっと");
  await until(async () => (await page.getByRole("button", { name: "ウォレット（NWC）の設定" }).filter({ visible: true }).count()) > 0, "ひらがなで打つとカタカナの設定が見つからない");
  await box.fill("ぜんぜんあたらないことば");
  await until(() => visible(page, /に当たる設定は見つかりませんでした/), "見つからないときに知らせない");
  await box.fill("おやすみ");
  await page.getByRole("button", { name: "通知の設定", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByRole("switch", { name: "おやすみ時間" }).filter({ visible: true }).count()) > 0, "押してもそのまとまりが開かない");
  // 一覧に出さないまとまり（キーワード通知）も、探せば当たり、親の画面の下からも開ける
  await goInApp(page, "/settings");
  await page.getByLabel("設定をさがす").fill("キーワード");
  await until(async () => (await page.getByRole("button", { name: "キーワード通知の設定", exact: true }).filter({ visible: true }).count()) > 0, "一覧に出さないまとまりが、探しても当たらない");
  return page;
});

test("設定：メニューのマス目から開け、一覧はまとまりごとのカード（色の四角・いまの値）。まとまりの画面は 1 行ずつの形で、スイッチを切り替えると残り、小さな iPhone の幅からはみ出さない", async () => {
  const me = user("e2e-settings-ui-me");
  await profile(me);
  const page = await open(me, { width: 375, height: 667 });
  // メニューのマス目の「設定」から開く
  await goInApp(page, "/me");
  const tile = page.getByRole("button", { name: "設定", exact: true }).filter({ visible: true }).first();
  await until(async () => (await tile.count()) > 0, "メニューのマス目に設定がない", 15_000);
  await tile.click();
  await until(() => page.getByLabel("設定をさがす").isVisible(), "メニューの設定を押しても、設定の一覧が開かない", 15_000);
  // まとまりごとのカード（見出しつき）・いちばん上のアカウント
  for (const id of ["look", "notify", "safety", "money", "relay", "other"])
    if ((await page.getByTestId(`settings-group-${id}`).count()) === 0) throw new Error(`設定の一覧に、まとまり「${id}」のカードがない`);
  for (const title of ["見た目と操作", "通知と DM", "安全とプライバシー", "リレーとサーバー"]) if (!(await visible(page, title))) throw new Error(`まとまりの見出し「${title}」がない`);
  await until(async () => (await page.getByRole("button", { name: /^アカウント：e2e-settings-ui-me/ }).filter({ visible: true }).count()) > 0, "いちばん上にいまのアカウントのカードがない");
  // 一覧はしぼってある（2026-11-25 本人の「設定の項目が多すぎる」）：あまり触らないものは親のまとまりの画面から開く
  const rows = await page.getByRole("button", { name: /の設定$/ }).filter({ visible: true }).count();
  if (rows > 14) throw new Error(`設定の一覧の行が多すぎる（${rows}）`);
  for (const hidden of ["重さの記録の設定", "使わないリレーの設定", "検索のリレーの設定", "キーワード通知の設定"])
    if ((await page.getByRole("button", { name: hidden, exact: true }).filter({ visible: true }).count()) > 0) throw new Error(`一覧に「${hidden}」がまだ並んでいる`);
  if ((await page.getByRole("button", { name: /（よく使う設定）$/ }).count()) > 0) throw new Error("一覧と重なる「よく使う設定」の四角が残っている");
  // 行の右の値は、初めの値から変えたときだけ（見た目は「端末に合わせる」のあいだ出さない）。一覧には説明を並べない
  const lookRow = page.getByRole("button", { name: "見た目の設定", exact: true });
  if (/端末に合わせる|ライト|ダーク/.test(await lookRow.innerText())) throw new Error(`初めの値なのに、見た目の行にテーマが出ている（${await lookRow.innerText()}）`);
  if (await visible(page, "テーマ（ライト・ダーク）・色と投稿の見た目・文字の大きさ")) throw new Error("一覧に長い説明を並べている");
  // どの行も画面の幅に収まる
  const over = await page.evaluate(() => [...document.querySelectorAll('[role="button"][aria-label$="の設定"]')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.getBoundingClientRect().right).filter((r) => r > 375.5));
  if (over.length > 0) throw new Error(`設定の一覧に、画面の幅からはみ出すものがある（右端 ${Math.round(Math.max(...over))}）`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "settings-home.png") });

  // まとまりの画面：小さな見出しのカードに 1 行ずつ。スイッチを切り替えると残る
  await page.getByRole("button", { name: "タイムラインと表示の設定", exact: true }).click();
  const sw = page.getByRole("switch", { name: "画像を押すまで読まない" });
  await sw.waitFor({ timeout: 10_000 });
  for (const title of ["タイムライン", "通信を減らす", "相手に知らせること"]) if (!(await visible(page, title))) throw new Error(`まとまりの画面に、小さな見出し「${title}」がない`);
  if ((await sw.getAttribute("aria-checked")) !== "false") throw new Error("初めは「画像を押すまで読まない」がオフでない");
  await sw.click();
  await until(async () => (await sw.getAttribute("aria-checked")) === "true", "スイッチを押しても切り替わらない");
  await until(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.imagesOnTap)) === true, "切り替えた設定が保存されない");
  const box = await sw.boundingBox();
  if (box.x + box.width > 375 - 12) throw new Error(`スイッチの行が画面の端に寄りすぎている・はみ出している（右端 ${Math.round(box.x + box.width)}）`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "settings-display.png") });

  // 少ない選びものは横いっぱいの切り替え（テーマ）。選ぶと残る
  await goInApp(page, "/settings?section=look");
  const dark = page.getByRole("radio", { name: "テーマ：ダーク", exact: true });
  await dark.waitFor({ timeout: 10_000 });
  await dark.click();
  await until(async () => (await dark.getAttribute("aria-checked")) === "true", "テーマの切り替えを押しても選ばれない");
  await until(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.themeMode)) === "dark", "選んだテーマが保存されない");
  // 色と投稿の見た目は、別の画面へ
  if ((await page.getByLabel(/^色と投稿の見た目（いまは /).count()) === 0) throw new Error("見た目の設定に「色と投稿の見た目」の行がない");
  if ((await page.getByRole("radio", { name: /^アクセントの色：/ }).filter({ visible: true }).count()) > 0) throw new Error("見た目の設定に、アクセントの色がまだ並んでいる（色と投稿の見た目の画面へ移した）");

  // 一覧の「通知」から開き、いちばん下の「ほかの通知」からキーワード通知へ
  await goInApp(page, "/settings");
  await page.getByRole("button", { name: "通知の設定", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByRole("switch", { name: "おやすみ時間" }).filter({ visible: true }).count()) > 0, "一覧の「通知」で、通知の画面が開かない");
  await page.getByRole("button", { name: "キーワード通知の設定", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("通知する言葉").filter({ visible: true }).count()) > 0, "通知の画面の下から、キーワード通知が開かない");
  // リレーの画面のいちばん下の「くわしい設定」から、使わないリレーへ
  await goInApp(page, "/settings?section=relays");
  await page.getByRole("button", { name: "使わないリレーの設定", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("使わないリレーの URL").filter({ visible: true }).count()) > 0, "リレーの画面の下から、使わないリレーが開かない");

  // パソコンの左のメニュー：上の並びに設定があるので、「もっと見る」に重ねて出さない
  const wide = await open(me, { width: 1280, height: 860 });
  await wide.getByRole("button", { name: "もっと見る" }).click();
  await until(async () => (await wide.getByRole("link", { name: "記事", exact: true }).count()) > 0, "「もっと見る」が開かない");
  const settingsLinks = await wide.getByRole("link", { name: "設定", exact: true }).count();
  if (settingsLinks !== 1) throw new Error(`パソコンの左のメニューに「設定」が ${settingsLinks} つある`);
  await wide.close();
  return page;
});

test("Amethyst・細かい動き（書く）：文字の大きさ（パソコン・ブラウザ）を「特大」にすると、投稿の本文と投稿画面の文字が大きくなる", async () => {
  const me = user("e2e-ux2-size-me");
  const friend = user("e2e-ux2-size-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "文字の大きさの見本ux2", 30);
  const page = await open(me);
  await until(() => visible(page, "文字の大きさの見本ux2"), "ホームに投稿が出ない", 15_000);
  const sizeOf = () =>
    page.evaluate((t) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent?.includes(t)) continue;
        const el = n.parentElement;
        if (el && el.offsetParent !== null) return parseFloat(getComputedStyle(el).fontSize);
      }
      return 0;
    }, "文字の大きさの見本ux2");
  const before = await sizeOf();
  if (!before) throw new Error("本文の文字の大きさを測れない");
  await goInApp(page, "/settings?section=look");
  const xl = page.getByRole("radio", { name: "文字の大きさ：特大" });
  await until(async () => (await xl.count()) > 0, "見た目の設定に文字の大きさがない", 15_000);
  if ((await page.getByRole("radio", { name: "文字の大きさ：ふつう" }).getAttribute("aria-checked")) !== "true") throw new Error("初めが「ふつう」でない");
  await xl.click();
  await until(async () => (await xl.getAttribute("aria-checked")) === "true", "特大を選べない");
  await uxShot(page, "text-size");
  await goInApp(page, "/");
  let after = 0;
  await until(async () => {
    after = await sizeOf();
    return after / before > 1.2 && after / before < 1.3;
  }, `特大にしても本文が大きくならない（${before}px → ${after}px）`);
  // 投稿画面の本文の欄も
  await goInApp(page, "/compose");
  const field = composeBox(page);
  await until(async () => (await field.count()) > 0, "投稿画面が開かない");
  const fieldSize = await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  if (fieldSize < 20) throw new Error(`特大にしても投稿画面の文字が大きくならない（${fieldSize}px）`);
  return page;
});

test("Amethyst・細かい動き（書く）：投票の選択肢は Enter で次の欄へ（最後なら 1 つ足す）、同じ選択肢があると送れない", async () => {
  const me = user("e2e-ux2-poll-me");
  const page = await open(me);
  await goInApp(page, "/compose");
  await composeBox(page).fill("どれが好き？ ux2poll");
  await composeTool(page, "投票を作る");
  const opt = (n) => page.getByLabel(`選択肢 ${n}`, { exact: true });
  await until(async () => (await opt(1).count()) > 0, "投票の欄が開かない");
  await opt(1).fill("りんご");
  await opt(1).press("Enter");
  await until(async () => (await opt(2).evaluate((el) => el === document.activeElement)), "Enter で次の選択肢に移らない");
  await page.keyboard.type("みかん");
  await page.keyboard.press("Enter");
  await until(async () => (await opt(3).count()) > 0, "最後の選択肢で Enter を押しても、選択肢が足されない");
  await until(async () => (await opt(3).evaluate((el) => el === document.activeElement)), "足した選択肢に移らない");
  await page.keyboard.type("りんご");
  await until(() => visible(page, "同じ選択肢がほかにもあります"), "同じ選択肢に印が出ない");
  await uxShot(page, "poll-dupes");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => visible(page, "同じ選択肢が 2 つあります。どちらかを変えてください"), "同じ選択肢があっても送ろうとする");
  await sleep(800);
  if ((await query({ kinds: [1068], authors: [me.pk] })).length > 0) throw new Error("同じ選択肢のある投票を上げた");
  await opt(3).fill("ぶどう");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(async () => (await query({ kinds: [1068], authors: [me.pk] })).length > 0, "直したあと投票が上がらない", 15_000);
  return page;
});

test("Amethyst・細かい動き（書く）：投稿画面に本文のリンクのプレビューが出る（設定でオフなら出さない）", async () => {
  const me = user("e2e-ux2-link-me");
  const page = await open(me);
  await page.route("https://ux2-ogp.example.com/**", (route) =>
    route.fulfill({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "access-control-allow-origin": "*" },
      body: '<html><head><meta property="og:title" content="のろしの丘の記事 ux2"><meta property="og:site_name" content="丘の新聞"></head><body>x</body></html>',
    }),
  );
  await goInApp(page, "/compose");
  await composeBox(page).fill("これ読んで https://ux2-ogp.example.com/kiji。");
  await until(() => visible(page, "のろしの丘の記事 ux2"), "投稿画面にリンクのプレビューが出ない", 15_000);
  if (!(await visible(page, "丘の新聞"))) throw new Error("プレビューにサイトの名前が出ない");
  await uxShot(page, "compose-link");
  // 設定の「リンクのプレビュー」をオフにすると、投稿画面にも出さない
  await goInApp(page, "/settings?section=display");
  await page.getByRole("switch", { name: "リンクのプレビュー" }).click();
  await goInApp(page, "/compose");
  await composeBox(page).fill("もう一度 https://ux2-ogp.example.com/kiji");
  await sleep(2500);
  if (await visible(page, "のろしの丘の記事 ux2")) throw new Error("リンクのプレビューをオフにしても、投稿画面に出る");
  return page;
});

test("Amethyst・細かい動き（書く）：下書きは左へはらって消せ、「元に戻す」で戻る", async () => {
  const me = user("e2e-ux2-draft-me");
  const page = await open(me);
  await goInApp(page, "/compose");
  await composeBox(page).fill("はらって消す下書き ux2");
  await sleep(800);
  await goInApp(page, "/drafts");
  const row = page.getByLabel(/^下書き：はらって消す下書き ux2/).filter({ visible: true }).first();
  await until(async () => (await row.count()) > 0, "下書きの一覧に出ない", 10_000);
  const box = await row.boundingBox();
  await page.mouse.move(box.x + box.width - 40, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + box.width - 40 - i * 12, box.y + box.height / 2 + 1);
  await page.mouse.up();
  await until(() => visible(page, "下書きを消しました"), "左へはらっても下書きが消えない");
  await uxShot(page, "draft-undo");
  await until(async () => (await page.getByLabel(/^下書き：はらって消す下書き ux2/).filter({ visible: true }).count()) === 0, "消したあとも一覧に残る");
  await page.getByRole("button", { name: "元に戻す" }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel(/^下書き：はらって消す下書き ux2/).filter({ visible: true }).count()) > 0, "「元に戻す」で下書きが戻らない");
  return page;
});

// ─── 細かい動き・見る（投稿・一覧・スレッド・写真・DM の見え方） ───────────────

/** いちばん上に見えている、頭が pattern の文（「位置の確認 12」など）。見出しの下に隠れているものは数えない（その点にいちばん上に描かれているか） */
async function topVisible(page, pattern) {
  return page.evaluate((src) => {
    const re = new RegExp(src);
    const els = [...document.querySelectorAll("div")].filter((d) => re.test(d.textContent ?? "") && d.children.length === 0);
    const shown = els
      .map((d) => ({ d, t: d.textContent.match(re)[0], r: d.getBoundingClientRect() }))
      .filter(({ d, r }) => {
        if (r.height <= 0 || r.top < 0 || r.bottom > innerHeight) return false;
        const hit = document.elementFromPoint(r.left + Math.min(20, r.width / 2), r.top + r.height / 2);
        return !!hit && (hit === d || d.contains(hit) || hit.contains(d));
      });
    shown.sort((a, b) => a.r.top - b.r.top);
    return shown[0]?.t ?? null;
  }, pattern.source);
}

test("細かい動き・見る：失敗の知らせに「もう一度」があり、押すと同じ操作をやり直せる。あとから来た知らせでエラーを消さず、積んで出す", async () => {
  const me = user("e2e-ux1-retry-me");
  const author = user("e2e-ux1-retry-author");
  await profile(author);
  const target = await note(author, "もう一度の確認の投稿です", 60);
  const page = await open(me);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "もう一度の確認の投稿です"), "投稿が出ない", 15_000);
  // はじめの 1 回だけ、署名を失敗させる（拡張機能が断ったときのまね）
  await page.evaluate(() => {
    const orig = window.nostr.signEvent;
    let n = 0;
    window.nostr.signEvent = (e) => (n++ === 0 ? Promise.reject(new Error("テストの失敗：署名できませんでした")) : orig(e));
  });
  await noteMenuItem(page, "ブックマーク");
  await until(() => visible(page, /テストの失敗/), "署名が失敗しても、知らせが出ない");
  const retry = page.getByRole("button", { name: "もう一度", exact: true }).filter({ visible: true });
  await until(async () => (await retry.count()) > 0, "失敗の知らせに「もう一度」がない");
  // あとから来たふつうの知らせで、エラーの知らせを消さない（積んで出す）
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("本文をコピー", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "本文をコピーしました"), "コピーの知らせが出ない");
  if (!(await visible(page, /テストの失敗/))) throw new Error("あとから来た知らせで、エラーの知らせが消えた");
  await shotIf(page, "ux1-toasts");
  await retry.first().click();
  await until(() => visible(page, "ブックマークしました"), "「もう一度」で、ブックマークし直せない");
  await until(
    async () => (await query({ kinds: [10003], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === target.id)),
    "やり直したブックマークがリレーに届かない",
  );
  return page;
});

test("やわらかい動き：下から出るメニュー・知らせは、ぱっと消えずに薄くなってから消える（消えていくあいだは押せない）", async () => {
  const me = user("e2e-soft-exit-me");
  const author = user("e2e-soft-exit-author");
  await profile(author);
  const target = await note(author, "やわらかく消える確認の投稿です", 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "やわらかく消える確認の投稿です"), "投稿が出ない", 15_000);
  // メニュー：後ろの暗い地を押して閉じると、下へ下がりながら消える（その場でぱっと消えない）
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  const item = () => page.getByText("共有・コピー", { exact: true }).count();
  await until(async () => (await item()) > 0, "メニューが開かない");
  await sleep(600);
  await page.getByRole("button", { name: "メニューを閉じる" }).click({ position: { x: 20, y: 20 } });
  if ((await item()) === 0) throw new Error("メニューが、閉じる動きなしにぱっと消えた");
  await until(async () => (await item()) === 0, "閉じたメニューが消えきらない", 3000);
  // 知らせ：エラーの知らせを押して閉じると、薄くなってから消える
  await page.evaluate(() => {
    const orig = window.nostr.signEvent;
    let n = 0;
    window.nostr.signEvent = (e) => (n++ === 0 ? Promise.reject(new Error("テストの失敗：やわらかく消える")) : orig(e));
  });
  await noteMenuItem(page, "ブックマーク");
  await until(() => visible(page, /やわらかく消える$/), "署名が失敗しても、知らせが出ない");
  await sleep(500);
  await page.getByText(/テストの失敗：やわらかく消える/).first().click();
  if ((await page.getByText(/テストの失敗：やわらかく消える/).count()) === 0) throw new Error("知らせが、消える動きなしにぱっと消えた");
  // 消えていくあいだは押せない（もう一度は押せない）
  const pe = await page.getByRole("button", { name: "もう一度", exact: true }).first().evaluate((el) => {
    for (let n = el; n; n = n.parentElement) if (getComputedStyle(n).pointerEvents === "none") return "none";
    return "auto";
  });
  if (pe !== "none") throw new Error("消えていく知らせのボタンが、まだ押せる");
  await until(async () => (await page.getByText(/テストの失敗：やわらかく消える/).count()) === 0, "閉じた知らせが消えきらない", 3000);
  return page;
});

test("細かい動き・見る：「もっと見る」・閲覧注意を開いたまま、下まで読んで戻っても閉じない。「閉じる」はその投稿の頭へ戻ってからたたむ", async () => {
  const me = user("e2e-ux1-expand-me");
  const author = user("e2e-ux1-expand-author");
  await profile(author);
  await contacts(me, [author]);
  for (let i = 0; i < 16; i++) await note(author, `うめる投稿 ${i} ` + "つづきの文です。".repeat(3), 600 + i * 30);
  const lines = Array.from({ length: 40 }, (_, i) => `${i + 1} 行目のながい文です`).join("\n");
  await publish(author, { kind: 1, created_at: now() - 120, content: "閲覧注意の中身のひみつ", tags: [["content-warning", "ネタバレ"]] });
  await note(author, `はじまりの行です\n${lines}\nおわりの行です`, 60);
  // 長い投稿の上にも投稿がある（いちばん上の投稿でなくても、頭へ戻る）
  await note(author, "いちばん新しい短い投稿", 30);
  const page = await open(me);
  await until(() => visible(page, "はじまりの行です"), "長い投稿が出ない", 15_000);
  if (await visible(page, "おわりの行です")) throw new Error("長い投稿がはじめから開いている");
  await page.getByLabel("続きを読む", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "おわりの行です"), "「もっと見る」で開かない");
  await page.getByLabel(/^閲覧注意：ネタバレ。タップで表示/).filter({ visible: true }).first().click();
  await until(() => visible(page, "閲覧注意の中身のひみつ"), "閲覧注意を開けない");
  // 下まで読んで（行が使い回される）、先頭へ戻る
  await page.mouse.move(195, 500);
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, 900);
    await sleep(250);
  }
  await until(() => visible(page, /うめる投稿 1[0-5]/), "下まで読めない");
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -900);
    await sleep(200);
  }
  await until(() => visible(page, "はじまりの行です"), "先頭へ戻れない");
  await sleep(600);
  if (!(await visible(page, "おわりの行です"))) throw new Error("下まで読んで戻ったら、「もっと見る」で開いた投稿が閉じていた");
  if (!(await visible(page, "閲覧注意の中身のひみつ"))) throw new Error("下まで読んで戻ったら、閲覧注意が閉じていた");
  await shotIf(page, "ux1-expanded");
  // 長い投稿の下のほうで「閉じる」：投稿の頭まで戻ってからたたむ（下の投稿へ飛ばない）
  const fold = page.getByLabel("たたむ", { exact: true }).filter({ visible: true }).first();
  await fold.scrollIntoViewIfNeeded();
  await sleep(400);
  const headY = () =>
    page.evaluate(() => [...document.querySelectorAll("div")].find((d) => (d.textContent ?? "").startsWith("はじまりの行です") && d.children.length === 0)?.getBoundingClientRect().top ?? null);
  const before = await headY();
  if (before === null || before > 0) throw new Error(`「閉じる」が見えるところで、投稿の頭が画面の中に残っている（確認のしかたを直す：${before}）`);
  await fold.click();
  await until(async () => {
    const y = await headY();
    return y !== null && y >= -2 && y < 844 * 0.6;
  }, "「閉じる」で、投稿の頭まで戻らない");
  if (await visible(page, "おわりの行です")) throw new Error("「閉じる」でたたまれない");
  return page;
});

test("細かい動き・見る：読めない画像は、予備の URL（imeta の fallback）と、自分の Blossom サーバーのハッシュ（x）の順に試して出す", async () => {
  const me = user("e2e-ux1-fallback-me");
  const author = user("e2e-ux1-fallback-author");
  await profile(author);
  const missingA = `${BASE}/e2e-missing/a.png`;
  const backup = `${BASE}/e2e/icon-192.png`;
  const a = await publish(author, {
    kind: 1,
    created_at: now() - 120,
    content: `予備の URL の写真 ${missingA}`,
    tags: [["imeta", `url ${missingA}`, "m image/png", `fallback ${backup}`]],
  });
  // ハッシュ（x）だけがあり、自分の Blossom サーバー（kind 10063）に同じ中身が置いてある
  const bytes = fs.readFileSync(path.join(ROOT, "assets/icon/icon-512.png"));
  const hash = bytesToHex(sha256(new Uint8Array(bytes)));
  blobs.set(hash, bytes);
  await publish(me, { kind: 10063, tags: [["server", `${BASE}/blossom`]] });
  const missingB = `${BASE}/e2e-missing/b.png`;
  const b = await publish(author, {
    kind: 1,
    created_at: now() - 60,
    content: `ハッシュの写真 ${missingB}`,
    tags: [["imeta", `url ${missingB}`, "m image/png", `x ${hash}`]],
  });
  const page = await open(me);
  const loaded = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].some((i) => i.complete && i.naturalWidth > 0), sel);
  await page.goto(`${BASE}/thread/${a.id}`);
  await until(() => loaded(`img[src="${backup}"]`), "元の URL が読めないとき、予備の URL（fallback）の画像が出ない", 15_000);
  if (await visible(page, /画像を読み込めませんでした/)) throw new Error("予備の URL で出せたのに「読み込めませんでした」が出ている");
  await page.goto(`${BASE}/thread/${b.id}`);
  await until(() => loaded(`img[src^="${BASE}/blossom/${hash}"]`), "元の URL が読めないとき、自分の Blossom サーバーのハッシュの画像が出ない", 15_000);
  return page;
});

test("細かい動き・見る：ホームのフィードを切り替えて戻ると、読んでいた位置に戻る。下まで読むと「先頭へ戻る」が出て、ホームのタブをもう一度押しても先頭へ", async () => {
  const me = user("e2e-ux1-pos-me");
  const friend = user("e2e-ux1-pos-friend");
  await profile(friend);
  await contacts(me, [friend]);
  for (let i = 0; i < 30; i++) await note(friend, `位置の確認 ${i} ` + "長めの本文です。".repeat(1 + (i % 3)), 60 * (31 - i));
  const page = await open(me);
  await until(() => visible(page, /^位置の確認 29/), "投稿が出ない", 15_000);
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, 1800);
  await sleep(1200);
  const before = await topVisible(page, /^位置の確認 \d+/);
  if (!before || before === "位置の確認 29") throw new Error(`下へ読めていない（${before}）`);
  // 下まで読むと、左下に「先頭へ戻る」
  await until(async () => (await page.getByLabel("先頭へ戻る", { exact: true }).filter({ visible: true }).count()) > 0, "下まで読んでも「先頭へ戻る」が出ない");
  // 日本語のフィードへ切り替えて、フォローへ戻る
  await page.getByRole("tab", { name: "日本語", exact: true }).click();
  await sleep(1500);
  await page.getByRole("tab", { name: "フォロー", exact: true }).click();
  await until(async () => {
    const top = await topVisible(page, /^位置の確認 \d+/);
    if (!top) return false;
    const n = Number(top.split(" ")[1]);
    return Math.abs(n - Number(before.split(" ")[1])) <= 2;
  }, `フィードを切り替えて戻っても、読んでいた位置（${before}）に戻らない`, 15_000);
  // 「先頭へ戻る」で先頭へ
  await page.getByLabel("先頭へ戻る", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await topVisible(page, /^位置の確認 \d+/)) === "位置の確認 29", "「先頭へ戻る」で先頭へ戻らない");
  // ホームのタブをもう一度押しても、先頭へ（先頭へ戻る動きが終わってから読み進める）
  await sleep(1200);
  await page.mouse.move(195, 500);
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 600);
    await sleep(300);
  }
  await sleep(800);
  if ((await topVisible(page, /^位置の確認 \d+/)) === "位置の確認 29") throw new Error("下へ読めていない");
  await page.getByRole("tab", { name: "ホーム", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await topVisible(page, /^位置の確認 \d+/)) === "位置の確認 29", "ホームのタブをもう一度押しても、先頭へ戻らない");
  // 重ねて開いた画面（その人のプロフィール）でも、下まで読むと「先頭へ戻る」
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, /^位置の確認 29/), "プロフィールに投稿が出ない", 15_000);
  await page.mouse.move(195, 600);
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, 900);
    await sleep(300);
  }
  await until(async () => (await page.getByLabel("先頭へ戻る", { exact: true }).filter({ visible: true }).count()) > 0, "プロフィールで下まで読んでも「先頭へ戻る」が出ない");
  await shotIf(page, "ux1-scrolltop");
  return page;
});

test("細かい動き・見る：スレッドの返信のかたまりをたたむ・開く（＋N 件の返信）、深い返信にも線、主役の数（リポスト 1）を押すと反応した人のそのタブ", async () => {
  const me = user("e2e-ux1-thread-me");
  const [author, a, b, c] = ["e2e-ux1-thread-author", "e2e-ux1-thread-a", "e2e-ux1-thread-b", "e2e-ux1-thread-c"].map(user);
  for (const p of [author, a, b, c]) await profile(p);
  const root = await note(author, "スレッドの元の投稿です", 600);
  const reply = (u, parent, text, ago) =>
    publish(u, {
      kind: 1,
      created_at: now() - ago,
      content: text,
      tags: [["e", root.id, "", "root"], ...(parent.id === root.id ? [] : [["e", parent.id, "", "reply"]]), ["p", parent.pubkey]],
    });
  const r1 = await reply(a, root, "かたまりの頭の返信", 500);
  const r1a = await reply(b, r1, "たたまれる返信その一", 400);
  await reply(c, r1, "たたまれる返信その二", 350);
  // 深い返信（4 段より下）
  let parent = r1a;
  for (let d = 0; d < 4; d++) parent = await reply(d % 2 ? b : c, parent, `深い返信 ${d + 3} 段目`, 300 - d * 10);
  await reply(c, root, "べつの返信", 200);
  await publish(b, { kind: 6, content: "", tags: [["e", root.id], ["p", author.pk]] });
  await publish(c, { kind: 7, content: "+", tags: [["e", root.id], ["p", author.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/thread/${root.id}`);
  await until(() => visible(page, "たたまれる返信その二"), "返信が出ない", 15_000);
  await until(() => visible(page, "深い返信 6 段目"), "深い返信が出ない");
  // 深い返信の左には、深さの数だけ線が並ぶ（4 段より深くても見分けられる）
  const lines = await page.evaluate(() => {
    const el = [...document.querySelectorAll("div")].find((d) => d.textContent === "深い返信 6 段目" && d.children.length === 0);
    let row = el;
    // 行の入れもの（字下げの付いたもの）まで上がる
    while (row && !(parseFloat(getComputedStyle(row).paddingLeft) > 30)) row = row.parentElement;
    if (!row) return 0;
    return [...row.children].filter((ch) => getComputedStyle(ch).position === "absolute" && ch.getBoundingClientRect().width <= 3 && ch.getBoundingClientRect().height > 20).length;
  });
  if (lines < 5) throw new Error(`深い返信の左の線が深さの数だけない（${lines} 本）`);
  await shotIf(page, "ux1-thread");
  await page.getByRole("button", { name: /^返信 \d+ 件をたたむ$/ }).filter({ visible: true }).first().click();
  await page.mouse.move(2, 420);
  await until(async () => !(await visible(page, "たたまれる返信その二")), "たたんでも返信が隠れない");
  if (!(await visible(page, "かたまりの頭の返信"))) throw new Error("たたんだ返信そのものまで隠れた");
  if (!(await visible(page, "べつの返信"))) throw new Error("ほかのかたまりの返信まで隠れた");
  const open7 = page.getByRole("button", { name: /^\d+ 件の返信を開く$/ }).filter({ visible: true }).first();
  if (!/＋\d+ 件の返信/.test((await open7.textContent()) ?? "")) throw new Error("たたんだところに「＋N 件の返信」が出ない");
  await open7.click();
  await until(() => visible(page, "たたまれる返信その二"), "「＋N 件の返信」で開かない");
  await page.getByRole("button", { name: /^返信 \d+ 件をたたむ$/ }).filter({ visible: true }).first().click();
  // たたんで行が縮むと、マウスの下に名前が来てプロフィールのカードが出ることがある（パソコン）。マウスをよける
  await page.mouse.move(2, 420);
  await sleep(600);
  await shotIf(page, "ux1-thread-folded");
  await page.getByRole("button", { name: /^\d+ 件の返信を開く$/ }).filter({ visible: true }).first().click();
  await page.mouse.move(195, 300);
  await page.mouse.wheel(0, -3000);
  await sleep(500);
  // 主役の数の並びを押すと、反応した人の画面のそのタブ
  await until(async () => (await page.getByRole("link", { name: /^リポスト 1。/ }).count()) > 0, "主役の数の並びに「リポスト 1」が出ない");
  await page.getByRole("link", { name: /^リポスト 1。/ }).first().click();
  await until(() => page.url().includes(`/reactions/${root.id}`) && page.url().includes("tab=repost"), "「リポスト 1」を押しても、反応した人のリポストのタブが開かない");
  await until(() => visible(page, "e2e-ux1-thread-b"), "リポストのタブに、リポストした人が出ない");
  if (await visible(page, "e2e-ux1-thread-c")) throw new Error("リポストのタブに、いいねした人が出ている（はじめのタブがいいねのまま）");
  return page;
});

test("細かい動き・見る：数が変わると数の字が入れ替わる動き。時刻を押すと正確な日時、去年より前の投稿は年も出す", async () => {
  const me = user("e2e-ux1-count-me");
  const author = user("e2e-ux1-count-author");
  const fan = user("e2e-ux1-count-fan");
  await Promise.all([profile(author), profile(fan)]);
  const target = await note(author, "数が変わる投稿です", 120);
  await publish(fan, { kind: 7, content: "+", tags: [["e", target.id], ["p", author.pk]] });
  const old = await note(author, "去年より前の投稿です", 400 * 86400);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  const react = page.getByLabel(/^リアクション 1件/).filter({ visible: true }).first();
  await until(async () => (await react.count()) > 0, "リアクションの数が出ない", 15_000);
  await page.evaluate(() => {
    window.__rolled = 0;
    const hit = (n) => n.nodeType === 1 && (n.matches?.('[data-testid="rolling-count"]') || n.querySelector?.('[data-testid="rolling-count"]'));
    new MutationObserver((ms) => {
      for (const m of ms) {
        if (m.type === "attributes" && hit(m.target)) window.__rolled++;
        for (const n of m.addedNodes) if (hit(n)) window.__rolled++;
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-testid"] });
  });
  // ＋ の長押しで ❤️ を送る → 数が 1 → 2 に変わり、数の字が入れ替わる
  await react.click({ delay: 800 });
  await until(async () => (await page.getByLabel(/^リアクション 2件/).count()) > 0, "長押しで送っても、数が 2 にならない");
  await until(() => page.evaluate(() => window.__rolled > 0), "数が変わっても、数の字が入れ替わる動きがない");
  // 時刻：去年より前は年も出し、押すと正確な日時
  await page.goto(`${BASE}/user/${author.pk}`);
  await until(() => visible(page, "去年より前の投稿です"), "古い投稿が出ない", 15_000);
  const full = await page.evaluate((at) => {
    const d = new Date(at * 1000);
    const p = (n) => String(n).padStart(2, "0");
    return { rel: `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`, full: `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` };
  }, old.created_at);
  await until(() => visible(page, full.rel), `去年より前の投稿の時刻に年が出ない（${full.rel}）`);
  await page.getByText(full.rel, { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, full.full), `時刻を押しても、正確な日時（${full.full}）にならない`);
  await shotIf(page, "ux1-time");
  if (!page.url().includes(`/user/${author.pk}`)) throw new Error("時刻を押したら、投稿が開いた（時刻だけを変えるはず）");
  return page;
});

test("細かい動き・見る：写真の全画面で、写真を押すと上下のボタンを隠す・出す、説明（ALT）を下に出す、画像をコピー", async () => {
  const me = user("e2e-ux1-viewer-me");
  const author = user("e2e-ux1-viewer-author");
  await profile(author);
  const url = `${BASE}/e2e/icon-512.png`;
  const target = await publish(author, { kind: 1, created_at: now() - 60, content: `夕焼けの写真 ${url}`, tags: [["imeta", `url ${url}`, "m image/png", "alt 丘の上の夕焼け"]] });
  const page = await open(me);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await page.goto(`${BASE}/thread/${target.id}`);
  await page.getByLabel(/^画像：丘の上の夕焼け/).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("画像の説明：丘の上の夕焼け").count()) > 0, "全画面に説明（ALT）が出ない");
  const chrome = () =>
    page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-label="閉じる"]')].pop();
      let o = 1;
      for (let el = b; el; el = el.parentElement) o *= Number(getComputedStyle(el).opacity);
      return o;
    });
  await sleep(600);
  if ((await chrome()) < 0.9) throw new Error("開いたときに上下のボタンが見えていない");
  const vp = page.viewportSize();
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await shotIf(page, "ux1-viewer");
  await until(async () => (await chrome()) < 0.1, "写真を押しても、上下のボタンが隠れない", 3000);
  await shotIf(page, "ux1-viewer-bare");
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await until(async () => (await chrome()) > 0.9, "もう一度押しても、上下のボタンが出ない", 3000);
  await page.getByLabel("画像をコピー（長押しで URL をコピー）").click();
  await until(() => visible(page, "画像をコピーしました"), "画像をコピーできない");
  const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((i) => [...i.types]));
  if (!types.includes("image/png")) throw new Error(`クリップボードに画像が入っていない（${types.join(",")}）`);
  return page;
});

test("細かい動き・見る：DM の絵文字だけのメッセージは吹き出しなしで大きく出る。書きかけの下書きは DM の一覧に「下書き：…」", async () => {
  const me = user("e2e-ux1-dm-me");
  const friend = user("e2e-ux1-dm-friend");
  await profile(friend);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "ふつうの文です"));
  await sleep(1100);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "🎉"));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "ふつうの文です"), "DM が出ない", 15_000);
  const jumbo = page.getByTestId("dm-jumbo").filter({ visible: true });
  await until(async () => (await jumbo.count()) > 0, "絵文字だけのメッセージが大きく出ない");
  const size = await jumbo.first().evaluate((el) => parseFloat(getComputedStyle(el.querySelector("div") ?? el).fontSize));
  if (!(size >= 40)) throw new Error(`絵文字だけのメッセージの字が大きくない（${size}px）`);
  const bg = await jumbo.first().evaluate((el) => getComputedStyle(el).backgroundColor);
  if (!/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) throw new Error(`絵文字だけのメッセージに吹き出しの地がある（${bg}）`);
  await shotIf(page, "ux1-dm-jumbo");
  // 書きかけて一覧へ戻ると「下書き：…」
  await page.getByLabel("メッセージ", { exact: true }).fill("書きかけのことばです");
  await sleep(600);
  await goInApp(page, "/dm");
  await until(() => visible(page, "下書き："), "DM の一覧に「下書き：」が出ない");
  await until(() => visible(page, /書きかけのことばです/), "DM の一覧に下書きの文が出ない");
  await shotIf(page, "ux1-dm-draft");
  return page;
});

test("細かい動き・見る：投稿の請求書のカードに期限（あと何分・期限切れ）、コピー・QR コード。期限切れは払えない", async () => {
  const me = user("e2e-ux1-invoice-me");
  const author = user("e2e-ux1-invoice-author");
  await profile(author);
  const fresh = fakeBolt11(500, now() - 60);
  const stale = fakeBolt11(2100, now() - 7200);
  const target = await note(author, `払ってください ${fresh}\n古い請求書 lightning:${stale}`, 30);
  const page = await open(me);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, /^あと \d+ 分$/), "請求書に期限（あと何分）が出ない", 15_000);
  await until(() => visible(page, "期限切れ"), "期限の過ぎた請求書に「期限切れ」が出ない");
  await shotIf(page, "ux1-invoice");
  if (!(await page.getByRole("button", { name: "期限切れ" }).first().isDisabled().catch(() => false))) {
    const aria = await page.getByRole("button", { name: "期限切れ" }).first().getAttribute("aria-disabled");
    if (aria !== "true") throw new Error("期限切れの請求書の「払う」が押せる");
  }
  await page.getByLabel("請求書をコピー").filter({ visible: true }).first().click();
  await until(async () => (await page.evaluate(() => navigator.clipboard.readText()).catch(() => "")) === fresh, "請求書をコピーできない");
  await page.getByLabel("請求書の QR コードを出す").filter({ visible: true }).first().click();
  await until(() => visible(page, "500 sats の請求書"), "QR コードのシートが開かない");
  return page;
});

test("細かい動き・見る：パソコンで名前・アイコンにマウスを乗せると小さなプロフィールのカード、離れると消える。アイコンだけのボタンに説明（title）", async () => {
  const me = user("e2e-ux1-hover-me");
  const friend = user("e2e-ux1-hover-friend");
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "e2e-ux1-hover-friend", about: "丘の上でのろしを上げています" }) });
  await contacts(me, [friend]);
  await note(friend, "マウスを乗せる確認の投稿", 60);
  const page = await open(me, { width: 1280, height: 820 });
  await until(() => visible(page, "マウスを乗せる確認の投稿"), "投稿が出ない", 15_000);
  const name = page.getByRole("link", { name: "e2e-ux1-hover-friend", exact: true }).filter({ visible: true }).first();
  await name.hover();
  const card = page.getByTestId("hover-profile-card");
  await until(async () => (await card.filter({ visible: true }).count()) > 0, "名前にマウスを乗せても、プロフィールのカードが出ない");
  if (!(await card.first().textContent()).includes("丘の上でのろしを上げています")) throw new Error("カードに自己紹介が出ない");
  if ((await card.first().getByRole("button", { name: /にメッセージ$/ }).count()) === 0) throw new Error("カードにメッセージのボタンがない");
  await shotIf(page, "ux1-hovercard");
  await page.mouse.move(1270, 810);
  await until(async () => (await card.filter({ visible: true }).count()) === 0, "マウスを離しても、カードが消えない");
  // アイコンだけのボタン（投稿の「その他の操作」）に乗せると、説明が title に入る
  const more = page.getByLabel("その他の操作").filter({ visible: true }).first();
  await more.hover();
  await until(async () => (await more.getAttribute("title")) === "その他の操作", "アイコンだけのボタンに説明（title）が付かない");
  return page;
});

test("画面の操作の重さ：12 段続く返信でもたたむ数が合い、深いところをたたむと下が全部隠れる。写真の全画面は、見ているページと前後 1 枚だけ画像を置く", async () => {
  const me = user("e2e-heavy-ui-me");
  const author = user("e2e-heavy-ui-author");
  const [a, b] = ["e2e-heavy-ui-a", "e2e-heavy-ui-b"].map(user);
  for (const p of [author, a, b]) await profile(p);
  // 返信への返信への…（12 段）。数える・たたむは、祖先の並びをたどらず 1 回なめるだけにした（thread/[id].tsx）
  const root = await note(author, "長く続く会話の元", 900);
  let parent = root;
  for (let d = 1; d <= 12; d++) {
    parent = await publish(d % 2 ? a : b, {
      kind: 1,
      created_at: now() - 800 + d * 10,
      content: `続く返信 ${d} 段目`,
      tags: [["e", root.id, "", "root"], ...(parent.id === root.id ? [] : [["e", parent.id, "", "reply"]]), ["p", parent.pubkey]],
    });
  }
  const page = await open(me);
  await page.goto(`${BASE}/thread/${root.id}`);
  // 投稿のカードが大きくなったので（もちもち、10-77）、12 段は 1 画面に収まらない。下へ読み進めながら待つ
  const scrollThread = async (dy) => {
    await page.mouse.move(195, 500);
    await page.mouse.wheel(0, dy);
    await sleep(150);
  };
  await until(() => visible(page, "続く返信 1 段目"), "スレッドが出ない", 15_000);
  await until(async () => (await visible(page, "続く返信 12 段目")) || (await scrollThread(600), false), "12 段目の返信が出ない", 15_000);
  // 1 段目の下には 11 件、2 段目の下には 10 件
  for (const n of [11, 10, 1])
    await until(async () => (await page.getByRole("button", { name: `返信 ${n} 件をたたむ`, exact: true }).count()) > 0, `「返信 ${n} 件をたたむ」が出ない（数え方が合わない）`);
  // いちばん深い返信の左の線は、線の上限（6 本）まで
  const lines = await page.evaluate(() => {
    const el = [...document.querySelectorAll("div")].find((d) => d.textContent === "続く返信 12 段目" && d.children.length === 0);
    let row = el;
    while (row && !(parseFloat(getComputedStyle(row).paddingLeft) > 30)) row = row.parentElement;
    if (!row) return 0;
    return [...row.children].filter((ch) => getComputedStyle(ch).position === "absolute" && ch.getBoundingClientRect().width <= 3 && ch.getBoundingClientRect().height > 20).length;
  });
  if (lines !== 6) throw new Error(`12 段目の左の線が 6 本でない（${lines} 本）`);
  await scrollThread(-20_000);
  await page.getByRole("button", { name: "返信 10 件をたたむ", exact: true }).first().click();
  await page.mouse.move(2, 420);
  await until(async () => !(await visible(page, "続く返信 12 段目")), "2 段目をたたんでも、いちばん深い返信が隠れない");
  if (await visible(page, "続く返信 3 段目")) throw new Error("2 段目をたたんでも、すぐ下の返信が隠れない");
  if (!(await visible(page, "続く返信 2 段目"))) throw new Error("たたんだ返信そのものまで隠れた");
  await page.getByRole("button", { name: "10 件の返信を開く", exact: true }).first().click();
  await until(async () => (await visible(page, "続く返信 12 段目")) || (await scrollThread(600), false), "「＋10 件の返信」で開かない");

  // 写真 6 枚の投稿：全画面では、見ているページと前後 1 枚にだけ画像を置く（ほかは空き。めくると置き換わる）
  const files = ["icon-192.png", "icon-512.png", "icon-maskable-192.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon-48.png"];
  const photos = await note(author, `写真 6 枚 ${files.map((f) => `${BASE}/e2e/${f}`).join(" ")}`, 60);
  await page.goto(`${BASE}/thread/${photos.id}`);
  await page.getByLabel(/^画像 1\/6/).filter({ visible: true }).first().click();
  await until(() => visible(page, "1/6"), "全画面にならない");
  const placed = () => page.getByRole("button", { name: "画像", exact: true }).count();
  await until(async () => (await placed()) === 2, "1 枚目を開いたのに、前後 1 枚より多く（または少なく）画像を置いている");
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ArrowRight");
    await sleep(350);
  }
  await until(() => visible(page, "4/6"), "← → でめくれない");
  await until(async () => (await placed()) === 3, "4 枚目で、前後 1 枚（3・4・5 枚目）だけに画像を置いていない");
  return page;
});

test("軽さ・リレー通信：認証の要る DM 用リレーがつなぎ直しても封筒を since なしで読み直さず（新しい DM は届く）、通知に足した種類（コメント・バッジ・出欠）は DM 用リレーに聞かない", async () => {
  // 前は認証できるたびに DM 用リレーの購読を作り直し（limit 500・since なし）、iPhone で裏から戻るたびに封筒 500 通を読み直していた。
  // 通知に足した種類（kind 1111・8・31925）は、送り先を NDK に任せて DM 用リレーにまで聞いていた
  const url = EXTRA_RELAY(3);
  let extra = await startRelay(portOf(url), { AUTH: "1" });
  /** u として認証してから、認証の要るリレーに送る */
  const sendAuthed = async (u, event) => {
    const ws = new WebSocket(url);
    const inbox = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    const wait = async (pred) => {
      for (let i = 0; i < 200; i++) {
        const k = inbox.findIndex(pred);
        if (k >= 0) return inbox.splice(k, 1)[0];
        await sleep(25);
      }
      throw new Error("認証の要るリレーが返事をしない");
    };
    try {
      const [, challenge] = await wait((m) => m[0] === "AUTH");
      const auth = finalizeEvent({ kind: 22242, created_at: now(), content: "", tags: [["relay", url], ["challenge", challenge]] }, u.sk);
      ws.send(JSON.stringify(["AUTH", auth]));
      await wait((m) => m[0] === "OK" && m[1] === auth.id);
      ws.send(JSON.stringify(["EVENT", event]));
      const ok = await wait((m) => m[0] === "OK" && m[1] === event.id);
      if (!ok[2]) throw new Error(`認証の要るリレーが受け取らない：${ok[3]}`);
    } finally {
      ws.close();
    }
  };
  try {
    const me = user("e2e-light-authdm-me");
    const friend = user("e2e-light-authdm-friend");
    await profile(friend);
    await dmRelays(me, [url]);
    const page = await open(me);
    const dmReqs = async () => ((await statsAt(url)).recent ?? []).filter((r) => r.filters.some((f) => f.kinds?.includes(1059)));
    await until(async () => (await dmReqs()).length > 0, "認証の要る DM 用リレーで、認証のあとに DM を聞かない", 20_000);
    // 認証のあとの作り直し（5 秒に 1 回まで）が起きるなら、起きるまで待つ
    await sleep(6000);
    const shapes = (await statsAt(url)).shapes ?? {};
    const extraAsked = Object.keys(shapes).filter((k) => /kinds\[1111/.test(k));
    if (extraAsked.length > 0) throw new Error(`DM 用リレーに、通知に足した種類の REQ を送った：${extraAsked.join(" / ")}`);
    extra.kill();
    await sleep(1500);
    extra = await startRelay(portOf(url), { AUTH: "1" });
    await until(async () => (await dmReqs()).length > 0, "つなぎ直した認証の要る DM 用リレーに、認証のあと DM を聞き直さない", 30_000);
    await sleep(8000);
    const after = await dmReqs();
    if (process.env.E2E_TRACE) log(`      つなぎ直したあとの DM の REQ：${JSON.stringify(after.map((r) => r.filters))}`);
    const full = after.filter((r) => r.filters.some((f) => f.kinds?.includes(1059) && f.since === undefined));
    if (full.length > 0) throw new Error(`つなぎ直した認証の要る DM 用リレーで、封筒を since なしで読み直した（${full.length} 個）`);
    if (after.length > 4) throw new Error(`つなぎ直した認証の要る DM 用リレーに、DM の REQ を ${after.length} 個送った`);
    // つなぎ直したあとに届いた DM（時刻を散らした封筒）も読める
    await sendAuthed(friend, wrapAt(friend, me.pk, "つなぎ直した認証の要るリレーに届いた DM", now(), now() - 36 * 3600));
    await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
    await until(() => visible(page, "e2e-light-authdm-friend"), "つなぎ直したあとに認証の要る DM 用リレーへ届いた DM が出ない", 20_000);
    return page;
  } finally {
    extra.kill();
  }
});

test("バッジ：バッジの画面に絵・名前・説明・作った人・もらった人（作った人の贈りものだけ）・飾っている人の数が出て、もらった人はその場で飾れる。プロフィール・投稿の naddr・通知から開ける", async () => {
  const me = user("e2e-bdg2-me");
  const issuer = user("e2e-bdg2-issuer");
  const friend = user("e2e-bdg2-friend");
  const faker = user("e2e-bdg2-faker");
  const stranger = user("e2e-bdg2-stranger");
  for (const u of [me, issuer, friend, faker, stranger]) await profile(u);
  const coord = `30009:${issuer.pk}:e2e-bdg2`;
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "e2e-bdg2"], ["name", "丘の上の見張り番"], ["description", "最初にのろしを上げた人"]] });
  const award = await publish(issuer, { kind: 8, content: "", tags: [["a", coord], ["p", me.pk], ["p", friend.pk]] });
  // 作った人でない人が「贈った」ことにしたもの（偽物）。それを飾っている人も数えない
  const fake = await publish(faker, { kind: 8, content: "", tags: [["a", coord], ["p", stranger.pk]] });
  await publish(friend, { kind: 10008, content: "", tags: [["a", coord], ["e", award.id]] });
  await publish(stranger, { kind: 10008, content: "", tags: [["a", coord], ["e", fake.id]] });
  const naddr = nip19.naddrEncode({ kind: 30009, pubkey: issuer.pk, identifier: "e2e-bdg2" });
  const post = await note(friend, `バッジをもらいました nostr:${naddr}`, 30);

  const page = await open(me);
  await goInApp(page, `/badge/${naddr}`);
  await until(() => visible(page, "最初にのろしを上げた人"), "バッジの画面に説明が出ない", 15_000);
  await until(() => visible(page, `${issuer.name} が作ったバッジ`), "バッジの画面に作った人が出ない", 15_000);
  await until(async () => (await page.getByLabel("もらった人 2 人").count()) > 0, "もらった人が 2 人と出ない（偽の贈りものを数えた？）", 15_000);
  await until(async () => (await page.getByLabel("飾っている人 1 人").count()) > 0, "飾っている人の数が 1 と出ない（偽の贈りものを飾った人を数えた？）", 15_000);
  if (await visible(page, stranger.name)) throw new Error("作った人でない人の贈りものをもらった人が、一覧に出た");
  await until(() => visible(page, friend.name), "もらった人の一覧に名前が出ない", 15_000);

  // その場で飾る（10008 と 30008 の両方に、a と e の組で）
  const hasPair = (e) => {
    if (!e) return false;
    const i = e.tags.findIndex((t) => t[0] === "a" && t[1] === coord);
    return i >= 0 && e.tags[i + 1]?.[0] === "e" && e.tags[i + 1][1] === award.id;
  };
  await until(async () => (await page.getByLabel("プロフィールに飾る").filter({ visible: true }).count()) > 0, "もらったバッジに「プロフィールに飾る」が出ない", 15_000);
  await page.getByLabel("プロフィールに飾る").filter({ visible: true }).first().click();
  await until(async () => hasPair(await latestOwn(me, 10008)), "飾ったバッジが kind 10008 に書かれない", 20_000);
  await until(async () => {
    const legacy = await latestOwn(me, 30008);
    return hasPair(legacy) && legacy.tags.find((t) => t[0] === "d")?.[1] === "profile_badges";
  }, "飾ったバッジが古い kind 30008 に書かれない", 20_000);
  await until(async () => (await page.getByLabel("プロフィールから外す").filter({ visible: true }).count()) > 0, "飾ったあと「外す」にならない", 15_000);

  // プロフィールのバッジを押すと、バッジの画面
  await goInApp(page, `/user/${me.pk}`);
  await until(async () => (await page.getByLabel("バッジ：丘の上の見張り番").filter({ visible: true }).count()) > 0, "プロフィールにバッジが出ない", 15_000);
  await page.getByLabel("バッジ：丘の上の見張り番").filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("もらった人 2 人").filter({ visible: true }).count()) > 0, "プロフィールのバッジから、バッジの画面が開かない", 15_000);

  // その人のバッジの一覧
  await goInApp(page, `/user-badges/${me.pk}`);
  await until(() => visible(page, "プロフィールに飾っている 1 個"), "その人のバッジの一覧が出ない", 15_000);

  // 投稿の中の naddr は、バッジのカード（押すとバッジの画面）
  await goInApp(page, `/thread/${post.id}`);
  await until(async () => (await page.getByLabel("バッジ「丘の上の見張り番」を開く").filter({ visible: true }).count()) > 0, "投稿の中の naddr がバッジのカードにならない", 15_000);
  await page.getByLabel("バッジ「丘の上の見張り番」を開く").filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("飾っている人 1 人").filter({ visible: true }).count()) > 0, "カードからバッジの画面が開かない", 15_000);

  // 通知（もらった）から、バッジの画面
  await goInApp(page, "/alerts");
  await until(() => visible(page, "がバッジを贈りました"), "バッジ（kind 8）が通知に出ない", 15_000);
  await page.getByText("がバッジを贈りました").filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("もらった人 2 人").filter({ visible: true }).count()) > 0, "通知からバッジの画面が開かない", 15_000);
  return page;
});

test("バッジ：まとめの画面で、もらったものをその場で飾る・並べ替える・外す・隠す、作ったものを直す（同じ d・ほかのタグは残す）、贈ったものを取り消す（kind 5）、フォローの人のバッジをさがす", async () => {
  const me = user("e2e-bdg3-me");
  const issuer = user("e2e-bdg3-issuer");
  const friend = user("e2e-bdg3-friend");
  for (const u of [me, issuer, friend]) await profile(u);
  await contacts(me, [friend]);
  const coords = {};
  const awards = {};
  for (const [d, name, ago] of [
    ["b1", "一番星", 300],
    ["b2", "二番星", 200],
    ["b3", "いたずら", 100],
  ]) {
    coords[d] = `30009:${issuer.pk}:${d}`;
    await publish(issuer, { kind: 30009, created_at: now() - 600, content: "", tags: [["d", d], ["name", name]] });
    awards[d] = await publish(issuer, { kind: 8, created_at: now() - ago, content: "", tags: [["a", coords[d]], ["p", me.pk]] });
  }
  // さがす：フォローの人が作ったもの・もらったもの
  await publish(friend, { kind: 30009, content: "", tags: [["d", "fr-made"], ["name", "友だちの手作り"]] });
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "fr-got"], ["name", "友だちの勲章"]] });
  await publish(issuer, { kind: 8, content: "", tags: [["a", `30009:${issuer.pk}:fr-got`], ["p", friend.pk]] });
  // ほかのクライアントで作った自分のバッジ（Noroshi の知らないタグつき）
  await publish(me, {
    kind: 30009,
    created_at: now() - 3600,
    content: "",
    tags: [["d", "mine-1"], ["name", "古い名前"], ["description", "古い説明"], ["image", `${BASE}/e2e/icon-192.png`, "192x192"], ["t", "noroshi"]],
  });

  const page = await open(me);
  await goInApp(page, "/badges");
  const order = (e) => (e?.tags ?? []).filter((t) => t[0] === "a").map((t) => t[1]);
  await until(async () => (await page.getByLabel("一番星 を飾る").count()) > 0, "もらったバッジに「飾る」が出ない", 15_000);
  if ((await page.getByLabel(/^バッジ：いたずら（新しい）/).count()) === 0) throw new Error("新しくもらったバッジに NEW が付かない");
  await page.getByLabel("一番星 を飾る").click();
  await until(async () => order(await latestOwn(me, 10008)).join(",") === coords.b1, "飾ったバッジが kind 10008 に書かれない", 20_000);
  await until(async () => (await page.getByLabel("二番星 を飾る").count()) > 0 && (await page.getByLabel("一番星 を外す").count()) > 0, "飾ったあと「外す」にならない", 15_000);
  await page.getByLabel("二番星 を飾る").click();
  await until(async () => order(await latestOwn(me, 10008)).join(",") === `${coords.b1},${coords.b2}`, "2 つ目が後ろに足されない", 20_000);
  await until(async () => (await page.getByLabel("二番星 を上へ").count()) > 0 && (await page.getByLabel("二番星 を上へ").isEnabled()), "並べ替えのボタンが出ない", 15_000);
  await page.getByLabel("二番星 を上へ").click();
  await until(async () => order(await latestOwn(me, 10008)).join(",") === `${coords.b2},${coords.b1}`, "上へで並びが変わらない（10008）", 20_000);
  await until(async () => order(await latestOwn(me, 30008)).join(",") === `${coords.b2},${coords.b1}`, "上へで並びが変わらない（古い 30008）", 20_000);
  await until(async () => (await page.getByLabel("一番星 を外す").count()) > 0 && (await page.getByLabel("一番星 を外す").isEnabled()), "「外す」が押せない", 15_000);
  await page.getByLabel("一番星 を外す").click();
  await until(async () => order(await latestOwn(me, 10008)).join(",") === coords.b2, "外したバッジが残る", 20_000);
  // 隠す（端末の中だけ）
  await until(async () => (await page.getByLabel("いたずら を一覧から隠す").count()) > 0 && (await page.getByLabel("いたずら を一覧から隠す").isEnabled()), "「隠す」が出ない", 15_000);
  await page.getByLabel("いたずら を一覧から隠す").click();
  await until(async () => (await page.getByLabel(/^バッジ：いたずら/).count()) === 0, "隠したバッジが一覧に残る", 10_000);
  await page.getByText("隠したバッジ（1）を見る").click();
  await until(async () => (await page.getByLabel("いたずら を一覧に戻す").count()) > 0, "隠したバッジを見られない", 10_000);

  // 作った：直す（同じ d で出し直し、知らないタグ・絵は残す）
  await page.getByRole("tab", { name: "作った" }).click();
  await until(async () => (await page.getByLabel("「古い名前」を直す").count()) > 0, "作ったバッジが一覧に出ない", 15_000);
  await page.getByLabel("「古い名前」を直す").click();
  await page.getByLabel("バッジの名前").fill("新しい名前");
  await page.getByText("この内容で直す", { exact: true }).click();
  await until(
    async () => {
      const defs = (await query({ kinds: [30009], authors: [me.pk], "#d": ["mine-1"] })).sort((a, b) => b.created_at - a.created_at);
      const e = defs[0];
      const v = (k) => e?.tags.find((t) => t[0] === k)?.[1];
      return v("name") === "新しい名前" && v("description") === "古い説明" && v("image") === `${BASE}/e2e/icon-192.png` && v("t") === "noroshi";
    },
    "直したバッジ（kind 30009）が、同じ d で、ほかのタグを残して出し直されない",
    20_000,
  );
  // 贈る → 贈った → 取り消す
  await until(async () => (await page.getByLabel("「新しい名前」を贈る").count()) > 0, "直した名前が一覧に出ない", 15_000);
  await page.getByLabel("「新しい名前」を贈る").click();
  await page.getByLabel("贈る人の npub").fill(nip19.npubEncode(friend.pk));
  await page.getByLabel("npub の人に贈る").click();
  await until(async () => (await query({ kinds: [8], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === friend.pk)), "バッジを贈れない（kind 8）", 15_000);
  const given = (await query({ kinds: [8], authors: [me.pk] }))[0];
  await page.getByRole("tab", { name: "贈った" }).click();
  const revoke = () => page.getByLabel("「新しい名前」の贈りもの（1 人）を取り消す");
  await until(async () => (await revoke().count()) > 0, "贈ったものが「贈った」に出ない", 15_000);
  await revoke().click();
  await until(
    async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === given.id) && e.tags.some((t) => t[0] === "k" && t[1] === "8")),
    "取り消し（kind 5 の e と k=8）が出ない",
    15_000,
  );
  await until(async () => (await revoke().count()) === 0, "取り消したものが「贈った」に残る", 10_000);

  // さがす：フォローの人が作ったもの・もらったもの
  await page.getByRole("tab", { name: "さがす" }).click();
  await until(() => visible(page, "友だちの手作り"), "フォローの人が作ったバッジが出ない", 15_000);
  await until(() => visible(page, "友だちの勲章"), "フォローの人がもらったバッジが出ない", 15_000);
  if (await visible(page, "新しい名前")) throw new Error("取り消した贈りものが「さがす」に出た");
  return page;
});

test("軽さ・署名：ホームの投稿は見えている行の分だけ署名を確かめ、さかのぼって出した偽物もそこで隠す", async () => {
  // 前は、ホームの購読に届いた投稿（リレーごとに 50 件）を NDK が全部確かめていた（iPhone の Hermes では 1 件 10ms ほど）。
  // いまは出すときに、見えている行とその下 5 行だけを確かめる（verifyShown.ts）
  const me = user("e2e-lazysig-me");
  const friend = user("e2e-lazysig-friend");
  await profile(friend);
  // 1 ページ（50 件）ぶん：本物 48 件と、いちばん上・下のほうに偽物を 1 つずつ（リレーを切るのは 3 つからなので、2 つにしておく）
  for (let i = 0; i < 48; i++) await note(friend, `確かめの投稿 ${String(i).padStart(2, "0")}`, 600 + i * 60);
  await sendRaw(forge(friend, { kind: 1, created_at: now() - 300, content: "上の偽物の投稿" }));
  await sendRaw(forge(friend, { kind: 1, created_at: now() - 600 - 44 * 60 - 30, content: "下の偽物の投稿" }));
  await contacts(me, [friend]);
  const page = await open(me);
  await until(() => visible(page, "確かめの投稿 00"), "ホームに投稿が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "上の偽物の投稿")) throw new Error("見えている偽の署名の投稿が隠れない");
  // 重さの記録（10 秒ごと）で、確かめた数を数える。前はホームの 50 件を全部確かめていた
  await until(async () => (await page.evaluate(() => globalThis.__noroshiSamples?.() ?? [])).length > 0, "重さの記録がとれない", 15_000);
  const verifiedCount = async () =>
    (await page.evaluate(() => globalThis.__noroshiSamples?.() ?? [])).reduce((n, l) => n + Number(l.match(/署名 (\d+) 件/)?.[1] ?? 0), 0);
  const first = await verifiedCount();
  if (process.env.E2E_TRACE) log(`      開いて 10 秒ほどで確かめた署名：${first} 件`);
  if (first >= 35) throw new Error(`ホームに届いた投稿を全部確かめている（開いて 10 秒ほどで ${first} 件）`);
  // 下まで読み進めると、そこで確かめて、偽物は隠す（本物は出る）
  await page.mouse.move(195, 600);
  for (let i = 0; i < 40 && !(await visible(page, "確かめの投稿 47")); i++) {
    await page.mouse.wheel(0, 700);
    await sleep(300);
  }
  await until(() => visible(page, "確かめの投稿 47"), "下まで読み進められない", 15_000);
  await sleep(2500);
  if (!(await visible(page, "確かめの投稿 44"))) throw new Error("下のほうの本物の投稿が出ない");
  if (await visible(page, "下の偽物の投稿")) throw new Error("さかのぼって出した偽の署名の投稿が隠れない");
  return page;
});

// ─── 投稿のデザインと色のテーマ（2026-11-02） ───────────────

test("色と投稿の見た目：小さな iPhone の幅（375）でも、カードとリストのどちらでもスレッドのいちばん深い返信・ホームの投稿の「⋯」とスタンプがはみ出さない", async () => {
  const me = user("e2e-design-small");
  const friend = user("e2e-design-small-friend");
  const fans = [user("e2e-design-fan-1"), user("e2e-design-fan-2"), user("e2e-design-fan-3")];
  await profile(me);
  await profile(friend);
  await contacts(me, [friend]);
  const root = await note(friend, "デザインの小さな画面の確認", 120);
  let parent = root;
  for (let i = 1; i <= 4; i++) parent = await publish(i % 2 ? me : friend, { kind: 1, created_at: now() - 100 + i, content: `深い返信 ${i}`, tags: [["e", root.id, "", "root"], ["e", parent.id, "", "reply"], ["p", friend.pk]] });
  // いちばん深い返信に、いくつものスタンプと返信の数
  for (const [i, f] of fans.entries()) for (const c of ["🔥", "👏", "❤️", "😂"].slice(0, 2 + i)) await publish(f, { kind: 7, content: c, tags: [["e", parent.id], ["p", parent.pubkey]] });
  for (const [name, uiStyle, frame] of [
    ["カード", { post: "design", actions: "design" }, "post-frame-mochi"],
    ["リスト", { post: "simple", actions: "simple" }, "post-frame-flat"],
  ]) {
    const page = await open(me, { width: 375, height: 667, prefs: { uiStyle } });
    await goInApp(page, `/thread/${root.id}`);
    await until(() => visible(page, "深い返信 4"), `「${name}」：深い返信が出ない`, 15_000);
    await until(async () => (await page.getByLabel(/^🔥 3件/).count()) > 0, `「${name}」：深い返信のスタンプが出ない`, 15_000);
    const right = await page.evaluate(() => {
      const els = [...document.querySelectorAll('[aria-label="その他の操作"], [aria-label^="🔥 "], [aria-label^="😂 "]')];
      return Math.max(...els.map((e) => e.getBoundingClientRect().right));
    });
    if (right > 375) throw new Error(`「${name}」：スレッドの「⋯」かスタンプが画面の外にはみ出している（右端 ${Math.round(right)}）`);
    await goInApp(page, "/");
    await until(() => visible(page, "デザインの小さな画面の確認"), `「${name}」：ホームに投稿が出ない`, 15_000);
    const home = await page.evaluate((testId) => {
      const cards = [...document.querySelectorAll(`[data-testid="${testId}"]`)];
      const more = [...document.querySelectorAll('[aria-label="その他の操作"]')];
      const tabs = [...document.querySelectorAll('[role="tablist"]')];
      return { cards: cards.length, right: Math.max(0, ...cards.map((e) => e.getBoundingClientRect().right), ...more.map((e) => e.getBoundingClientRect().right), ...tabs.map((e) => e.getBoundingClientRect().right)) };
    }, frame);
    if (home.cards === 0) throw new Error(`「${name}」：ホームの投稿がその形にならない`);
    if (home.right > 375) throw new Error(`「${name}」：ホームの投稿の枠か「⋯」・下のメニューが画面の外にはみ出している（右端 ${Math.round(home.right)}）`);
    if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, `look-home-${frame}.png`) });
    if (page.errors.length > 0) throw new Error(`「${name}」：画面でエラー：${page.errors[0]}`);
    await page.context().close();
  }
  return null;
});

test("色と投稿の見た目：明るさを夜にすると夜の色になる。メインの色を選べる。前の版の見た目の設定・消した着せ替え・知らない値は捨てて「いつもの」に", async () => {
  const me = user("e2e-palette-me");
  const o = user("e2e-palette-other");
  await profile(o);
  await contacts(me, [o]);
  await note(o, "色の確認の投稿", 30);
  const tokens = (pg) =>
    pg.evaluate(() => {
      const root = document.querySelector('[style*="--page"]');
      const css = root ? getComputedStyle(root) : null;
      return { page: css?.getPropertyValue("--page").trim(), accent: css?.getPropertyValue("--accent").trim() };
    });
  const page = await open(me, { prefs: { themeMode: "light" } });
  // 初めは「いつもの」の昼（淡い紫の地と炎のオレンジ）
  await until(async () => (await tokens(page)).page === "241 238 245", "初めの色が「いつもの」の昼でない");
  if ((await tokens(page)).accent !== "255 122 47") throw new Error("メインの色が炎のオレンジにならない");
  await goInApp(page, "/look");
  // 夜にすると夜の色
  await page.getByRole("radio", { name: "明るさ：ダーク" }).click();
  await until(async () => (await tokens(page)).page === "15 12 28", "明るさをダークにしても、夜の色にならない");
  await page.getByRole("radio", { name: "明るさ：ライト" }).click();
  await until(async () => (await tokens(page)).page === "241 238 245", "ライトに戻しても、昼の色に戻らない");
  // メインの色を替えられる。炎に戻せる
  await page.getByRole("radio", { name: "メインの色：空" }).click();
  await until(async () => (await tokens(page)).accent === "47 140 240", "メインの色（空）が替わらない");
  await page.getByRole("radio", { name: "メインの色：炎" }).click();
  await until(async () => (await tokens(page)).accent === "255 122 47", "メインの色を炎に戻せない");
  if ((await page.getByRole("radio", { name: "メインの色：炎" }).getAttribute("aria-checked")) !== "true") throw new Error("炎を選んでも、選んだ印が付かない");
  await page.close();

  // 前の版の見た目の設定（色のテーマ・投稿の細かい選び方・消した着せ替えと線の太さ・画面ごとの見た目の区切り）と、知らない値は捨てる
  const broken = await open(user("e2e-palette-broken"), {
    prefs: {
      palette: "genesis",
      accent: "flame",
      themeMode: "purple",
      skin: "night",
      skinLine: 3,
      skinCard: "x",
      uiStyle: { homeTop: "design", tabBar: "design", dm: "design", alerts: "design", post: "simple", actions: "nope" },
      postFrame: "window",
      postLayout: "hologram",
      actionStyle: 3,
      reactionStyle: null,
      repostStyle: "nope",
    },
  });
  const t2 = await tokens(broken);
  if (t2.page !== "241 238 245" || t2.accent !== "255 122 47") throw new Error(`前の版・知らない色の設定が、「いつもの」に戻らない：${JSON.stringify(t2)}`);
  const saved = await broken.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state);
  for (const k of ["palette", "postFrame", "postLayout", "actionStyle", "reactionStyle", "repostStyle", "skinLine", "skinCard"]) if (saved[k] !== undefined) throw new Error(`前の版の見た目の設定（${k}）が保存に残っている`);
  if (saved.skin !== "classic") throw new Error(`消した着せ替え（夜のポップ）が「いつもの」に戻らない：${saved.skin}`);
  if (JSON.stringify(saved.uiStyle) !== JSON.stringify({ post: "simple", actions: "simple" })) throw new Error(`画面ごとの見た目の前の区切りが残っている：${JSON.stringify(saved.uiStyle)}`);
  if (saved.accent !== "theme") throw new Error(`前の初期値（炎）が、デザインの色に移らない：${saved.accent}`);
  await broken.close();
  // 自分で選んでいたメインの色はそのまま
  const custom = await open(user("e2e-palette-custom"), { prefs: { accent: "sky" } });
  await until(async () => (await tokens(custom)).accent === "47 140 240", "自分で選んでいたメインの色が変わった");
  return custom;
});

test("ホームのフィード：English のタブを足すと、英語の投稿だけが並ぶ（日本語・スペイン語は出さない）", async () => {
  const me = user("e2e-feed-en-me");
  const other = user("e2e-feed-en-other");
  await profile(other);
  await note(other, "This is my English feed check about the weather today and it is sunny", 30);
  await note(other, "これは英語のフィードに出てはいけない日本語の投稿です", 20);
  await note(other, "Hola amigos, esto es una prueba de la fila para el idioma", 10);
  const page = await open(me);
  if ((await page.getByRole("tab", { name: "English", exact: true }).count()) > 0) throw new Error("日本語の画面で、初めから English のタブが出ている");
  await page.getByLabel("フィードを足す・並べ替える").click();
  await page.getByLabel("English をホームに足す").click();
  await page.goto(BASE);
  await page.getByRole("tab", { name: "English", exact: true }).click();
  await until(() => visible(page, /^This is my English feed check/), "English のタブに英語の投稿が出ない", 15_000);
  if (await visible(page, "これは英語のフィードに出てはいけない日本語の投稿です")) throw new Error("English のタブに日本語の投稿が出ている");
  if (await visible(page, /^Hola amigos, esto es una prueba/)) throw new Error("English のタブにスペイン語の投稿が出ている");
  return page;
});

test("ホームのフィード：ハッシュタグを打ってタブに足すと、そのタグの投稿だけが並ぶ。空白の入ったタグは断る", async () => {
  const me = user("e2e-feed-tag-me");
  const other = user("e2e-feed-tag-other");
  await profile(other);
  await publish(other, { kind: 1, created_at: now() - 20, content: "タグのタブの確認 #E2eTagTab", tags: [["t", "e2etagtab"]] });
  await publish(other, { kind: 1, created_at: now() - 10, content: "ほかのタグの投稿 #e2eothertag", tags: [["t", "e2eothertag"]] });
  const page = await open(me);
  await page.getByLabel("フィードを足す・並べ替える").click();
  const field = page.getByLabel("足すハッシュタグ");
  await field.fill("bad tag");
  await page.getByLabel("ハッシュタグのタブを足す").click();
  await until(() => visible(page, "空白や記号は使えません"), "空白の入ったタグを断らない");
  await field.fill("#E2eTagTab");
  await page.getByLabel("ハッシュタグのタブを足す").click();
  await until(async () => (await page.getByLabel("#E2eTagTab をホームから外す").count()) > 0, "足したタグが「ホームに出している」に並ばない");
  // 同じタグ（大文字・小文字だけ違う）は足さない
  await field.fill("e2etagtab");
  await page.getByLabel("ハッシュタグのタブを足す").click();
  await until(() => visible(page, "#e2etagtab はもう足してあります"), "同じタグを 2 つ足せてしまう");
  await page.goto(BASE);
  await page.getByRole("tab", { name: "#E2eTagTab", exact: true }).click();
  await until(() => visible(page, /^タグのタブの確認/), "タグのタブに、そのタグの投稿が出ない", 15_000);
  if (await visible(page, /^ほかのタグの投稿/)) throw new Error("タグのタブに、ほかのタグの投稿が出ている");
  // 外すとタブも消える
  await page.getByLabel("フィードを足す・並べ替える").click();
  await page.getByLabel("#E2eTagTab をホームから外す").click();
  await page.goto(BASE);
  await until(async () => (await page.getByRole("tab", { name: "#E2eTagTab", exact: true }).count()) === 0, "外したタグのタブが残る");
  return page;
});

test("ホームのフィード：英語の画面では、はじめのタブが Following・Highlights・English・Plaza になる（日本語の代わりに English）", async () => {
  const me = user("e2e-feed-en-ui");
  const page = await open(me, { locale: "en-US" });
  for (const name of ["Following", "Highlights", "English", "Plaza"])
    await until(async () => (await page.getByRole("tab", { name, exact: true }).count()) > 0, `英語の画面に「${name}」のタブがない`, 15_000);
  if ((await page.getByRole("tab", { name: "日本語", exact: true }).count()) > 0) throw new Error("英語の画面のはじめのタブに「日本語」が出ている");
  // 足す画面も同じ並び（English を外せる・言葉のタブはその言葉の名前で並ぶ）
  await page.getByLabel("Add or reorder feeds").click();
  await until(async () => (await page.getByLabel("Remove English from Home").count()) > 0, "足す画面に English が並ばない");
  // ほかの言葉のフィードは、はじめはたたんである
  await page.getByRole("button", { name: /^Other language feeds/ }).click();
  await until(async () => (await page.getByLabel("Add 中文 to Home").count()) > 0, "足す画面に「中文」がない");
  return page;
});

// ── フェーズ 1（便利機能）の前半：自分へのメモ・聴いている曲・写真の投稿を画像のタブに・薪をくべる（docs/roadmap.md）

test("自分へのメモ：DM の一覧の上から開け、自分宛ての DM（NIP-17）として 1 通だけ送り、一覧に「自分へのメモ」として並ぶ。開き直しても読める", async () => {
  const me = user("e2e-memo-me");
  await profile(me);
  await publish(me, { kind: 10050, tags: [["relay", RELAY]] });
  const page = await open(me);
  await goInApp(page, "/dm");
  const entry = page.getByRole("link", { name: "自分へのメモを開く" }).filter({ visible: true }).first();
  await until(async () => (await entry.count()) > 0, "DM の一覧に「自分へのメモ」の入り口がない", 15_000);
  await entry.click();
  await until(async () => (await page.getByLabel("メッセージ", { exact: true }).filter({ visible: true }).count()) > 0, "自分へのメモの画面が開かない", 10_000);
  if (!(await visible(page, "自分へのメモ"))) throw new Error("会話の名前が「自分へのメモ」になっていない");
  await page.getByLabel("メッセージ", { exact: true }).fill("牛乳を買う https://example.com/memo");
  await page.getByLabel("送信", { exact: true }).click();
  // 自分宛ての封筒は 1 つだけ（相手宛てと自分宛ての控えで 2 つ送らない）
  await until(async () => (await rumorsFor(me, (r) => r.kind === 14 && r.content.startsWith("牛乳を買う"))).length > 0, "自分宛てのメモが届かない", 20_000);
  await sleep(1500);
  const wraps = await query({ kinds: [1059], "#p": [me.pk] });
  if (wraps.length !== 1) throw new Error(`自分宛ての封筒が 1 つでない（${wraps.length}）`);
  const [rumor] = await rumorsFor(me, (r) => r.kind === 14);
  if (rumor.pubkey !== me.pk || !rumor.tags.some((t) => t[0] === "p" && t[1] === me.pk)) throw new Error("メモの宛先が自分でない");
  // 吹き出しは 1 つ（届いた自分の封筒で、2 つにならない）
  await sleep(1000);
  const bubbles = await page.getByText("牛乳を買う", { exact: false }).filter({ visible: true }).count();
  if (bubbles !== 1) throw new Error(`メモの吹き出しが 1 つでない（${bubbles}）`);
  // 一覧：「自分へのメモ」の会話として並び、上の入り口は出さない
  await goInApp(page, "/dm");
  await until(() => visible(page, "自分へのメモ"), "一覧に「自分へのメモ」の会話が並ばない", 10_000);
  await sleep(500);
  if ((await page.getByRole("link", { name: "自分へのメモを開く" }).filter({ visible: true }).count()) > 0) throw new Error("メモを書いたあとも、上の入り口が出ている");
  // 開き直しても読める
  await page.goto(`${BASE}/dm/${me.pk}`);
  await until(() => visible(page, "牛乳を買う"), "開き直すと、メモが読めない", 20_000);
  // 遊び機能でオフにすると、入り口を出さない（メモのない別のアカウントで）
  const other = user("e2e-memo-off");
  await profile(other);
  const page2 = await open(other);
  await page2.evaluate(() => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: { selfMemo: false }, fxOff: false, modes: {} }, version: 1 })));
  await page2.goto(`${BASE}/dm`);
  await sleep(2500);
  if ((await page2.getByRole("link", { name: "自分へのメモを開く" }).filter({ visible: true }).count()) > 0) throw new Error("オフにしたのに、自分へのメモの入り口が出る");
  return page;
});

test("聴いている曲（NIP-38 の music）：上げるとリレーに届き（15 分で消える・リンクは https だけ）、人のプロフィールに出る。期限切れ・オフのときは出さない", async () => {
  const me = user("e2e-music-me");
  const friend = user("e2e-music-friend");
  const stale = user("e2e-music-stale");
  await Promise.all([profile(me), profile(friend), profile(stale)]);
  await contacts(me, [friend, stale]);
  await publish(friend, { kind: 30315, content: "Blue Train – John Coltrane", tags: [["d", "music"], ["r", "https://example.com/blue-train"], ["expiration", String(now() + 600)]] });
  // 期限の切れた曲・https でないリンク
  await publish(stale, { kind: 30315, content: "きのうの曲", created_at: now() - 7200, tags: [["d", "music"], ["expiration", String(now() - 3600)]] });
  const page = await open(me);
  await goInApp(page, `/user/${friend.pk}`);
  const chip = page.getByLabel("聴いている曲：Blue Train – John Coltrane").filter({ visible: true }).first();
  await until(async () => (await chip.count()) > 0, "人のプロフィールに、聴いている曲が出ない", 15_000);
  if ((await chip.getAttribute("role")) !== "link") throw new Error("リンクのある曲が、押せる形になっていない");
  await goInApp(page, `/user/${stale.pk}`);
  await sleep(2000);
  if (await visible(page, "きのうの曲")) throw new Error("期限の切れた曲を出している");

  // 自分の曲を上げる
  await goInApp(page, "/");
  await page.getByLabel("空に合図を上げる").click();
  await page.getByLabel("聴いている曲の名前").fill("So What – Miles Davis");
  // https でないリンクでは上げられない
  await page.getByLabel("曲のリンク", { exact: true }).fill("javascript:alert(1)");
  await until(() => visible(page, "リンクは https:// で始まるものだけです"), "https でないリンクを断っていない");
  await page.getByLabel("曲のリンク", { exact: true }).fill("https://example.com/so-what");
  await page.getByRole("button", { name: "聴いている曲を上げる" }).click();
  let ev;
  await until(async () => !!(ev = (await query({ kinds: [30315], authors: [me.pk], "#d": ["music"] }))[0]), "聴いている曲がリレーに届かない", 15_000);
  if (ev.content !== "So What – Miles Davis") throw new Error(`曲の名前が違う（${ev.content}）`);
  const exp = Number(ev.tags.find((t) => t[0] === "expiration")?.[1]);
  if (!(exp > now() + 600 && exp <= now() + 15 * 60 + 5)) throw new Error(`曲の合図の期限が 15 分でない（あと ${exp - now()} 秒）`);
  if (ev.tags.find((t) => t[0] === "r")?.[1] !== "https://example.com/so-what") throw new Error("曲のリンク（r タグ）が付いていない");
  // ふつうの合図（general）は書き換えない
  if ((await query({ kinds: [30315], authors: [me.pk], "#d": ["general"] })).length > 0) throw new Error("曲を上げたら、ふつうの合図まで書いた");
  // 下ろせる
  await page.getByLabel("空に合図を上げる").click();
  await page.getByText("曲を下ろす：So What – Miles Davis", { exact: true }).click();
  await until(async () => (await query({ kinds: [30315], authors: [me.pk], "#d": ["music"] }))[0]?.content === "", "曲を下ろせない", 15_000);

  // 遊び機能でオフにすると、人の曲も出さない
  await page.evaluate(() => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: { musicStatus: false }, fxOff: false, modes: {} }, version: 1 })));
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "e2e-music-friend"), "プロフィールが出ない", 15_000);
  await sleep(2000);
  if (await visible(page, "Blue Train – John Coltrane")) throw new Error("オフにしたのに、聴いている曲が出る");
  return page;
});

test("プロフィールの画像のタブに、写真の投稿（NIP-68 kind 20）も並ぶ。Kemuri（24 時間で消える写真）は、画像のタブにも投稿の一覧にも並べない", async () => {
  const me = user("e2e-grid-me");
  const friend = user("e2e-grid-friend");
  await Promise.all([profile(me), profile(friend)]);
  const png = fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png"));
  const put = (salt) => {
    const body = Buffer.concat([png, Buffer.from(salt)]);
    const hash = bytesToHex(sha256(body));
    blobs.set(hash, body);
    return { url: `${BASE}/blossom/${hash}.png`, hash };
  };
  const a = put("a");
  const b = put("b");
  const c = put("c");
  await publish(friend, { kind: 1, content: `ふつうの投稿の写真 ${a.url}`, tags: [["imeta", `url ${a.url}`, "m image/png", `x ${a.hash}`]] });
  await publish(friend, { kind: 20, content: "写真として出した投稿", tags: [["title", "写真として出した投稿"], ["imeta", `url ${b.url}`, "m image/png", `x ${b.hash}`]] });
  await publish(friend, { kind: 20, content: "これは Kemuri", tags: [["t", "noroshi-story"], ["expiration", String(now() + 3600)], ["imeta", `url ${c.url}`, "m image/png", `x ${c.hash}`]] });
  const page = await open(me);
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, "ふつうの投稿の写真"), "プロフィールに投稿が出ない", 15_000);
  // 投稿の一覧：写真の投稿は並ぶ・Kemuri は並ばない
  await until(() => visible(page, "写真として出した投稿"), "投稿の一覧に、写真の投稿（kind 20）が並ばない", 10_000);
  if (await visible(page, "これは Kemuri")) throw new Error("投稿の一覧に Kemuri が並んでいる");
  await page.getByRole("tab", { name: "画像", exact: true }).last().click();
  await until(async () => (await page.getByLabel(/^画像 \d+。タップで拡大/).filter({ visible: true }).count()) === 2, `画像のタブの写真が 2 枚でない（kind 1 と kind 20 で 2 枚のはず）`, 15_000);
  return page;
});

test("薪をくべる：ブックマークできたら小さな火が上がる（外したとき・遊び機能でオフのときは上げない）", async () => {
  const me = user("e2e-fire-me");
  const friend = user("e2e-fire-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "薪にする投稿", 30);
  const page = await open(me);
  await until(() => visible(page, "薪にする投稿"), "投稿が出ない", 15_000);
  await page.evaluate(() => (window.__noroshiFx = []));
  await noteMenuItem(page, "ブックマーク");
  await until(async () => (await page.evaluate(() => window.__noroshiFx.join())) === "fire", "ブックマークしても、火の演出を出していない", 10_000);
  await until(async () => (await query({ kinds: [10003], authors: [me.pk] })).length > 0, "ブックマークがリレーに届かない", 15_000);
  // 外すときは上げない
  await page.evaluate(() => (window.__noroshiFx = []));
  await sleep(4200);
  await noteMenuItem(page, "ブックマークを外す");
  await until(() => visible(page, "ブックマークを外しました"), "ブックマークを外せない", 10_000);
  if ((await page.evaluate(() => window.__noroshiFx.length)) > 0) throw new Error("ブックマークを外したのに、火の演出を出した");
  // オフにすると上げない
  await page.evaluate(() => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: { bookmarkFire: false }, fxOff: false, modes: {} }, version: 1 })));
  await page.goto(BASE);
  await until(() => visible(page, "薪にする投稿"), "投稿が出ない", 15_000);
  await page.evaluate(() => (window.__noroshiFx = []));
  await noteMenuItem(page, "ブックマーク");
  await until(() => visible(page, "ブックマークしました"), "ブックマークできない", 10_000);
  if ((await page.evaluate(() => window.__noroshiFx.length)) > 0) throw new Error("オフにしたのに、火の演出を出した");
  return page;
});

// ── フェーズ 1（便利機能）の後半：ショート動画の画面・ブックマークのフォルダ（どちらも遊び機能。初期オフ）

/** 遊び機能をオンにして開き直す（設定は端末ごとの置き場 noroshi.play.v1） */
async function turnOnPlay(page, on) {
  await page.evaluate((v) => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: v, fxOff: false, modes: {} }, version: 1 })), on);
  await page.goto(BASE);
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
}

test("ショート動画（遊び機能・初期オン）：オフにするとメニューから消え、オンならメニューに出て、フォローの人の縦の短い動画だけを 1 本ずつ縦にめくって見られる。見えている 1 本だけ再生する", async () => {
  const me = user("e2e-shorts-me");
  const friend = user("e2e-shorts-friend");
  const muted = user("e2e-shorts-muted");
  await Promise.all([profile(me), profile(friend), profile(muted)]);
  await contacts(me, [friend, muted]);
  const clip = `${BASE}/e2e-media/clip.webm`;
  const thumb = `${BASE}/e2e/icon-192.png`;
  await publish(friend, { kind: 22, created_at: now() - 300, content: "一本目の縦の動画", tags: [["title", "丘の朝"], ["imeta", `url ${clip}`, "m video/webm", "dim 90x160", `image ${thumb}`]] });
  await publish(friend, { kind: 34236, created_at: now() - 200, content: "二本目の縦の動画", tags: [["d", "s2"], ["title", "丘の夜"], ["imeta", `url ${clip}?2`, "m video/webm", "dim 90x160", `image ${thumb}`]] });
  // 横の動画・ミュートした人の動画は並べない
  await publish(friend, { kind: 21, created_at: now() - 100, content: "横の動画", tags: [["title", "横の動画"], ["imeta", `url ${clip}?3`, "m video/webm", "dim 160x90"]] });
  await publish(muted, { kind: 22, created_at: now() - 50, content: "ミュートした人の動画", tags: [["imeta", `url ${clip}?4`, "m video/webm", "dim 90x160"]] });
  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  // オフにすると：メニューに出ない・画面を開いても読み込まない
  await turnOnPlay(page, { shorts: false });
  await goInApp(page, "/me");
  await until(async () => (await page.getByLabel("機能をさがす").filter({ visible: true }).count()) > 0, "メニューが開かない", 15_000);
  if ((await page.getByRole("button", { name: /^ショート動画/ }).filter({ visible: true }).count()) > 0) throw new Error("オフなのに、メニューにショート動画がある");
  await goInApp(page, "/shorts");
  await until(() => visible(page, "ショート動画はいまは使えません"), "オフのとき、わけを出していない", 10_000);

  await turnOnPlay(page, { shorts: true });
  await goInApp(page, "/me");
  const item = page.getByRole("button", { name: /^ショート動画/ }).filter({ visible: true }).first();
  await until(async () => (await item.count()) > 0, "オンにしても、メニューにショート動画が出ない", 15_000);
  await item.click();
  // 新しい順に 2 本（横の動画・ミュートした人のものは入らない）
  await until(async () => (await page.getByTestId("shorts-position").filter({ visible: true }).first().innerText().catch(() => "")) === "1 / 2", "縦の短い動画が 2 本並ばない", 20_000);
  await until(() => visible(page, "丘の夜"), "1 本目（新しいほう）の題が出ない");
  await until(() => visible(page, "e2e-shorts-friend"), "動画を上げた人の名前が出ない", 10_000);
  // 動画は枠いっぱいに出る（元の小さな大きさのまま、左上に出ない）
  await until(async () => ((await page.locator("video").first().boundingBox())?.width ?? 0) > 300, `動画が枠いっぱいに広がっていない（幅 ${(await page.locator("video").first().boundingBox())?.width}）`, 10_000);
  // 再生するのは、見えている 1 本だけ
  await until(async () => (await page.locator("video").count()) === 1, `再生の部品が 1 つでない（${await page.locator("video").count()}）`, 10_000);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "shorts.png") });
  // 縦にめくると次の動画
  await page.mouse.move(195, 420);
  await page.mouse.wheel(0, 900);
  await until(async () => (await page.getByTestId("shorts-position").filter({ visible: true }).first().innerText()) === "2 / 2", "縦にめくっても、次の動画に進まない", 10_000);
  await until(async () => (await page.locator("video").count()) === 1, "めくったあと、再生の部品が 1 つでない", 10_000);
  // いいねを押すと、その動画の投稿にリアクションが付く
  await page.getByRole("button", { name: /^いいね 0件$/ }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk] })).length === 1, "ショート動画のいいねが届かない", 15_000);
  // 閉じると、もとの画面に戻る
  await page.getByRole("button", { name: "ショート動画を閉じる" }).click();
  await until(async () => (await page.getByTestId("shorts-position").filter({ visible: true }).count()) === 0, "閉じても、ショート動画の画面が残る", 10_000);
  return page;
});

test("ブックマークのフォルダ（遊び機能・初期オフ）：投稿の「⋯」からフォルダを作って入れ（NIP-51 kind 30003）、ブックマークの画面でフォルダごとに見られる。外す・消すもできる", async () => {
  const me = user("e2e-folder-me");
  const friend = user("e2e-folder-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const a = await note(friend, "レシピの投稿", 60);
  await note(friend, "ふつうの投稿", 30);
  const page = await open(me);
  await until(() => visible(page, "レシピの投稿"), "投稿が出ない", 15_000);
  // 初期オフ：メニューにフォルダの行がない
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await sleep(500);
  if (await visible(page, "フォルダに入れる…")) throw new Error("オフなのに、メニューに「フォルダに入れる…」がある");
  await page.keyboard.press("Escape");

  await turnOnPlay(page, { bookmarkFolders: true });
  await until(() => visible(page, "レシピの投稿"), "投稿が出ない", 15_000);
  const row = page.getByLabel("その他の操作").filter({ visible: true });
  // 「レシピの投稿」（古いほう＝下の行）の「⋯」
  await row.nth(1).click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("フォルダに入れる…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel("新しいフォルダの名前").fill("レシピ");
  await page.getByRole("button", { name: "作って入れる" }).click();
  let set;
  await until(async () => !!(set = (await query({ kinds: [30003], authors: [me.pk] }))[0]), "フォルダ（kind 30003）がリレーに届かない", 20_000);
  if (set.tags.find((t) => t[0] === "title")?.[1] !== "レシピ") throw new Error("フォルダの名前（title）が違う");
  if (!/^noroshi-folder-[0-9a-f]{12}$/.test(set.tags.find((t) => t[0] === "d")?.[1] ?? "")) throw new Error("フォルダの d タグの形が違う");
  if (!set.tags.some((t) => t[0] === "e" && t[1] === a.id)) throw new Error("作ったフォルダに、投稿が入っていない");
  // ふだんのブックマーク（kind 10003）は書き換えない
  if ((await query({ kinds: [10003], authors: [me.pk] })).length > 0) throw new Error("フォルダに入れたら、ふだんのブックマークまで書いた");

  // ブックマークの画面：フォルダの札が出て、選ぶとその中身だけ
  await goInApp(page, "/saved");
  const tab = page.getByRole("tab", { name: "レシピ（1 件）" }).filter({ visible: true }).first();
  await until(async () => (await tab.count()) > 0, "ブックマークの画面に、フォルダの札が出ない", 15_000);
  // 「すべて」にも、フォルダに入れた投稿が並ぶ
  await until(() => visible(page, "レシピの投稿"), "「すべて」に、フォルダに入れた投稿が並ばない", 15_000);
  await tab.click();
  await until(() => visible(page, "レシピの投稿"), "フォルダを選んでも、中の投稿が出ない", 15_000);
  if (await visible(page, "ふつうの投稿")) throw new Error("フォルダに入れていない投稿が出ている");

  // 外す：もう一度メニューから
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("フォルダに入れる…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("「レシピ」から外す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await query({ kinds: [30003], authors: [me.pk] }))[0]?.tags.some((t) => t[0] === "e"), "フォルダから外せない", 20_000);
  await until(() => visible(page, "このフォルダは空です"), "空のフォルダの案内が出ない", 10_000);
  // 消す（確かめが出る）：削除の依頼（kind 5）が届く
  await page.getByRole("button", { name: "フォルダ「レシピ」を消す" }).click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1].startsWith(`30003:${me.pk}:noroshi-folder-`))), "フォルダの削除の依頼（kind 5）が届かない", 20_000);
  if (!page.dialogs.some((d) => d.includes("「レシピ」を消しますか"))) throw new Error("フォルダを消す前に、確かめが出ていない");
  await until(async () => (await page.getByRole("tab", { name: /^レシピ/ }).filter({ visible: true }).count()) === 0, "消したフォルダの札が残っている", 10_000);
  return page;
});

// ── フェーズ 0（基盤）：遊び機能のフラグ・演出レイヤー・外部データ・端末内の統計（docs/roadmap.md）

/** 画面に出ている演出の粒の数 */
const fxParticles = (page) => page.getByTestId("fx-particle").count();
const playSwitch = (page, name) => page.getByRole("switch", { name, exact: true }).filter({ visible: true }).first();
const isOn = async (loc) => (await loc.getAttribute("aria-checked")) === "true";

/** ブックマークして、薪をくべる火（遊び機能 bookmarkFire・初期オン）を上げる。演出の層を確かめるのに使う */
async function bookmarkForFx(page, text) {
  await until(() => visible(page, text), `「${text}」が出ない`, 15_000);
  const rows = page.locator('[data-testid^="post-frame-"]').filter({ hasText: text }).filter({ visible: true });
  await rows.first().getByLabel("その他の操作").first().click();
  await page.getByText("ブックマーク", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ブックマークしました"), "ブックマークできない", 10_000);
}

test("音と演出：設定の一覧から開け、遊び機能のスイッチ・演出をためす・この端末の記録は出さない。演出の粒は上限までで押せない層に出て終わると消え、演出オフでは出さず、開き直しても残る", async () => {
  const me = user("e2e-play-me");
  const friend = user("e2e-play-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "演出にする投稿 1", 60);
  await note(friend, "演出にする投稿 2", 30);
  const page = await open(me, { width: 375, height: 667 });
  await goInApp(page, "/settings");
  const row = page.getByRole("button", { name: "音と演出の設定", exact: true }).filter({ visible: true }).first();
  await until(async () => (await row.count()) > 0, "設定の一覧に「音と演出」がない", 15_000);
  if ((await page.getByRole("button", { name: "音・演出・遊びの設定", exact: true }).count()) > 0) throw new Error("設定の一覧に、前の名前「音・演出・遊び」が残っている");
  await row.click();
  await until(() => playSwitch(page, "演出を出す").isVisible(), "音と演出の画面が開かない", 15_000);
  if (!(await isOn(playSwitch(page, "演出を出す")))) throw new Error("「演出を出す」がはじめからオンでない");
  if (!(await isOn(playSwitch(page, "効果音")))) throw new Error("「効果音」がはじめからオンでない");
  // 遊び機能の一覧は出さない（2026-11-25 本人の「遊び場の項目は全て削除」）
  for (const text of ["酔っ払いガード", "演出をためす", "この端末の記録", "遊び機能"]) {
    if (await visible(page, text)) throw new Error(`音と演出の画面に「${text}」が残っている`);
  }
  // 花火・流れ星は遊び機能でなく、ふつうの演出の設定なので残す
  for (const text of ["Zap で空に花火", "新しいブロックで流れ星"]) if (!(await visible(page, text))) throw new Error(`音と演出の画面に「${text}」がない`);
  if ((await page.locator('[data-testid^="play-group-"]').count()) > 0) throw new Error("遊び機能のまとまりが残っている");
  if ((await page.getByTestId("play-local-stats").count()) > 0) throw new Error("この端末の記録のカードが残っている");
  // 小さな iPhone の幅からはみ出さない
  const over = await page.evaluate(() => [...document.querySelectorAll('[role="switch"], [role="button"]')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.right > 375.5).length);
  if (over > 0) throw new Error(`音と演出の画面に、幅からはみ出すものがある（${over} 個）`);

  // 演出（ブックマークの火）：粒が出る（上限まで）・押せない層の上・記録に残る・音も鳴らす・終わると層ごと消える
  await goInApp(page, "/");
  await page.evaluate(() => {
    window.__noroshiFx = [];
    window.__noroshiSound = [];
  });
  await bookmarkForFx(page, "演出にする投稿 2");
  await until(async () => (await fxParticles(page)) > 0, "火の粒が出ない");
  const count = await fxParticles(page);
  if (count > 36) throw new Error(`粒が多すぎる（${count}）`);
  const blocked = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="fx-layer"]')).pointerEvents);
  if (blocked !== "none") throw new Error(`演出の層が押せてしまう（pointer-events: ${blocked}）`);
  const log1 = await page.evaluate(() => window.__noroshiFx);
  if (log1.join() !== "fire") throw new Error(`出した演出の記録が違う（${log1}）`);
  await until(async () => (await page.getByTestId("fx-layer").count()) === 0, "演出が終わっても、層が残っている", 8000);

  // 演出オフ：粒は出さない。開き直しても残り、設定の一覧の行に「演出オフ」と出る
  await goInApp(page, "/settings?section=play");
  await until(() => playSwitch(page, "演出を出す").isVisible(), "音と演出の画面が開かない", 15_000);
  await playSwitch(page, "演出を出す").click();
  await until(async () => !(await isOn(playSwitch(page, "演出を出す"))), "「演出を出す」がオフにならない");
  await page.reload();
  await until(() => playSwitch(page, "演出を出す").isVisible(), "開き直すと、音と演出の画面が出ない", 20_000);
  if (await isOn(playSwitch(page, "演出を出す"))) throw new Error("開き直すと「演出を出す」がオンに戻っている");
  await goInApp(page, "/settings");
  await until(async () => /演出オフ/.test(await page.getByRole("button", { name: "音と演出の設定", exact: true }).filter({ visible: true }).first().innerText().catch(() => "")), "設定の一覧に「演出オフ」が出ない", 15_000);
  await goInApp(page, "/");
  await page.evaluate(() => (window.__noroshiFx = []));
  await bookmarkForFx(page, "演出にする投稿 1");
  await sleep(600);
  if ((await fxParticles(page)) > 0) throw new Error("演出オフなのに、粒が出た");
  if ((await page.evaluate(() => window.__noroshiFx.length)) > 0) throw new Error("演出オフなのに、演出を出したことになっている");
  return page;
});

test("遊び機能：端末の「視差効果を減らす」がオンなら、演出の粒を出さない", async () => {
  const me = user("e2e-play-reduced");
  const friend = user("e2e-play-reduced-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "視差の投稿", 30);
  const page = await open(me, { reducedMotion: "reduce" });
  await bookmarkForFx(page, "視差の投稿");
  await sleep(600);
  if ((await fxParticles(page)) > 0) throw new Error("視差効果を減らすがオンなのに、火の粒が出た");
  // 頼まれた演出は、すぐ終わったことにする（あとで設定を戻したときに、古い演出が動き出さない）
  if ((await page.getByTestId("fx-layer").count()) > 0) throw new Error("視差効果を減らすがオンなのに、演出の層がある");
  return page;
});

test("遊び機能：保存してあった値が壊れていても・知らない機能があっても、落ちずに初期値で開く", async () => {
  const me = user("e2e-play-broken");
  await profile(me);
  const ctxPrefs = { skin: "pop" };
  const page = await open(me, { prefs: ctxPrefs });
  await page.evaluate(() => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: { goneFeature: true, zapFireworks: "x" }, fxOff: "yes", modes: { follow: 3, "": "bbs", ok: "bbs" } }, version: 1 })));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  // 知らない表示モード（bbs）を覚えていても、ホームはタイムラインのまま（モードの札は出ない）
  if ((await page.getByRole("radiogroup", { name: "表示モード" }).count()) > 0) throw new Error("選べるモードが 1 つなのに、モードの札が出ている");
  await goInApp(page, "/settings?section=play");
  await until(() => playSwitch(page, "演出を出す").isVisible(), "音と演出の画面が開かない", 15_000);
  if (!(await isOn(playSwitch(page, "演出を出す")))) throw new Error("壊れた値（fxOff が文字）で、演出オフになった");
  return page;
});

test("外部データ：流れ星がオフなら mempool.space に問い合わせず、オンならブロック高を読んで、新しいブロックで流れ星を順番待ちに入れる（取れなくても落ちない）", async () => {
  const me = user("e2e-chain-me");
  await profile(me);
  // オフ：どこにも問い合わせない
  const off = await open(me, { prefs: { blockMeteors: false } });
  const offCalls = [];
  await off.route("https://mempool.space/**", (route) => (offCalls.push(route.request().url()), route.abort()));
  await off.reload();
  await off.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await sleep(2500);
  if (offCalls.length > 0) throw new Error(`流れ星がオフなのに、mempool.space に問い合わせた（${offCalls[0]}）`);
  await off.context().close();

  // オン：はじめは取れない（500）→ 落ちない。次に 976,300 → 976,301 で流れ星
  const page = await open(me, { width: 1280, height: 800, clock: true });
  let height = null;
  const calls = [];
  await page.route("https://mempool.space/**", (route) => {
    calls.push(route.request().url());
    if (!route.request().url().endsWith("/api/blocks/tip/height") || height === null) return route.fulfill({ status: 500, body: "x" });
    return route.fulfill({ status: 200, contentType: "text/plain", headers: { "access-control-allow-origin": "*" }, body: String(height) });
  });
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await until(async () => calls.some((u) => u.endsWith("/api/blocks/tip/height")), "流れ星がオンなのに、ブロック高を読みに行かない", 10_000);
  // 使っていないもの（価格・ブロックの一覧）は読まない
  if (calls.some((u) => /prices|v1\/blocks|historical/.test(u))) throw new Error(`使っていない外部データまで読んでいる（${calls.find((u) => /prices|v1\/blocks|historical/.test(u))}）`);
  height = 976300;
  await page.clock.fastForward(61_000);
  // 広い画面の右の列に、ブロック高が出る
  await until(() => visible(page, "976,300"), "読んだブロック高が、右の列に出ない", 10_000);
  // 最初に読んだ高さでは流さない
  const before = await page.evaluate(() => document.body.innerText.includes("ブロック 976,300"));
  if (before) throw new Error("最初に読んだ高さで、流れ星を流した");
  height = 976301;
  await page.clock.fastForward(61_000);
  await until(() => visible(page, "976,301"), "新しいブロック高が出ない", 10_000);
  return page;
});

test("端末内の統計：自分の投稿と、開いているあいだに届いた反応を数える。昔の通知は数えず、同じものは 2 回数えず、開き直しても残る（設定には出さない。端末の記録だけを見る）", async () => {
  const me = user("e2e-stats-me");
  const fan = user("e2e-stats-fan");
  await zapProfile(me);
  await profile(fan);
  // 開く前からある投稿と、それへの昔のいいね（記録を始める前のもの。数えない）
  const old = await note(me, "きのうの投稿", 7200);
  await publish(fan, { kind: 7, content: "+", created_at: now() - 3600, tags: [["e", old.id], ["p", me.pk]] });
  const page = await open(me);
  // 端末に置いた記録（lib/localStats.ts、noroshi.stats.<公開鍵>）を全部の日で足す
  const totals = async () =>
    page.evaluate((pk) => {
      const raw = localStorage.getItem(`noroshi.stats.${pk}`);
      const days = raw ? JSON.parse(raw).days ?? {} : {};
      const sum = { posts: 0, reactions: 0, satsIn: 0 };
      for (const d of Object.values(days)) {
        sum.posts += d.posts ?? 0;
        sum.reactions += (d.reactions ?? 0) + (d.replies ?? 0);
        sum.satsIn += d.satsIn ?? 0;
      }
      return sum;
    }, me.pk);
  await sleep(3000);
  const start = await totals();
  if (start.posts !== 0 || start.reactions !== 0) throw new Error(`はじめから数が入っている（投稿 ${start.posts}・反応 ${start.reactions}）`);

  // 投稿する → 投稿 1
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("統計に数える投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "統計に数える投稿"), "投稿がリレーに届かない", 15_000);
  const mine = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === "統計に数える投稿");
  // いいね・返信・Zap が届く
  await publish(fan, { kind: 7, content: "🔥", tags: [["e", mine.id], ["p", me.pk]] });
  await publish(fan, { kind: 1, content: "いいですね", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "", tags: [["p", me.pk], ["e", mine.id], ["amount", "21000"]] }, fan.sk);
  await publish(ZAPPER, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(21)], ["description", JSON.stringify(request)]] });
  await until(async () => (await totals()).posts === 1, "投稿を数えていない", 15_000);
  await until(async () => (await totals()).reactions === 2, "いいねと返信を数えていない（2 になるはず）", 15_000);
  await until(async () => (await totals()).satsIn === 21, "もらった Zap を数えていない", 15_000);

  // 開き直す：通知がもう一度届いても、2 回数えない。数は残る
  await sleep(1600);
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await sleep(4000);
  const after = await totals();
  if (after.posts !== 1) throw new Error(`開き直すと、投稿の数が変わった（${after.posts}）`);
  if (after.reactions !== 2) throw new Error(`開き直すと、反応の数が変わった（${after.reactions}。同じ通知を 2 回数えたか、消えた）`);
  if (after.satsIn !== 21) throw new Error(`開き直すと、Zap の数が変わった（${after.satsIn}）`);
  return page;
});

// ─── 外の人に配ったあとの点検（2026-11-12）：DM・リンク・送信の取り消し ─────────────────

test("DM の守り：知らない人・ミュートした人が宛先に友だちを足した「グループ」にしても受信箱に入れず、宛先に自分のいないグループは読まず、細工した名前のスタンプで会話が壊れない", async () => {
  const me = user("e2e-dmguard-me");
  const friend = user("e2e-dmguard-friend");
  const stranger = user("e2e-dmguard-stranger");
  const harasser = user("e2e-dmguard-harasser");
  const bystander = user("e2e-dmguard-bystander");
  for (const u of [me, friend, stranger, harasser, bystander]) await profile(u);
  await contacts(me, [friend]);
  await contacts(friend, [me]);
  const groupFrom = (from, content, to) =>
    sendRaw(nip59.wrapEvent({ kind: 14, created_at: now(), content, tags: [...to.map((u) => ["p", u.pk]), ["subject", "にせの会"]] }, from.sk, me.pk));
  // 知らない人：宛先に自分の友だちを足して「グループ」にする（友だちには何も届かない）
  await groupFrom(stranger, "にせのグループへようこそ", [me, friend]);
  // ミュートした人：同じやり方
  await groupFrom(harasser, "ミュートしたのに届く", [me, friend]);
  // 宛先（p タグ）に自分がいない「グループ」を、自分宛ての封筒に入れる
  await groupFrom(stranger, "宛先に自分がいない", [friend, bystander]);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "友だちからの DM です"));
  // スタンプだけのメッセージの名前を、オブジェクトの持ちもの（constructor）にする
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() + 1, content: ":constructor:", tags: [["p", me.pk], ["emoji", "a", "https://example.com/a.png"]] }, friend.sk, me.pk));
  const page = await open(me, { prefs: { mutedPubkeys: [harasser.pk] } });
  await goInApp(page, "/dm");
  await until(() => visible(page, /e2e-dmguard-friend/), "友だちの DM が出ない", 20_000);
  await until(() => visible(page, "リクエスト 1"), "知らない人の「グループ」がリクエストに分かれない（受信箱に入っている）", 20_000);
  for (const text of ["にせのグループへようこそ", "ミュートしたのに届く", "宛先に自分がいない"]) {
    if (await visible(page, text)) throw new Error(`受信箱に出ている：${text}`);
  }
  await page.getByRole("tab", { name: /知らない人からのリクエスト 1 件/ }).click();
  await until(() => visible(page, "にせのグループへようこそ"), "リクエストを開いても、知らない人のグループが出ない");
  if (await visible(page, "ミュートしたのに届く")) throw new Error("ミュートした人の「グループ」がリクエストに出ている");
  if (await visible(page, "宛先に自分がいない")) throw new Error("宛先に自分のいないグループを読んでいる");
  // 細工した名前のスタンプ：画像にせず、文のまま出す（前は URL の代わりに関数を画像の部品に渡していた）
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "友だちからの DM です"), "友だちとの会話が開かない", 15_000);
  await until(() => visible(page, ":constructor:"), "「:constructor:」が文として出ない（画像の部品に関数を渡している）");
  return page;
});

test("DM：でたらめな封筒（開けない kind 1059）を送られても、「読めませんでした」に残さない（鍵が手元にあるとき）", async () => {
  const friend = user("e2e-junk-friend");
  await profile(friend);
  const page = await openFresh();
  const pk = await createAccount(page, "e2e-junk-me");
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  // 自分宛ての封筒はだれでも作れる。中身は暗号文ではない
  for (let i = 0; i < 3; i++) await sendRaw(finalizeEvent({ kind: 1059, created_at: now() - i, tags: [["p", pk]], content: `これは封筒ではありません ${i}` }, generateSecretKey()));
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: pk }, "本物の DM"));
  await goInApp(page, "/dm");
  await until(() => visible(page, "本物の DM"), "本物の DM が出ない", 20_000);
  await sleep(2000);
  if (await visible(page, /メッセージを読めませんでした/)) throw new Error("でたらめな封筒が「読めませんでした」に残っている");
  return page;
});

test("投稿：画像の説明（ALT）に秘密鍵が入っていたら送らない（imeta タグで公開されるところだった）", async () => {
  const me = user("e2e-altsec-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("説明に鍵を貼ってしまった写真");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "選んだ写真が下に並ばない");
  await page.getByLabel("添付 1 に説明を付ける").click();
  await page.getByLabel("画像の説明").fill(`控え ${nip19.nsecEncode(generateSecretKey())}`);
  await page.getByText("説明を付ける").click();
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => page.dialogs.some((d) => /秘密鍵/.test(d)), "説明に秘密鍵が入っているのに、止めない");
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("秘密鍵の入った説明つきの投稿が上がった");
  // 打った文は残っている
  if (!(await page.locator("textarea").first().inputValue()).includes("説明に鍵を貼ってしまった写真")) throw new Error("止めたときに、打った文が消えた");
  return page;
});

test("リンクから開く画面：おすすめのフィード（DVM）は押すまで頼まない・投稿画面は text が 2 つあっても落ちない・Zap は投稿と別の人を書いても、その人を宛先にしない", async () => {
  const me = user("e2e-links-me");
  const other = user("e2e-links-other");
  await profile(me);
  await profile(other);
  const dvm = user("e2e-links-dvm");
  const page = await open(me);
  // リンクで開いただけでは、自分の鍵で署名した依頼（kind 5300）を出さない
  await page.goto(`${BASE}/dvm-feed/${dvm.pk}`);
  await until(() => visible(page, "このフィードを読み込みますか？"), "リンクから開いた DVM のフィードで、読み込むかを聞かない", 15_000);
  await sleep(2500);
  if ((await query({ kinds: [5300], authors: [me.pk] })).length > 0) throw new Error("リンクから開いただけで、DVM への依頼に署名して出している");
  await page.getByRole("button", { name: "読み込む" }).click();
  await until(async () => (await query({ kinds: [5300], authors: [me.pk] })).length > 0, "「読み込む」を押しても頼まない", 15_000);
  // text が 2 つ書かれたリンク（配列で届く）でも、投稿画面が開く
  await page.goto(`${BASE}/compose?text=a&text=b`);
  await until(() => composeBox(page).isVisible(), "text が 2 つあるリンクで、投稿画面が開かない", 15_000);
  // 投稿（読み込めないもの）と別の人の両方を書いたリンク：その人を宛先として出さない
  await page.goto(`${BASE}/zap?event=${"0".repeat(63)}1&pubkey=${other.pk}`);
  await sleep(2500);
  if (await visible(page, /e2e-links-other に/)) throw new Error("投稿への Zap のリンクで、リンクに書かれた別の人を宛先に出している");
  return page;
});

test("送信の取り消し：続けて 2 つ投稿しても 1 つ目の「取り消す」が残り、上げはじめたあとは「取り消す」を出さない（押しても何も起きないボタンを残さない）", async () => {
  const me = user("e2e-undo2-me");
  const page = await open(me, { prefs: { undoSend: true } });
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  const post = async (text) => {
    await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
    await page.locator("textarea").first().fill(text);
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  };
  await post("1 つ目（取り消す）");
  await until(() => page.getByRole("button", { name: "取り消す" }).first().isVisible(), "「取り消す」が出ない");
  await post("2 つ目（上げる）");
  await until(async () => (await page.getByRole("button", { name: "取り消す" }).count()) === 2, "2 つ目を投稿したら、1 つ目の「取り消す」が消えた");
  // 古いほうが先に並ぶ
  await page.getByRole("button", { name: "取り消す" }).first().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "2 つ目（上げる）"), "2 つ目が上がらない", 15_000);
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "1 つ目（取り消す）")) throw new Error("取り消した 1 つ目が上がった");
  // 上げはじめたあと（リレーの返事を待っているあいだ）：接続を黙らせて、返事を遅らせる
  await sleep(1500);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.locator("textarea").first().fill("3 つ目（黙った接続）");
  await blackhole();
  const pressed = Date.now();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => page.getByRole("button", { name: "取り消す" }).first().isVisible(), "3 つ目の「取り消す」が出ない");
  // 取り消しの時間（5 秒）が過ぎて、上げはじめた。リレーはまだ返事をしていない
  await sleep(Math.max(0, 6200 - (Date.now() - pressed)));
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "3 つ目（黙った接続）")) throw new Error("確かめる前に届いてしまった（接続を黙らせられていない）");
  if (!(await visible(page, /のろしを上げます/))) throw new Error("上げているあいだの知らせが出ていない");
  if ((await page.getByRole("button", { name: "取り消す" }).count()) > 0) throw new Error("上げはじめたあとも「取り消す」が残っている（押しても取り消せない）");
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "3 つ目（黙った接続）"), "黙った接続のあと、3 つ目が届かない", 25_000);
  return page;
});

test("はじめての人：投稿のないアカウントのマイページが読み込み中のままにならず、フォローがないときの「トレンドを見る」でホームがトレンドに替わる", async () => {
  const me = user("e2e-newbie-me");
  await profile(me);
  const page = await open(me);
  // 投稿が 1 件もない：前は、絞り込み（返信を除く）のためにさかのぼろうとして、ずっと読み込み中の影のままだった
  await goInApp(page, "/profile");
  await until(() => visible(page, "投稿はまだありません"), "投稿のないアカウントのマイページが、読み込み中のまま", 20_000);
  // さがす →「トレンドを見る」：ホームに出していないフィードでも、足してから切り替える（前は押しても何も起きなかった）
  await goInApp(page, "/search");
  await page.getByRole("button", { name: "トレンドを見る" }).click();
  await until(async () => (await page.getByRole("tab", { name: /トレンド/ }).count()) > 0, "「トレンドを見る」を押しても、ホームにトレンドが出ない", 15_000);
  if (await visible(page, "まだ誰もフォローしていません")) throw new Error("「トレンドを見る」を押したのに、フォローのフィード（まだ誰もフォローしていません）のまま");
  return page;
});

// 画面の見回り（確認ではない）：TOUR=フォルダ で、スマホの幅で主な画面を撮って残す。見た目を直すときに使う
// ─── もちもち・メニュー（2026-11-01） ───────────────

test("メニュー：まとまりごとの一覧カード（名前とひとことの説明）。さがす欄で絞り込め、いちばん下の札から安全の設定が開く", async () => {
  const me = user("e2e-menu-me");
  await profile(me);
  const page = await open(me);
  await goInApp(page, "/me");
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューの一覧が出ない", 15_000);
  for (const label of ["設定", "コミュニティ", "グループ", "チャンネル", "バッジ", "使い方", "安全（スパム対策）", "ホームのフィード", "アカウントの切り替え"])
    if ((await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) === 0) throw new Error(`メニューに「${label}」がない`);
  for (const label of ["おみくじ", "御朱印帳", "大喜利"]) if ((await page.getByRole("button", { name: label, exact: true }).count()) > 0) throw new Error(`外した「${label}」がメニューに残っている`);
  for (const text of ["公開：リレーごとの部屋に参加して話す", "テーマごとの掲示板（投稿と返信）", "公開：だれでもすぐ書けるおしゃべり"]) if (!(await visible(page, text))) throw new Error(`メニューの一覧に「${text}」の説明がない`);
  // さがす：打った言葉に合うものだけ
  await page.getByLabel("機能をさがす").fill("チャット");
  await until(async () => (await page.getByRole("button", { name: "グループ", exact: true }).filter({ visible: true }).count()) > 0, "さがしても、合う機能が残らない");
  if ((await page.getByRole("button", { name: "バッジ", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("さがしても、合わない機能が残っている");
  await page.getByLabel("機能をさがす").fill("ぜったいにない言葉");
  await until(() => visible(page, /に合う機能はありません/), "合う機能がないときのひとことが出ない");
  await page.getByLabel("機能をさがす").fill("");
  await page.getByRole("button", { name: "安全（スパム対策）", exact: true }).click();
  await until(() => visible(page, /籠城/), "いちばん下の札から安全の設定が開かない");
  return page;
});

test("動き：あとから届いた新しい投稿はふわっと浮かび上がって入り、開いたときの投稿は先頭の数件だけ動かす。プロフィールのアイコンはぽんっと出て、メニューのまとまりは順に出る", async () => {
  const me = user("e2e-enter-me");
  const o = user("e2e-enter-other");
  await profile(o);
  await contacts(me, [o]);
  for (let i = 0; i < 6; i++) await note(o, `はじめからある投稿 ${i}`, 60 + i * 60);
  const page = await open(me);
  await until(() => visible(page, "はじめからある投稿 5"), "投稿が出ない", 15_000);
  // 文のまわりの、CSS のアニメーションが付いた入れもの（Enter.web.tsx）
  const animated = (text) =>
    page.evaluate((t) => {
      const node = [...document.querySelectorAll("div")].find((d) => d.childElementCount === 0 && d.textContent === t) ?? [...document.querySelectorAll("*")].find((d) => d.textContent === t && d.childElementCount === 0);
      let el = node;
      while (el && el !== document.body) {
        if (getComputedStyle(el).animationName && getComputedStyle(el).animationName !== "none") return true;
        el = el.parentElement;
      }
      return false;
    }, text);
  // 初回の読み込みでは、先頭の数件（ENTRANCE.initialRows = 4）だけがふわっと出る。それより下の投稿は動かさない
  if (!(await animated("はじめからある投稿 0"))) throw new Error("初回の読み込みで、先頭の投稿がふわっと出ない");
  if (await animated("はじめからある投稿 5")) throw new Error("開いたときから出ている投稿が、先頭の数件より下まで動いている");
  // 開いて 4 秒たってから届いた新しい投稿は、ふわっと入る
  await sleep(4500);
  await note(o, "あとから届いた新しい投稿", 0);
  await until(() => visible(page, "あとから届いた新しい投稿"), "新しい投稿が出ない", 15_000);
  if (!(await animated("あとから届いた新しい投稿"))) throw new Error("新しく届いた投稿が、ふわっと入らない");
  // プロフィール：アイコンがぽんっと出る（アニメーションの付いた入れもの）
  await goInApp(page, `/user/${o.pk}`);
  await until(() => visible(page, o.name), "プロフィールが出ない", 15_000);
  const popped = await page.evaluate(() => [...document.querySelectorAll("*")].some((el) => /pop|scale\(0\.6/.test(getComputedStyle(el).animationName + "") || (getComputedStyle(el).animationName !== "none" && getComputedStyle(el).animationDuration === "0.48s")));
  if (!popped) throw new Error("プロフィールのアイコンが、ぽんっと出ない");
  // メニュー：まとまりのカードが上から順に出る（遅れの違うアニメーションがいくつもある）
  await goInApp(page, "/me");
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューが出ない", 15_000);
  const delays = await page.evaluate(() => new Set([...document.querySelectorAll("*")].filter((el) => getComputedStyle(el).animationName !== "none").map((el) => getComputedStyle(el).animationDelay)).size);
  if (delays < 3) throw new Error(`メニューのまとまりが順に出ていない（遅れの種類 ${delays}）`);
  return page;
});

test("動き：スレッドは開いたときに見えていた投稿を動かさず、あとから届いた返信だけを下からふわっと浮かべる。閲覧注意は押して開いたときだけ中身がふわっと出る", async () => {
  const me = user("e2e-thread-enter-me");
  const o = user("e2e-thread-enter-other");
  await profile(o);
  await contacts(me, [o]);
  const root = await publish(o, { kind: 1, created_at: now() - 400, content: "スレッドのはじまり" });
  await publish(o, { kind: 1, created_at: now() - 380, content: "はじめからある返信", tags: [["e", root.id, "", "root"], ["p", o.pk]] });
  await publish(o, { kind: 1, created_at: now() - 300, content: "閲覧注意のふわっとした中身", tags: [["content-warning", "ネタバレ"]] });
  // 開いたときに先頭の数件はふわっと出るので、閲覧注意の投稿はそれより下に置く
  for (let i = 0; i < 4; i++) await note(o, `うえの投稿 ${i}`, 30 + i * 10);
  const page = await open(me);
  // 見えている（画面の外・隠れた画面のものは数えない）文の、まわりの入れものに CSS のアニメーションが付いているか（Enter.web.tsx）
  const animated = (text) =>
    page.evaluate((t) => {
      const nodes = [...document.querySelectorAll("*")].filter((d) => d.childElementCount === 0 && d.textContent === t && d.getClientRects().length > 0);
      return nodes.some((node) => {
        for (let el = node; el && el !== document.body; el = el.parentElement) {
          const name = getComputedStyle(el).animationName;
          if (name && name !== "none") return true;
        }
        return false;
      });
    }, text);
  await until(() => visible(page, "スレッドのはじまり"), "投稿が出ない", 15_000);
  // 閲覧注意：押して開いたときだけ、中身がふわっと出る
  await page.getByLabel(/^閲覧注意：ネタバレ。タップで表示/).filter({ visible: true }).first().click();
  await until(() => visible(page, "閲覧注意のふわっとした中身"), "閲覧注意を開けない");
  if (!(await animated("閲覧注意のふわっとした中身"))) throw new Error("閲覧注意を開いても、中身がふわっと出ない");
  // スレッド：一覧から開いた投稿（もう見えていたもの）は動かさない
  await page.getByText("スレッドのはじまり", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("この投稿に返信する").filter({ visible: true }).count()) > 0, "スレッドが開かない", 10_000);
  if (await animated("スレッドのはじまり")) throw new Error("一覧から開いたスレッドの投稿まで動いている");
  // あとから届いた返信は、下から浮かび上がる
  await until(() => visible(page, "はじめからある返信"), "返信が出ない", 15_000);
  await until(() => animated("はじめからある返信"), "あとから届いた返信が、ふわっと入らない", 3000);
  await sleep(1800);
  await publish(o, { kind: 1, created_at: now(), content: "見ているあいだに届いた返信", tags: [["e", root.id, "", "root"], ["p", o.pk]] });
  await until(() => visible(page, "見ているあいだに届いた返信"), "見ているあいだの返信が出ない", 15_000);
  await until(() => animated("見ているあいだに届いた返信"), "見ているあいだに届いた返信が、ふわっと入らない", 3000);
  if (await animated("スレッドのはじまり")) throw new Error("返信が届いたら、開いた投稿まで動いた");
  return page;
});

test("投稿の速さ：押すとすぐ投稿の画面が閉じ、自分の投稿がホームのいちばん上に出る（送信の取り消しのあいだも）", async () => {
  const me = user("e2e-postspeed-me");
  const friend = user("e2e-postspeed-friend");
  await profile(me);
  await profile(friend);
  for (let i = 0; i < 5; i++) await note(friend, `友だちの投稿 ${i}`, 60 + i * 60);
  await contacts(me, [friend]);
  const page = await open(me, { prefs: { undoSend: true } });
  await until(() => visible(page, "友だちの投稿 0"), "ホームに投稿が出ない", 15_000);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("速さを計る自分の投稿");
  const pressed = Date.now();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await page.getByLabel("投稿の本文").count()) === 0, "押しても投稿の画面が閉じない", 10_000);
  const closed = Date.now() - pressed;
  await until(() => visible(page, "速さを計る自分の投稿"), "自分の投稿がホームに出ない", 15_000);
  const shown = Date.now() - pressed;
  if (process.env.E2E_TRACE) log(`      画面が閉じる ${closed}ms・ホームに出る ${shown}ms`);
  if (closed > 1500) throw new Error(`押してから投稿の画面が閉じるまでが長い（${closed}ms）`);
  // 送信の取り消しのあいだも、自分の投稿はすぐホームに出る（リレーに上げるのは待ってから）
  if (shown > 2500) throw new Error(`自分の投稿がホームに出るまでが長い（${shown}ms）`);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "速さを計る自分の投稿"), "リレーに届かない", 15_000);
  // 取り消すと、先に出しておいた投稿はホームから消え、リレーにも上がらない
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("取り消す自分の投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "取り消す自分の投稿"), "取り消す前の投稿がホームに出ない", 5000);
  await page.getByRole("button", { name: "取り消す" }).click();
  await until(async () => !(await visible(page, "取り消す自分の投稿")), "取り消した投稿がホームに残っている", 5000);
  // 待っているあいだにアプリが裏に回ったら（画面を消す・ほかのアプリへ）、待たずにすぐ上げる
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("裏に回してもすぐ上がる投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "裏に回してもすぐ上がる投稿"), "投稿がホームに出ない", 5000);
  const hidden = Date.now();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "裏に回してもすぐ上がる投稿"), "裏に回しても上がらない", 4000);
  if (Date.now() - hidden > 3000) throw new Error("裏に回してから上がるまでが長い");
  await sleep(6000);
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "取り消す自分の投稿")) throw new Error("取り消した投稿が上がった");
  return page;
});

test("投稿の手ざわり：自分の投稿は届くまで淡く出て、リレーに届いたら濃くなる（取り消したものは淡いまま消える）", async () => {
  const me = user("e2e-postdim-me");
  const friend = user("e2e-postdim-friend");
  await profile(me);
  await profile(friend);
  await note(friend, "友だちの淡さの投稿", 60);
  await contacts(me, [friend]);
  for (const uiStyle of [{ post: "design", actions: "design" }, { post: "simple", actions: "simple" }]) {
    const page = await open(me, { prefs: { undoSend: true, uiStyle } });
    await until(() => visible(page, "友だちの淡さの投稿"), "ホームに投稿が出ない", 15_000);
    // その文の行のまわりの淡さ（祖先の opacity を掛け合わせたもの）
    const opacityOf = (text) =>
      page.evaluate((tx) => {
        const el = [...document.querySelectorAll("div")].find((d) => d.childElementCount === 0 && d.textContent === tx);
        if (!el) return -1;
        let o = 1;
        for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
        return o;
      }, text);
    const body = `淡く出る自分の投稿 ${uiStyle.post}`;
    await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
    await page.getByLabel("投稿の本文").fill(body);
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
    await until(() => visible(page, body), "自分の投稿がホームに出ない", 5000);
    // 取り消しの時間（5 秒）のあいだは、まだリレーに上げていないので淡い
    await until(async () => (await opacityOf(body)) > 0 && (await opacityOf(body)) < 0.7, "届く前の自分の投稿が淡くない", 3000);
    if ((await opacityOf("友だちの淡さの投稿")) < 0.95) throw new Error("ほかの人の投稿まで淡くなった");
    await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === body), "リレーに届かない", 15_000);
    await until(async () => (await opacityOf(body)) > 0.95, "届いたあとも自分の投稿が淡いまま", 5000);
    if ((page.errors ?? []).length > 0) throw new Error(`画面でエラー：${page.errors[0]}`);
    await page.context().close();
  }
});

test("投稿の速さ（リモート署名）：署名アプリの返事が遅くても、押したらすぐ投稿の画面が閉じ、返事が来たら上がる", async () => {
  const me = user("e2e-fast-bunker");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri());
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  // 署名アプリが返事をするまで 3 秒かかる（Clave は通知で起きて署名する）
  bunker.delay.set("sign_event", 3000);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("署名アプリが遅くても待たない投稿");
  const pressed = Date.now();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await page.getByLabel("投稿の本文").count()) === 0, "押しても投稿の画面が閉じない", 10_000);
  const closed = Date.now() - pressed;
  if (closed > 1500) throw new Error(`署名アプリの返事を待って、投稿の画面が閉じない（${closed}ms）`);
  // 送っているあいだは知らせを出し、取り消せる
  await until(() => page.getByRole("button", { name: "取り消す" }).isVisible(), "送っているあいだの「取り消す」が出ない", 3000);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "署名アプリが遅くても待たない投稿"), "署名アプリの返事のあとに上がらない", 20_000);
  // 署名を待つあいだも、取り消しの時間に数える（押してから 5 秒と、署名の 3 秒を足して待たない）
  const up = Date.now() - pressed;
  if (process.env.E2E_TRACE) log(`      画面が閉じる ${closed}ms・リレーに上がる ${up}ms`);
  if (up > 7500) throw new Error(`署名を待ったあとに、さらに 5 秒待って上げている（${up}ms）`);
  bunker.close();
  return page;
});

test("写真：置いている途中でも投稿でき、置き終わったら写真つきで上がる。何枚か選ぶと、置くための署名は 1 回にまとめる", async () => {
  const me = user("e2e-fast-photo");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("置いている途中の写真");
  // 写真の置き場所の返事が遅い（大きな写真・遅い回線のまね）
  blossomDelayMs = 3000;
  const before = blobAuthIds.length;
  try {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
    await chooser.setFiles([path.join(ROOT, "assets/icon/icon-512.png"), path.join(ROOT, "scripts/e2e/fixtures/gps.jpg")]);
    await until(async () => (await page.getByLabel("添付 2 に説明を付ける").count()) > 0, "選んだ 2 枚が並ばない");
    if ((await page.getByLabel(/^添付 1（置いています）/).count()) === 0) throw new Error("確かめる前に置き終わってしまった（遅らせ方が足りない）");
    const pressed = Date.now();
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
    await until(async () => (await page.locator("textarea").count()) === 0, "置いている途中だと、押しても投稿の画面が閉じない", 10_000);
    const closed = Date.now() - pressed;
    if (closed > 1500) throw new Error(`写真が置き終わるまで、投稿の画面が閉じない（${closed}ms）`);
    let ev;
    await until(
      async () => {
        ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("置いている途中の写真"));
        return !!ev;
      },
      "置き終わったあとに、写真つきの投稿が上がらない",
      20_000,
    );
    const imetas = ev.tags.filter((t) => t[0] === "imeta");
    if (imetas.length !== 2) throw new Error(`写真が 2 枚とも付いていない（${imetas.length} 枚）`);
    for (const im of imetas) {
      const url = im.find((v) => v.startsWith("url "))?.slice(4);
      if (!url || !ev.content.includes(url)) throw new Error("本文の最後に写真の URL がない");
    }
  } finally {
    blossomDelayMs = 0;
  }
  const ids = blobAuthIds.slice(before);
  if (ids.length !== 2) throw new Error(`置いた写真の数が違う（${ids.length}）`);
  if (ids[0] !== ids[1]) throw new Error("2 枚の写真に別々の認可を使った（署名を 2 回頼んでいる）");
  // 置いているあいだに押したので、下書きは上がったら消える
  await page.goto(`${BASE}/drafts`);
  await sleep(800);
  if (await visible(page, "置いている途中の写真")) throw new Error("上がった投稿が下書きに残っている");
  return page;
});

test("写真：まとめた認可（x タグがいくつも）を受け取らないサーバーには、その写真だけの認可で置き直す", async () => {
  const me = user("e2e-onex-photo");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom-onex` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("古いサーバーに置く写真");
  const before = blobAuthIds.length;
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser.setFiles([path.join(ROOT, "assets/icon/icon-512.png"), path.join(ROOT, "scripts/e2e/fixtures/gps.jpg")]);
  await until(async () => (await page.getByLabel("添付 2 に説明を付ける").count()) > 0, "選んだ 2 枚が並ばない");
  await until(async () => (await page.getByLabel(/（置いています）|（置けませんでした）/).count()) === 0, "写真を置き終わらない（まとめた認可を断られたまま）", 15_000);
  const ids = blobAuthIds.slice(before);
  if (ids.length !== 2 || ids[0] === ids[1]) throw new Error("断られたあと、写真ごとの認可で置き直していない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.startsWith("古いサーバーに置く写真") && e.tags.filter((t) => t[0] === "imeta").length === 2), "写真つきの投稿が上がらない", 15_000);
  return page;
});

// ─── 癖になる動き（2026-11-02） ───────────────

/**
 * 始まった CSS のアニメーション（Flair.web.tsx・Enter.web.tsx）を記録する。短い動きも取りこぼさないよう、始まった瞬間に
 * キーフレームの中身・長さ・遅れ・中の文字を控える。開き直すと消えるので、画面は goInApp で移る
 */
async function watchAnims(page) {
  await page.evaluate(() => {
    window.__anims = [];
    const frames = (name) => {
      for (const sheet of document.styleSheets) {
        let rules;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        for (const r of rules) if (r.type === CSSRule.KEYFRAMES_RULE && r.name === name) return r.cssText;
      }
      return "";
    };
    document.addEventListener(
      "animationstart",
      (e) => {
        const el = e.target;
        const cs = getComputedStyle(el);
        window.__anims.push({
          frames: frames(e.animationName),
          ms: parseFloat(cs.animationDuration) * 1000,
          delay: cs.animationDelay,
          text: (el.textContent || "").slice(0, 80),
          testid: el.getAttribute?.("data-testid") || el.querySelector?.("[data-testid]")?.getAttribute("data-testid") || "",
        });
      },
      true,
    );
  });
}
const anims = (page) => page.evaluate(() => window.__anims ?? []);

test("癖になる動き：投稿の写真をダブルタップでいいね（押したところに大きなハート）。1 回の押しは少し待ってから全画面、付けたあとのダブルタップは取り消さない", async () => {
  const me = user("e2e-dbltap-me");
  const author = user("e2e-dbltap-author");
  await profile(author);
  const target = await note(author, `ダブルタップしてね ${BASE}/e2e/icon-512.png`, 60);
  const page = await open(me);
  await page.evaluate(() => (window.__noroshiFeel = []));
  await goInApp(page, `/thread/${target.id}`);
  const img = page.getByLabel(/^画像。タップで拡大/).filter({ visible: true }).first();
  await img.waitFor({ timeout: 15_000 });
  await sleep(1200);
  // 1 回の押し：2 回目を待ってから全画面を開く
  await img.click();
  // 全画面の上には、写真のファイルの名前が出る
  await until(() => visible(page, "icon-512.png"), "1 回押しても、全画面が開かない", 5000);
  await page.keyboard.press("Escape");
  await until(async () => !(await visible(page, "icon-512.png")), "全画面が閉じない", 5000);
  await sleep(500);
  // ダブルタップ：押したところにハートが出て、いいね（kind 7 の +）が届く。全画面は開かない
  const box = await img.boundingBox();
  await page.mouse.dblclick(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await until(async () => (await page.getByTestId("double-tap-heart").count()) > 0, "ダブルタップしても、ハートが出ない", 3000);
  const at = await page.getByTestId("double-tap-heart").first().boundingBox();
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-double-tap-heart.png") });
  const cx = at.x + at.width / 2;
  if (Math.abs(cx - (box.x + box.width * 0.3)) > 60) throw new Error(`ハートが押したところに出ない（押した x ${Math.round(box.x + box.width * 0.3)}・ハート ${Math.round(cx)}）`);
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).some((e) => e.content === "+"), "ダブルタップしても、いいねが届かない", 15_000);
  await sleep(600);
  if (await visible(page, "icon-512.png")) throw new Error("ダブルタップで全画面が開いた");
  if (!(await page.evaluate(() => window.__noroshiFeel.includes("pop")))) throw new Error("ダブルタップしたのに、押した瞬間の手ごたえがない");
  await until(async () => (await page.getByTestId("double-tap-heart").count()) === 0, "ハートが消えない", 3000);
  // もう一度ダブルタップ：ハートは出るが、取り消さない（2 つ目のいいね・削除の依頼は送らない）
  await page.mouse.dblclick(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await until(async () => (await page.getByTestId("double-tap-heart").count()) > 0, "2 回目のダブルタップでハートが出ない", 3000);
  await sleep(1500);
  if ((await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length !== 1) throw new Error("付けたあとのダブルタップで、いいねをもう 1 つ送った");
  if ((await query({ kinds: [5], authors: [me.pk] })).length > 0) throw new Error("付けたあとのダブルタップで、いいねを取り消した");
  // ゆっくりめのダブルタップ（押す 120ms・間 170ms・押す 130ms。離すから離すまでは 300ms）も、2 回目に触れたのが
  // 離してから 260ms のうちならダブルタップ（前は離すから離すまでで数え、全画面が開いて 2 回目がその上に届いていた）
  await until(async () => (await page.getByTestId("double-tap-heart").count()) === 0, "ハートが消えない", 3000);
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await sleep(120);
  await page.mouse.up();
  await sleep(170);
  await page.mouse.down();
  await sleep(130);
  await page.mouse.up();
  await until(async () => (await page.getByTestId("double-tap-heart").count()) > 0, "ゆっくりめのダブルタップでハートが出ない", 3000);
  await sleep(600);
  if (await visible(page, "icon-512.png")) throw new Error("ゆっくりめのダブルタップで全画面が開いた");
  return page;
});

test("癖になる動き：リポストでアイコンがくるっと回る・ブックマークの知らせにしおりと「見る」・長押しのあいだ投稿が沈んでメニューが開くとぽんと戻る", async () => {
  const me = user("e2e-fx-me");
  const author = user("e2e-fx-author");
  await profile(author);
  await contacts(me, [author]);
  const target = await note(author, "くるっと回してね", 60);
  const page = await open(me);
  await watchAnims(page);
  await until(() => visible(page, "くるっと回してね"), "投稿が出ない", 15_000);
  // リポスト：押した瞬間にアイコンがくるっと 1 回まわる（X と同じ）
  await page.getByLabel(/^リポスト \d+件/).filter({ visible: true }).first().click();
  await page.getByText("リポスト", { exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await anims(page)).some((a) => a.frames.includes("rotate(360deg)")), "リポストしても、アイコンが回らない", 3000);
  await until(async () => (await query({ kinds: [6], authors: [me.pk] })).length > 0, "リポストが届かない", 15_000);
  // ブックマーク：しおりの絵がぽんと出る知らせに「見る」。押すとブックマークの一覧
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("ブックマーク", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ブックマークしました"), "ブックマークの知らせが出ない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(0.6")), "知らせのしおりの絵が、ぽんと出ない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-bookmark-toast.png") });
  await page.getByRole("button", { name: "見る", exact: true }).click();
  await until(() => page.url().includes("/saved"), "「見る」でブックマークの一覧が開かない", 5000);
  await until(() => visible(page, "くるっと回してね"), "ブックマークの一覧に投稿がない", 15_000);
  // 長押し：押しているあいだ投稿がゆっくり沈み、メニューが開くとぽんと戻る（iPhone の長押しメニューのように）
  await goInApp(page, "/");
  await until(() => visible(page, "くるっと回してね"), "ホームに戻れない", 10_000);
  const body = page.getByText("くるっと回してね", { exact: true }).filter({ visible: true }).first();
  const scaleOf = () =>
    body.evaluate((el) => {
      let min = 1;
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        const t = getComputedStyle(e).transform;
        if (t && t !== "none") min = Math.min(min, new DOMMatrix(t).a);
      }
      return min;
    });
  const b = await body.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await sleep(300);
  const sunk = await scaleOf();
  if (!(sunk < 0.99)) throw new Error(`長押ししているのに、投稿が沈まない（${sunk}）`);
  await until(() => visible(page, "共有・コピー"), "長押ししてもメニューが開かない", 3000);
  await sleep(500);
  const back = await scaleOf();
  if (Math.abs(back - 1) > 0.005) throw new Error(`メニューが開いても、投稿が元の大きさに戻らない（${back}）`);
  await page.mouse.up();
  return page;
});

test("癖になる動き：新しい投稿の札が上からすとんと出て書いた人の顔が並び、増えると弾む（続けて届くときは 3 秒に 1 回）。通知のタブは数がぽんと弾み、ベルが揺れる", async () => {
  const me = user("e2e-fxpill-me");
  const friends = Array.from({ length: 4 }, (_, i) => user(`e2e-fxpill-f${i}`));
  for (const f of friends) await profile(f);
  await contacts(me, friends);
  for (let i = 0; i < 24; i++) await note(friends[i % 4], `読んでいる投稿 ${i} ` + "長めの本文です。".repeat(2), 60 * (24 - i));
  const mine = await note(me, "自分の投稿", 3600);
  const page = await open(me);
  await watchAnims(page);
  await until(() => visible(page, "読んでいる投稿 23"), "投稿が出ない", 15_000);
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, 1400);
  await sleep(1200);
  await note(friends[0], "新しい投稿 A");
  await note(friends[1], "新しい投稿 B");
  await until(() => visible(page, /新しいのろし 2 件/), "下を読んでいるあいだの新着が「新しいのろし」に溜まらない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("translateY(-2") && /新しいのろし/.test(a.text)), "新しいのろしの札が、上からすとんと出ない", 3000);
  // 出てきた直後・続けて届くときは弾まない（3 秒に 1 回まで。弾み続けない）
  await page.evaluate(() => (window.__anims.length = 0));
  await note(friends[3], "すぐ続く新しい投稿");
  await until(() => visible(page, /新しいのろし 3 件/), "新着が増えても数が変わらない", 15_000);
  if ((await page.getByTestId("new-posts-faces").count()) === 0) throw new Error("新しいのろしの札に、書いた人の顔がない");
  const faces = await page.getByTestId("new-posts-faces").first().evaluate((el) => el.childElementCount);
  if (faces !== 3) throw new Error(`書いた人の顔の数が違う（${faces}）`);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-new-posts-pill.png") });
  await sleep(500);
  if ((await anims(page)).some((a) => a.frames.includes("scale(1.38)") && /新しいのろし/.test(a.text))) throw new Error("出てきた直後に続けて届いた新着で、札がすぐ弾んだ");
  // 間をあけて届いたものは、ぽんと弾む
  await sleep(3200);
  await page.evaluate(() => (window.__anims.length = 0));
  await note(friends[2], "新しい投稿 C");
  await until(() => visible(page, /新しいのろし 4 件/), "新着が増えても数が変わらない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(1.38)") && /新しいのろし/.test(a.text)), "間をあけて届いた新着で、札が弾まない", 3000);
  // 通知：自分の投稿にいいねが届くと、タブの数がぽんと弾み、ベルが揺れる
  await page.evaluate(() => (window.__anims.length = 0));
  await publish(friends[3], { kind: 7, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
  await until(async () => (await page.getByTestId("tab-badge").count()) > 0, "通知のタブに数が出ない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(1.38)") && a.testid === "tab-badge"), "通知の数が、ぽんと弾まない", 3000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("rotate(-16deg)")), "通知のベルが揺れない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-tab-badge.png") });
  return page;
});

test("やわらかい動き：通知は、見ているあいだに届いたものだけが下からふわっと浮かぶ（開いたときにあったもの・使い回した行は動かさない）", async () => {
  const me = user("e2e-soft-alert-me");
  const friend = user("e2e-soft-alert-friend");
  await profile(friend);
  const mine = await note(me, "見ているあいだの投稿", 600);
  await publish(friend, { kind: 1, created_at: now() - 120, content: "前からある返信", tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await watchAnims(page);
  await until(() => visible(page, "前からある返信"), "返信の通知が出ない", 15_000);
  await sleep(800);
  // Enter.web.tsx の rise（下から 12px）
  const rise = (a) => /translateY\(1(2|1\.5)px\)/.test(a.frames);
  if ((await anims(page)).some((a) => rise(a) && a.text.includes("前からある返信"))) throw new Error("開いたときにあった通知まで浮かび上がった");
  await publish(friend, { kind: 1, content: "見ているあいだの返信", tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] });
  await until(() => visible(page, "見ているあいだの返信"), "あとから届いた返信が通知に出ない", 15_000);
  await until(async () => (await anims(page)).some((a) => rise(a) && a.text.includes("見ているあいだの返信")), "見ているあいだに届いた通知が、浮かび上がらない", 3000);
  // 届いた通知は 1 回だけ（前からある行は、そのあとも動かない）
  if ((await anims(page)).some((a) => rise(a) && a.text.includes("前からある返信") && !a.text.includes("見ているあいだの返信"))) throw new Error("前からある通知が、あとから動いた");
  return page;
});

test("癖になる動き：Zap が払えたら ⚡ のまわりに光の輪が広がり「⚡+21」が浮かぶ（払う前には出さない）", async () => {
  const me = user("e2e-fxzap-me");
  const friend = user("e2e-fxzap-friend");
  const provider = user("e2e-fxzap-ln");
  await profile(me);
  await lnProfile(friend, "friend@ln.example.com");
  const post = await note(friend, "Zap してね", 60);
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me);
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  wallet.onAsk = (method, params) => {
    if (method !== "pay_invoice") return;
    const inv = ln.invoices.find((i) => i.pr === params.invoice);
    if (inv) wallet.preimages.set(params.invoice, inv.preimage);
  };
  // 払うのを少し遅らせる（払っているあいだに「+21」が出ないことを見る）
  wallet.delayMs = 1500;
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  await watchAnims(page);
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "Zap してね"), "投稿が出ない", 15_000);
  await page.getByLabel(/^Zap \d+ sats/).filter({ visible: true }).first().click();
  await until(() => visible(page, "Zap する"), "Zap の画面が開かない", 15_000);
  await page.getByLabel("金額（sats）").fill("21");
  await page.getByRole("button", { name: "Zap する" }).click();
  await sleep(800);
  if ((await page.getByTestId("zap-float").count()) > 0) throw new Error("まだ払えていないのに「+21」が出た");
  await until(async () => (await page.getByTestId("zap-float").count()) > 0, "払えても ⚡ から「+21」が浮かばない", 30_000);
  const text = await page.getByTestId("zap-float").first().textContent();
  if (!/⚡\s*\+21/.test(text ?? "")) throw new Error(`浮かぶ札の文が違う（${text}）`);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(2.1)")), "⚡ のまわりに光の輪が広がらない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-zap-float.png") });
  await until(async () => (await page.getByTestId("zap-float").count()) === 0, "「+21」が消えない", 5000);
  wallet.close();
  return page;
});

test("癖になる動き：投稿画面の文字数の輪（連投の長さに近づくと残りの数、こえるとぽんと弾んでコトッ）・絵文字のピッカーは順にぽんっと出る", async () => {
  const me = user("e2e-fxring-me");
  const author = user("e2e-fxring-author");
  await profile(author);
  const target = await note(author, "スタンプを付けてね", 60);
  const page = await open(me);
  await watchAnims(page);
  await page.evaluate(() => (window.__noroshiFeel = []));
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  const field = page.getByLabel("投稿の本文");
  await field.fill("あ".repeat(10));
  const ring = page.getByTestId("char-ring").filter({ visible: true }).first();
  await until(async () => /あと 290 文字/.test((await ring.getAttribute("aria-label")) ?? ""), "文字数の輪が出ない", 5000);
  await field.fill("あ".repeat(285));
  await until(async () => (await ring.textContent()) === "15", "連投の長さに近づいても、残りの数が出ない", 5000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-char-ring-near.png") });
  await page.evaluate(() => (window.__noroshiFeel.length = 0));
  await field.fill("あ".repeat(305));
  await until(async () => (await ring.textContent()) === "×2", "こえても、いくつに分かれるかが出ない", 5000);
  if (!(await page.evaluate(() => window.__noroshiFeel.includes("snap")))) throw new Error("こえた瞬間に「コトッ」と返さない");
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(1.38)") && a.testid === "char-ring"), "こえた瞬間に、輪が弾まない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-char-ring-over.png") });
  await field.fill("");
  await page.keyboard.press("Escape");
  // 絵文字のピッカー：よく使うものが、左から順にぽんっと出る（遅れの違う動きがいくつも）
  await goInApp(page, `/thread/${target.id}`);
  await until(() => visible(page, "スタンプを付けてね"), "投稿が出ない", 15_000);
  await page.evaluate(() => (window.__anims.length = 0));
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click();
  await until(() => visible(page, "よく使う"), "ピッカーが開かない", 5000);
  await sleep(600);
  const delays = new Set((await anims(page)).filter((a) => a.frames.includes("scale(0.6")).map((a) => a.delay));
  if (delays.size < 5) throw new Error(`よく使う絵文字が、順に出ていない（遅れの種類 ${delays.size}）`);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-picker.png") });
  return page;
});

test("癖になる動き：DM の吹き出しをダブルタップすると大きなハートがぽんっと出て、送ったメッセージは下からすっと上がって入る。フォローが本当に済むとボタンがぷにっと弾む", async () => {
  const me = user("e2e-fxdm-me");
  const friend = user("e2e-fxdm-friend");
  await profile(friend);
  await contacts(me, []);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 30, content: "ハートしてね", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await watchAnims(page);
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "ハートしてね"), "届いた DM が出ない", 15_000);
  await page.getByLabel(/：ハートしてね$/).first().dblclick();
  await until(async () => (await page.getByTestId("dm-heart").count()) > 0, "ダブルタップしても、ハートが出ない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-dm-heart.png") });
  await until(async () => (await rumorsFor(friend, (r) => r.kind === 7 && r.content === "❤️")).length > 0, "ダブルタップで ❤️ が付かない", 15_000);
  // 送ったメッセージは、下からすっと上がって入る
  await page.evaluate(() => (window.__anims.length = 0));
  await page.getByLabel("メッセージ", { exact: true }).fill("すっと上がるメッセージ");
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "すっと上がるメッセージ"), "送ったメッセージが出ない", 10_000);
  await until(async () => (await anims(page)).some((a) => /translateY\([1-3]\d(\.\d+)?px\)/.test(a.frames) && a.text.includes("すっと上がるメッセージ")), "送ったメッセージが、すっと上がって入らない", 3000);
  // フォロー：フォロー一覧がリレーに届いて「フォロー中」になったら、ボタンがぷにっと弾み、チェックがぽんと跳ねる
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, friend.name), "プロフィールが出ない", 15_000);
  await page.evaluate(() => (window.__anims.length = 0));
  await page.getByRole("button", { name: "フォロー", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByRole("button", { name: "フォロー中", exact: true }).filter({ visible: true }).count()) > 0, "フォロー中にならない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(1.07)") && a.text.includes("フォロー中")), "フォロー中になっても、ボタンが弾まない", 3000);
  return page;
});

// ─── 公開に向けた見直し（鍵・秘密・アカウントのつながり） ───

test("読み取り専用のログインは、64 文字の 16 進数を受け付けない（秘密鍵の 16 進数かもしれない）。npub ならログインできる", async () => {
  const sk = generateSecretKey();
  const secretHex = bytesToHex(sk);
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("読み取り専用", { exact: true }).first().click();
  await page.getByLabel("npub または NIP-05").fill(secretHex);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(page, /64 文字の英数字（16 進数）は受け付けていません/), "16 進数を入れても、受け付けないわけを出さない");
  await sleep(1000);
  if (await visible(page, "読み取り専用でログインしています")) throw new Error("16 進数（秘密鍵かもしれない）でログインした");
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  if (stored.includes(secretHex)) throw new Error("16 進数（秘密鍵かもしれない）を、ログインの記録に残した");
  // npub ならいままでどおり
  await page.getByLabel("npub または NIP-05").fill(nip19.npubEncode(getPublicKey(sk)));
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(page, "読み取り専用でログインしています"), "npub でログインできない", 15_000);
  return page;
});

test("下書き：秘密鍵（nsec1…）の入った文は、投稿の下書きにも DM の下書きにも端末に残さない（前に残した版はそのまま）", async () => {
  const me = user("e2e-draft-secret-me");
  const friend = user("e2e-draft-secret-friend");
  await profile(friend);
  const nsec = nip19.nsecEncode(generateSecretKey());
  const page = await open(me);
  const saved = () => page.evaluate(() => JSON.stringify(localStorage));
  await goInApp(page, "/compose");
  await page.locator("textarea").first().fill("ふつうの書きかけ");
  await until(async () => (await saved()).includes("ふつうの書きかけ"), "ふつうの書きかけが下書きに残らない");
  const drafts = JSON.parse(await page.evaluate(() => localStorage.getItem("noroshi.drafts.v1") ?? "[]"));
  if (!drafts.some((d) => d.text === "ふつうの書きかけ" && d.owner === me.pk)) throw new Error("下書きに、投稿するアカウント（owner）が入っていない");
  await page.locator("textarea").first().fill(`ふつうの書きかけ ${nsec}`);
  await sleep(900);
  if ((await saved()).includes(nsec)) throw new Error("秘密鍵の入った文を、投稿の下書きとして端末に残した");
  await page.getByLabel("閉じる", { exact: true }).filter({ visible: true }).first().click(); // 投稿画面はシートなので、左上は「×」（閉じる）
  await sleep(600);
  if ((await saved()).includes(nsec)) throw new Error("閉じたときに、秘密鍵の入った文を下書きに残した");
  if (!(await saved()).includes("ふつうの書きかけ")) throw new Error("前に残した下書きまで消えた");
  // DM の下書き
  await goInApp(page, `/dm/${friend.pk}`);
  const box = page.getByLabel("メッセージ", { exact: true });
  await box.fill("DM の書きかけ");
  await until(async () => (await saved()).includes("DM の書きかけ"), "DM の書きかけが下書きに残らない");
  await box.fill(`DM の書きかけ ${nsec}`);
  await sleep(900);
  await goInApp(page, "/dm");
  await sleep(600);
  if ((await saved()).includes(nsec)) throw new Error("秘密鍵の入った文を、DM の下書きとして端末に残した");
  return page;
});

test("下書きはアカウントごと：ほかのアカウントの下書きは一覧に出さず、ほかの端末へそろえる（NIP-37）のは自分の下書きだけ（前の版のアカウントのわからない下書きは送らない）", async () => {
  const me = user("e2e-draft-owner-me");
  const other = user("e2e-draft-owner-other");
  const page = await open(me);
  await page.evaluate(
    ([otherPk]) => {
      const at = Date.now() - 60_000;
      localStorage.setItem(
        "noroshi.drafts.v1",
        JSON.stringify([
          { id: "dother1", owner: otherPk, text: "ほかのアカウントの下書き", mentions: [], updatedAt: at },
          { id: "dlegacy1", text: "前の版の下書き", mentions: [], updatedAt: at - 1000 },
        ]),
      );
    },
    [other.pk],
  );
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await goInApp(page, "/drafts");
  await until(() => visible(page, "前の版の下書き"), "前の版の下書きが一覧に出ない");
  if (await visible(page, "ほかのアカウントの下書き")) throw new Error("ほかのアカウントの下書きが一覧に出た");
  await goInApp(page, "/settings?section=posting");
  await page.getByRole("switch", { name: "下書きをほかの端末とそろえる" }).click();
  await goInApp(page, "/compose");
  await page.locator("textarea").first().fill("自分の下書き");
  await sleep(700);
  await page.getByLabel("閉じる", { exact: true }).filter({ visible: true }).first().click(); // 投稿画面はシートなので、左上は「×」（閉じる）
  await until(async () => (await query({ kinds: [31234], authors: [me.pk] })).some((e) => e.content), "自分の下書き（kind 31234）がリレーに置かれない", 25_000);
  await sleep(1500);
  const texts = (await query({ kinds: [31234], authors: [me.pk] }))
    .filter((e) => e.content)
    .map((e) => JSON.parse(nip44.decrypt(e.content, nip44.getConversationKey(me.sk, me.pk))).content);
  if (!texts.includes("自分の下書き")) throw new Error("自分の下書きがそろえられていない");
  if (texts.includes("ほかのアカウントの下書き")) throw new Error("ほかのアカウントの下書きを、このアカウントの下書きとしてリレーに置いた");
  if (texts.includes("前の版の下書き")) throw new Error("アカウントのわからない前の版の下書きを、リレーに置いた");
  return page;
});

test("ほかのアカウントで投稿するとき、写真は選んだアカウントの署名でサーバーに置き、写真を付けたあとはアカウントを変えられない", async () => {
  const me = user("e2e-as-media-main");
  await profile(me);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/account-add`);
  const second = await createAccount(page, "e2e-as-media-sub", "sub password");
  await until(async () => !(await visible(page, "アカウントを追加")), "作ったあと画面が閉じない", 15_000);
  await page.goto(`${BASE}/compose`);
  await until(() => visible(page, "e2e-as-media-sub"), "新しいアカウントに切り替わっていない");
  await page.getByLabel("投稿するアカウントを選ぶ").click();
  await page.getByText("e2e-as-media-main", { exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "ほかのアカウントで投稿"), "選んだアカウントにならない");
  const before = blobUploaders.length;
  const b64 = fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")).toString("base64");
  await page.evaluate((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "paste.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  }, b64);
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "貼り付けた写真が並ばない");
  await until(() => blobUploaders.length > before, "写真がサーバーに置かれない（使用中のアカウントの鍵で置こうとしてパスワードを待っている）", 15_000);
  const uploaders = blobUploaders.slice(before);
  if (uploaders.some((pk) => pk !== me.pk)) throw new Error(`写真を、投稿するアカウントでない鍵で置いた（${uploaders.join(", ")}、使用中は ${second}）`);
  if (await visible(page, "鍵のロックを解除")) throw new Error("使っていない鍵のパスワードを聞かれた");
  // 写真を付けたあとは、投稿するアカウントを変えられない（置いたサーバーに、2 つのアカウントのつながりが残るため）
  await page.getByLabel("投稿するアカウントを選ぶ").click();
  await until(() => visible(page, /写真・動画を付けているあいだは、投稿するアカウントを変えられません/), "写真を付けたままアカウントを変えようとしても、わけを出さない");
  if (!(await visible(page, "ほかのアカウントで投稿"))) throw new Error("写真を付けたまま、投稿するアカウントが変わった");
  await page.getByLabel("投稿の本文").fill("選んだアカウントの写真");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.startsWith("選んだアカウントの写真")), "選んだアカウントで投稿されない", 15_000);
  if ((await query({ kinds: [1], authors: [second] })).length > 0) throw new Error("使用中のアカウントで投稿された");
  return page;
});

test("プライバシーロック：Touch ID の画面が出ているあいだに裏へ回っても、画面を隠し、戻ったときにロックする", async () => {
  const me = user("e2e-privacy-prompt-me");
  const page = await open(me);
  // Mac アプリのまね：Touch ID の窓口。hang にすると、答えずに待つ（Touch ID の画面が出たまま）
  await page.evaluate(() => {
    window.__e2eTouch = { asked: 0, hang: false, cancel: null };
    window.noroshiDesktop = {
      platform: "darwin",
      keys: { save: async () => {}, load: async () => "", remove: async () => {} },
      setBadge: () => {},
      notify: () => {},
      onNavigate: () => () => {},
      auth: {
        available: async () => true,
        prompt: () => {
          window.__e2eTouch.asked += 1;
          if (!window.__e2eTouch.hang) return Promise.resolve();
          return new Promise((_, reject) => (window.__e2eTouch.cancel = () => reject(new Error("キャンセル"))));
        },
      },
    };
  });
  await goInApp(page, "/settings");
  // 設定が開ききってから移る（2 つの移動を続けて送ると、あとの ?section=privacy が届かず一覧のままになる）
  await until(async () => (await page.getByRole("button", { name: "プライバシーロックの設定" }).filter({ visible: true }).count()) > 0, "設定が開かない");
  await goInApp(page, "/settings?section=privacy");
  const appLock = page.getByRole("radio", { name: "プライバシーロック：アプリを開くときに Touch ID で確かめる" });
  await appLock.click();
  await until(async () => (await appLock.getAttribute("aria-checked")) === "true", "ロックを選べない");
  await page.getByRole("radio", { name: "確かめ直すまで：すぐ" }).click();
  await until(async () => (await page.evaluate(() => window.__e2eTouch.asked)) >= 2, "変えるときに本人を確かめない");
  // 設定を変える確かめの Touch ID を出したまま、裏へ回る
  await page.evaluate(() => (window.__e2eTouch.hang = true));
  await page.getByRole("radio", { name: "確かめ直すまで：1 分" }).click();
  await until(async () => (await page.evaluate(() => window.__e2eTouch.asked)) >= 3, "Touch ID を出さない");
  const setHidden = (hidden) =>
    page.evaluate((h) => {
      Object.defineProperty(document, "visibilityState", { value: h ? "hidden" : "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await setHidden(true);
  await until(async () => (await page.getByTestId("privacy-lock").count()) > 0, "Touch ID の画面が出ているあいだに裏へ回ると、画面を隠さない");
  // 裏へ回ると Touch ID の画面は閉じる（iPhone と同じ）
  await page.evaluate(() => window.__e2eTouch.cancel?.());
  await setHidden(false);
  await until(() => visible(page, "Noroshi はロック中です"), "Touch ID の画面が出ているあいだに裏へ回ったあと、戻ってもロックしない");
  return page;
});

test("ブラウザ拡張のログイン：開き直したとき、拡張で別のアカウントを選んでいたら、そのアカウントとして使わずにわけを出す（前の版の記録も）", async () => {
  const me = user("e2e-nip07-restore-me");
  const other = user("e2e-nip07-restore-other");
  const page = await open(me);
  const sessions = () => readSessions(page);
  const payloadOf = (list) => JSON.parse(list.find((s) => s.pubkey === me.pk)?.signerPayload ?? "{}");
  await until(async () => payloadOf(await sessions()).payload === me.pk, "ブラウザ拡張のログインの記録に、公開鍵が入っていない");
  // 前の版の記録（公開鍵なし）にして、拡張で別のアカウントを選んだことにする
  const list = await readSessions(page);
  for (const s of list) s.signerPayload = JSON.stringify({ type: "nip07", payload: "" });
  await writeSessions(page, list);
  await page.evaluate(() => localStorage.setItem("e2e-nip07-switched", "1"));
  await page.context().addInitScript((pk) => {
    if (localStorage.getItem("e2e-nip07-switched")) window.nostr.getPublicKey = async () => pk;
  }, other.pk);
  await page.reload();
  await until(() => visible(page, /ブラウザ拡張で選んでいるアカウントが、ログインしたアカウントと違います/), "拡張で別のアカウントを選んでいても、わけを出さない", 20_000);
  const after = await sessions();
  if (after.some((s) => s.pubkey === other.pk)) throw new Error("拡張で選んでいた別のアカウントを、ログインの記録に足した");
  if (payloadOf(after).payload !== me.pk) throw new Error("前の版の記録に、ログインしたアカウントの公開鍵を入れていない");
  // 拡張のアカウントを戻せば、いままでどおり使える
  await page.evaluate(() => localStorage.removeItem("e2e-nip07-switched"));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await sleep(5000);
  if (await visible(page, "ログインを読み込めませんでした")) throw new Error("拡張のアカウントを戻しても、ログインを読み込めない");
  return page;
});

test("リレーのおすすめの組：設定のリレーで「世界向け」を選ぶと、確かめてからこのアプリのリレーを入れ替える。英語の画面でも英語で出て、英語の言葉で設定を探せる", async () => {
  const me = user("e2e-relay-preset");
  // おすすめの組は公開リレーのときだけ出す（開発リレーのときは、このアプリのリレーを使わない）
  const page = await open(me, { prefs: { relayMode: "public" } });
  // 公開リレーにはつながない（自動の確認で公開リレーに触れない）。wss:// はすぐ閉じる
  await page.context().routeWebSocket(/^wss:\/\//, (ws) => ws.close({ code: 1001, reason: "e2e" }));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  const relays = () => page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.relays ?? []);
  const GLOBAL = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://relay.snort.social", "wss://offchain.pub", "wss://nostr.mom"];
  await goInApp(page, "/settings?section=relays");
  // 初めは初期値（日本向け）がいまの組
  await page.getByLabel("おすすめの組：日本向け（いまの組）").first().waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "おすすめの組：世界向け（英語）" }).first().click();
  await until(() => page.dialogs.some((m) => m.includes("リレーを「世界向け（英語）」の組にしますか？")), "入れ替える前に確かめない");
  await until(async () => JSON.stringify(await relays()) === JSON.stringify(GLOBAL), "このアプリのリレーが「世界向け」の組にならない");
  await page.getByLabel("おすすめの組：世界向け（英語）（いまの組）").first().waitFor({ timeout: 10_000 });
  await until(() => visible(page, "relay.snort.social"), "入れ替えたリレーが一覧に出ない");
  // 英語の画面にすると、おすすめの組も英語で出る
  await goInApp(page, "/settings?section=look");
  await page.getByRole("radio", { name: "言語：English" }).first().click();
  await page.getByText("Display language").first().waitFor({ timeout: 15_000 });
  await goInApp(page, "/settings?section=relays");
  await page.getByLabel("Relay preset: Global (English) (current)").first().waitFor({ timeout: 15_000 });
  for (const text of ["Relay presets", "Japan + Global", "Lightweight"]) await until(() => visible(page, text), `英語の画面で「${text}」が出ない`);
  // 英語の言葉でも設定を探せる
  await goInApp(page, "/settings");
  await page.getByLabel("Search settings").first().fill("quiet hours");
  await page.getByRole("button", { name: "Notifications settings" }).first().waitFor({ timeout: 10_000 });
  return page;
});

// ─── 投稿の翻訳（本文の下の「翻訳する」・自動で訳す） ───────────────
// ブラウザの Translator API は、ある Chromium とない Chromium がある（作業環境の Chromium にはある）。
// どちらでも同じになるよう、テストの中でまねに差し替える（stub：訳す・null：ないことにする）
async function stubTranslator(page, stub) {
  await page.context().addInitScript((on) => {
    if (!on) {
      delete window.Translator;
      delete window.LanguageDetector;
      window.Translator = undefined;
      window.LanguageDetector = undefined;
      return;
    }
    window.__translated = [];
    window.Translator = {
      availability: async () => "available",
      create: async ({ sourceLanguage, targetLanguage }) => ({
        translate: async (text) => {
          window.__translated.push(`${sourceLanguage}>${targetLanguage}`);
          return `[${targetLanguage}] ${text}`;
        },
      }),
    };
    window.LanguageDetector = undefined;
  }, stub);
}

test("翻訳：日本語の画面では、英語の投稿の本文の下に「翻訳する」が出て、押すとその場で訳す・原文を表示に戻せる", async () => {
  const me = user("e2e-tr-me");
  const friend = user("e2e-tr-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const english = await publish(friend, { kind: 1, content: "Good morning, friends. The sunrise over the hills was beautiful today.", tags: [] });
  const japanese = await publish(friend, { kind: 1, content: "おはようございます。今日は丘の上の朝日がきれいでした。", tags: [] });
  const page = await open(me);
  await stubTranslator(page, true);
  await page.goto(`${BASE}/thread/${english.id}`);
  await until(() => visible(page, "Good morning, friends."), "英語の投稿が出ない", 15_000);
  const link = page.getByRole("button", { name: "翻訳する", exact: true }).filter({ visible: true });
  await until(async () => (await link.count()) === 1, "英語の投稿の下に「翻訳する」が出ない");
  await link.click();
  await until(() => visible(page, "[ja] Good morning, friends."), "押しても訳が出ない");
  const pairs = await page.evaluate(() => window.__translated);
  if (!pairs.includes("en>ja")) throw new Error(`元の言葉（英語）を渡して訳していない：${pairs.join(",")}`);
  if (!(await visible(page, "英語から訳しました（この端末の中で）"))) throw new Error("どの言葉から訳したかが出ない");
  // 原文を表示：訳をしまうと、また「翻訳する」が出る（押しても訳し直さない）
  await page.getByRole("button", { name: "原文を表示" }).filter({ visible: true }).click();
  await until(async () => !(await visible(page, "[ja] Good morning, friends.")), "原文を表示を押しても訳が消えない");
  await until(async () => (await link.count()) === 1, "原文に戻したあと「翻訳する」が出ない");
  await link.click();
  await until(() => visible(page, "[ja] Good morning, friends."), "もう一度押しても訳が出ない");
  if ((await page.evaluate(() => window.__translated.length)) !== 1) throw new Error("しまった訳を出し直すときに、訳し直している");
  // 日本語の投稿には出さない
  await page.goto(`${BASE}/thread/${japanese.id}`);
  await until(() => visible(page, "今日は丘の上の朝日がきれいでした"), "日本語の投稿が出ない", 15_000);
  await sleep(800);
  if ((await link.count()) > 0) throw new Error("日本語の画面で、日本語の投稿にも「翻訳する」が出た");
  return page;
});

test("翻訳：英語の画面では、日本語の投稿の下に「Translate」が出る（端末の中で訳せないときは Google 翻訳を開く）", async () => {
  const me = user("e2e-tr-en-me");
  const friend = user("e2e-tr-en-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const japanese = await publish(friend, { kind: 1, content: "おはようございます。今日は丘の上の朝日がきれいでした。", tags: [] });
  const english = await publish(friend, { kind: 1, content: "Good morning, friends. The sunrise over the hills was beautiful today.", tags: [] });
  const page = await open(me, { locale: "en-US" });
  await stubTranslator(page, false);
  await page.context().route("https://translate.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: "translate" }));
  await page.goto(`${BASE}/thread/${japanese.id}`);
  await until(() => visible(page, "今日は丘の上の朝日がきれいでした"), "日本語の投稿が出ない", 15_000);
  const link = page.getByRole("button", { name: "Translate", exact: true }).filter({ visible: true });
  await until(async () => (await link.count()) === 1, "英語の画面で、日本語の投稿の下に「Translate」が出ない");
  const [popup] = await Promise.all([page.context().waitForEvent("page", { timeout: 15_000 }), link.click()]);
  await popup.waitForURL(/translate\.google\.com/, { timeout: 10_000 }).catch(() => {});
  const url = popup.url();
  if (!url.includes("sl=ja") || !url.includes("tl=en")) throw new Error(`Google 翻訳を、元の言葉（ja）と画面の言葉（en）で開いていない：${url}`);
  await popup.close();
  // 英語の投稿には出さない
  await page.goto(`${BASE}/thread/${english.id}`);
  await until(() => visible(page, "Good morning, friends."), "英語の投稿が出ない", 15_000);
  await sleep(800);
  if ((await link.count()) > 0) throw new Error("英語の画面で、英語の投稿にも「Translate」が出た");
  return page;
});

test("翻訳：自動で訳す（設定）をオンにすると、端末の中で訳せるときは、見えている投稿を押さずに訳す", async () => {
  const me = user("e2e-tr-auto-me");
  const friend = user("e2e-tr-auto-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await publish(friend, { kind: 1, content: "This is an automatic translation test post from a friend.", tags: [] });
  const page = await open(me);
  await stubTranslator(page, true);
  await page.context().addInitScript(() => localStorage.setItem("noroshi.translate.v1", JSON.stringify({ state: { showLink: true, auto: true, never: [] }, version: 1 })));
  await page.goto(BASE);
  await until(() => visible(page, "[ja] This is an automatic translation test post"), "自動で訳していない", 15_000);
  // 訳さない言葉に英語を入れると、「翻訳する」も出さない
  await page.context().addInitScript(() => localStorage.setItem("noroshi.translate.v1", JSON.stringify({ state: { showLink: true, auto: false, never: ["en"] }, version: 1 })));
  await page.goto(BASE);
  await until(() => visible(page, "This is an automatic translation test post"), "投稿が出ない", 15_000);
  await sleep(800);
  if ((await page.getByRole("button", { name: "翻訳する", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("訳さない言葉にした英語の投稿に「翻訳する」が出た");
  return page;
});

test("翻訳：翻訳のしかたに LibreTranslate を選ぶと、押したときだけ本文をそのサーバーへ送り、訳をその場に出す（秘密鍵の入った投稿は送らない）", async () => {
  const me = user("e2e-tr-libre-me");
  const friend = user("e2e-tr-libre-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const english = await publish(friend, { kind: 1, content: "Good morning, friends. The river was calm and quiet today.", tags: [] });
  // 秘密鍵らしい文字列（形だけ。チェックサムは見ない）
  const secret = await publish(friend, { kind: 1, content: `Oops, here is my key for the river walk: nsec1${"q".repeat(58)} please ignore`, tags: [] });
  const page = await open(me);
  // 端末の中の翻訳は使わない（使えば、サーバーへ送らずに訳してしまう）
  await stubTranslator(page, true);
  // LibreTranslate のまね（https。CORS の下調べにも答える）。送られたものを数える
  const sent = [];
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, accept", "Access-Control-Allow-Methods": "POST, OPTIONS" };
  await page.context().route("https://libre.e2e.test/**", async (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    sent.push({ url: r.request().url(), body: JSON.parse(r.request().postData() || "{}") });
    await r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ translatedText: "おはよう、友だち。今日の川は静かでした。", detectedLanguage: { confidence: 92, language: "en" } }) });
  });
  // 設定：翻訳のしかた → LibreTranslate、URL と API キー（Web 版のキーはメモリだけなので、このあとの画面は goInApp で移る）
  await page.goto(`${BASE}/settings?section=look`);
  await page.getByRole("radio", { name: "翻訳のしかた：LibreTranslate" }).click();
  const urlField = page.getByLabel("LibreTranslate のサーバーの URL");
  await urlField.fill("libre.e2e.test/translate/");
  await urlField.press("Enter");
  await until(() => visible(page, "「翻訳する」を押したときだけ、本文を libre.e2e.test に送ります"), "どこへ送るかの 1 行が出ない");
  await page.getByLabel("LibreTranslate の API キー").fill("e2e-key-123");
  await page.getByRole("button", { name: "キーを保存" }).click();
  await until(() => visible(page, "保存してあります"), "API キーを保存できない");
  const stored = await page.evaluate(() => localStorage.getItem("noroshi.translate.v1") ?? "");
  if (!stored.includes("https://libre.e2e.test")) throw new Error(`URL が https にそろえて保存されていない：${stored}`);
  if (stored.includes("e2e-key-123")) throw new Error("API キーを localStorage に書いた");
  // 投稿を開いただけでは送らない
  await goInApp(page, `/thread/${english.id}`);
  await until(() => visible(page, "Good morning, friends."), "英語の投稿が出ない", 15_000);
  const link = page.getByRole("button", { name: "翻訳する", exact: true }).filter({ visible: true });
  await until(async () => (await link.count()) === 1, "英語の投稿の下に「翻訳する」が出ない");
  await sleep(1200);
  if (sent.length > 0) throw new Error(`押す前に翻訳サーバーへ送った：${sent.length} 件`);
  await link.click();
  await until(() => visible(page, "おはよう、友だち。今日の川は静かでした。"), "押しても訳が出ない");
  if (!(await visible(page, "英語から訳しました（libre.e2e.test）"))) throw new Error("どのサーバーで訳したかが出ない");
  if (sent.length !== 1) throw new Error(`1 回押して ${sent.length} 回送った`);
  const { url, body } = sent[0];
  if (url !== "https://libre.e2e.test/translate") throw new Error(`送り先が違う：${url}`);
  if (body.target !== "ja" || body.source !== "en" || !body.q.startsWith("Good morning") || body.api_key !== "e2e-key-123" || body.format !== "text")
    throw new Error(`頼みの中身が違う：${JSON.stringify({ ...body, api_key: body.api_key ? "(あり)" : "(なし)" })}`);
  const pairs = await page.evaluate(() => window.__translated);
  if (pairs.length > 0) throw new Error("LibreTranslate を選んだのに、端末の中で訳した");
  // 秘密鍵の入った投稿は、押しても送らない
  await goInApp(page, `/thread/${secret.id}`);
  await until(() => visible(page, "Oops, here is my key"), "秘密鍵の入った投稿が出ない", 15_000);
  await until(async () => (await link.count()) === 1, "秘密鍵の入った投稿の下に「翻訳する」が出ない");
  await link.click();
  await until(() => visible(page, "秘密鍵の入った投稿は、外の翻訳に送りません"), "秘密鍵の入った投稿を止めたことが出ない");
  await sleep(500);
  if (sent.length !== 1) throw new Error("秘密鍵の入った投稿を翻訳サーバーへ送った");
  return page;
});

if (process.env.TOUR) {
  tests.length = 0;
  test("見回り", async () => {
    const dir = path.resolve(process.env.TOUR);
    fs.mkdirSync(dir, { recursive: true });
    const me = user("見回りの人");
    const friend = user("のろし友だち");
    await publish(me, { kind: 0, content: JSON.stringify({ name: "のろし", about: "Nostr と Bitcoin が好き。Noroshi を作っています 🔥", website: "https://example.com", lud16: "me@example.com", nip05: "_@example.com", picture: `${BASE}/e2e/icon-192.png`, banner: `${BASE}/e2e/noroshi-art.png` }) });
    await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: friend.name, picture: `${BASE}/e2e/icon-192.png`, banner: `${BASE}/e2e/noroshi-art.png` }) });
    await contacts(me, [friend]);
    // バッジ（NIP-58）が写るように：見回りの人が作ったバッジを友だちに贈り、友だちは飾っている。友だちからも 1 つもらっている
    const tourBadges = ["のろし会 参加", "丘の上の見張り番", "はじめての Zap", "朝の焚き火", "星座づくり", "連投の達人"];
    const shownPairs = [];
    for (const [i, name] of tourBadges.entries()) {
      const d = `tour-${i}`;
      await publish(me, { kind: 30009, content: "", tags: [["d", d], ["name", name], ["description", `${name}のバッジです`], ["image", `${BASE}/e2e/icon-192.png`, "192x192"]] });
      const a = await publish(me, { kind: 8, content: "", tags: [["a", `30009:${me.pk}:${d}`], ["p", friend.pk]] });
      shownPairs.push(["a", `30009:${me.pk}:${d}`], ["e", a.id]);
    }
    await publish(friend, { kind: 10008, content: "", tags: shownPairs });
    await publish(friend, { kind: 30009, content: "", tags: [["d", "tour-thanks"], ["name", "いつもありがとう"], ["image", `${BASE}/e2e/noroshi-art.png`]] });
    await publish(friend, { kind: 8, content: "", tags: [["a", `30009:${friend.pk}:tour-thanks`], ["p", me.pk]] });
    for (let i = 0; i < 6; i++) await note(friend, `のろしの投稿 ${i + 1}：今日は丘の上から合図を送ります #noroshi`, 60 * (i + 1));
    const first = await note(me, "はじめての投稿です。よろしくお願いします", 30);
    await publish(friend, { kind: 1, created_at: now() - 20, content: "ようこそ！これからよろしく🔥", tags: [["e", first.id, "", "root"], ["p", me.pk]] });
    // DM の会話が見えるように（相手から 3 通・自分から 2 通）
    const talk = [
      [friend, "こんばんは！今日の勉強会、何時からでしたっけ？", 900],
      [me, "19時からです！ハードウェアウォレットがあれば持ってきてください", 840],
      [friend, "了解です", 600],
      [friend, "じゃあ19時に駅前で 🔥", 590],
      [me, "楽しみにしています", 300],
    ];
    for (const [from, text, ago] of talk) {
      const to = from === me ? friend : me;
      const rumor = { kind: 14, created_at: now() - ago, content: text, tags: [["p", to.pk]] };
      await sendRaw(nip59.wrapEvent(rumor, from.sk, me.pk));
      if (from === me) await sendRaw(nip59.wrapEvent(rumor, from.sk, friend.pk));
    }
    // ホームの上の Kemuri ・合図と、右の列の話題が見えるように
    const story = (text) => ({ kind: 20, content: text, created_at: now() - 300, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
    await publish(friend, story("朝の焚き火"));
    await publish(friend, { kind: 30315, content: "☕ 休憩中", tags: [["d", "general"], ["expiration", String(now() + 3600)]] });
    const others = ["みか", "とむ", "サトコ"].map((n) => user(n));
    for (const o of others) {
      await profile(o);
      await publish(o, story(`${o.name} の Kemuri`));
    }
    // 広場の話の輪が写るように（TOUR_PLAZA=1 のとき）：同じタグ・同じことば・あいさつ・同じ投稿への返信と、話題のない人
    const plazaPeople = [];
    if (process.env.TOUR_PLAZA) {
      const say = async (name, content, ago, tags = []) => {
        const u = plazaPeople.find((x) => x.name === name) ?? user(name);
        if (!plazaPeople.includes(u)) {
          plazaPeople.push(u);
          await profile(u);
        }
        return publish(u, { kind: 1, created_at: now() - ago, content, tags });
      };
      await say("hodler_mika", "今日のブロック、手数料が高い #bitcoin", 500, [["t", "bitcoin"]]);
      await say("ノード太郎", "ノードを立て直しました #bitcoin", 420, [["t", "bitcoin"]]);
      await say("lnとむ", "チャネルを開けた #bitcoin", 360, [["t", "bitcoin"]]);
      await say("ラーメン部", "今夜は家系ラーメンにする", 300);
      await say("麺好き", "ラーメンなら味噌派です", 280);
      await say("あさひ", "おはようございます☀️", 240);
      await say("こむぎ", "おはよう〜 今日も寒い", 200);
      const root = await say("サトシ", "週末の勉強会、場所どこにしよう", 600);
      await say("ナカモ", "駅前のカフェはどうですか", 150, [["e", root.id, "", "root"], ["p", plazaPeople.find((x) => x.name === "サトシ").pk]]);
      await say("さんぽ", "ひとりで川べりを散歩", 100);
      // ラジオ体操のカードが写るように：友だちが日本時間の朝（6 時半）に、この 10 日のうち何日か投稿する
      const t = now();
      const jstMidnight = t - ((t + 9 * 3600) % 86400);
      for (const d of [0, 1, 2, 4, 5, 8, 9]) {
        const at = jstMidnight - d * 86400 + 6.5 * 3600;
        if (at < t) await publish(friend, { kind: 1, created_at: at, content: "ラジオ体操、行ってきました" });
      }
    }
    // 前のフォロー一覧と同じ秒にならないよう、1 秒あとの時刻で
    await publish(me, { kind: 3, created_at: now() + 1, tags: [friend, ...others, ...plazaPeople].map((p) => ["p", p.pk]) });
    const liked = await note(others[0], "今夜は勉強会でした #bitcoin #noroshi", 400);
    for (const o of [friend, others[1], others[2]]) await publish(o, { kind: 7, content: "+", tags: [["e", liked.id], ["p", others[0].pk]] });
    // 文字スタンプ・のろしスタンプのリアクション（Misskey 風のリアクションの並びが写るように）
    const stampUrl = (code) => `${BASE}/e2e/icon-192.png#${code}`;
    for (const [o, code] of [[friend, "noroshi_moji_erai"], [others[1], "noroshi_moji_erai"], [others[2], "noroshi_moji_wakaru"], [friend, "noroshi_iine"]])
      await publish(o, { kind: 7, content: `:${code}:`, tags: [["e", first.id], ["p", me.pk], ["emoji", code, stampUrl(code)]] });
    await publish(others[0], { kind: 7, content: "🔥", tags: [["e", first.id], ["p", me.pk]] });
    // DM（会話の見た目が写るように）
    await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "今夜の勉強会、何時からでしたっけ？"));
    await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "了解です！じゃあ 19 時に"));
    // TOUR_ACCENT=misskey などで、アクセントの色を変えて撮る。TOUR_PREFS='{"actionStyle":"candy"}' でほかの設定も
    const page = await open(me, { width: Number(process.env.TOUR_W ?? 390), height: Number(process.env.TOUR_H ?? 844), prefs: { ...(process.env.TOUR_ACCENT ? { accent: process.env.TOUR_ACCENT } : {}), ...JSON.parse(process.env.TOUR_PREFS || "{}") } });
    const routes = (process.env.TOUR_ROUTES ?? "/,/me,/alerts,/dm,/settings,/search,/discover,/communities,/groups,/constellation,/events,/live,/live-new,/scheduled,/drafts,/stamps,/saved,/footprints,/profile-edit,/compose,/highlights,/account-add,/home-feeds,/close-friends,/story-new,/user/ME,/user/FRIEND,/thread/NOTE,/dm/FRIEND").split(",").map((r) => r.replace("ME", me.pk).replace("FRIEND", friend.pk).replace("NOTE", first.id));
    for (const r of routes) {
      await page.goto(`${BASE}${r}`);
      await sleep(2500);
      const name = r === "/" ? "home" : r.replace(/^\//, "").replace(/[/[\]]/g, "_").slice(0, 40);
      await page.screenshot({ path: path.join(dir, `${name}.png`) });
      // 下のほうも見る（長い画面）
      await page.mouse.move(195, 500);
      await page.mouse.wheel(0, 700);
      await sleep(700);
      await page.screenshot({ path: path.join(dir, `${name}-2.png`) });
    }
    // 投稿画面の下の段（TOUR_COMPOSE=1 のとき）：文字を打ったところと、「そのほか」を開いたところ
    if (process.env.TOUR_COMPOSE) {
      await page.goto(`${BASE}/compose`);
      await sleep(1500);
      await page.getByPlaceholder("いまどうしてる？").filter({ visible: true }).first().fill("今日は丘の上から合図を送ります");
      await sleep(400);
      await page.screenshot({ path: path.join(dir, "compose-typed.png") });
      await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
      await sleep(500);
      await page.screenshot({ path: path.join(dir, "compose-more.png") });
    }
    // はじめての人が見る画面（TOUR_FRESH=1 のとき）：ログイン、作ったばかりのアカウントのホーム・通知・DM・メニュー
    if (process.env.TOUR_FRESH) {
      const gate = await openFresh({ width: Number(process.env.TOUR_W ?? 390), height: Number(process.env.TOUR_H ?? 844), terms: false });
      await sleep(2500);
      await gate.screenshot({ path: path.join(dir, "fresh-guide.png") });
      await gate.getByRole("button", { name: "使い方をとばす" }).click();
      await sleep(600);
      await gate.screenshot({ path: path.join(dir, "fresh-terms.png") });
      await gate.context().close();
      const fresh = await openFresh({ width: Number(process.env.TOUR_W ?? 390), height: Number(process.env.TOUR_H ?? 844) });
      await sleep(2500);
      await fresh.screenshot({ path: path.join(dir, "fresh-login.png") });
      await fresh.mouse.move(195, 500);
      await fresh.mouse.wheel(0, 700);
      await sleep(700);
      await fresh.screenshot({ path: path.join(dir, "fresh-login-2.png") });
      await fresh.goto(BASE);
      await sleep(1500);
      await createAccount(fresh, "はじめての人", "tour-password-1");
      await sleep(3000);
      await fresh.screenshot({ path: path.join(dir, "fresh-after-create.png") });
      for (const r of ["/", "/alerts", "/dm", "/me", "/search", "/compose"]) {
        await fresh.goto(`${BASE}${r}`);
        await sleep(2500);
        await fresh.screenshot({ path: path.join(dir, `fresh-${r === "/" ? "home" : r.slice(1)}.png`) });
      }
    }
    // 広場（TOUR_PLAZA=1 のとき）：開いたところと、上の「いまの話題」を順に押したところ
    if (process.env.TOUR_PLAZA) {
      await page.goto(BASE);
      await page.getByRole("tab", { name: "広場", exact: true }).click();
      await sleep(4500);
      await page.screenshot({ path: path.join(dir, "plaza.png") });
      // 人を押したときの札（リアクションと「話す」）
      const someone = page.getByLabel(/（押すとリアクション・話しかける）$/).first();
      if (await someone.count()) {
        await someone.click();
        await sleep(700);
        await page.screenshot({ path: path.join(dir, "plaza-peek.png") });
        await page.keyboard.press("Escape");
      }
      const unfold = page.getByRole("button", { name: "話題のカードを出す" });
      if (await unfold.count()) await unfold.click();
      await sleep(600);
      await page.screenshot({ path: path.join(dir, "plaza-cards.png") });
      const chips = page.getByLabel("いまの話題").getByRole("button");
      const n = await chips.count();
      for (let i = 0; i < n; i++) {
        await chips.nth(i).click();
        await sleep(1500);
        await page.screenshot({ path: path.join(dir, `plaza-topic-${i + 1}.png`) });
      }
      // 広場のようす（話題ごとに、だれが何を書いたか）
      if ((await page.getByLabel("広場のようす", { exact: true }).count()) === 0) {
        await page.getByRole("button", { name: "広場のメニュー" }).click();
        await page.getByRole("button", { name: /^広場のようす/ }).click();
      }
      await sleep(1200);
      await page.screenshot({ path: path.join(dir, "plaza-overview.png") });
    }
    // Amethyst・動画と写真（TOUR_MEDIA=1 のとき）：ライブ配信の画面とチャット、動画・写真の投稿、お絵かき
    if (process.env.TOUR_MEDIA) {
      await publish(friend, { kind: 30311, content: "", tags: [["d", "tour"], ["title", "丘の上から雑談配信"], ["summary", "ノードを立てながら、ゆるく話します"], ["status", "live"], ["streaming", "https://example.com/live.m3u8"], ["image", "https://example.com/x.png"], ["current_participants", "12"], ["p", friend.pk, "", "host"]] });
      const coord = `30311:${friend.pk}:tour`;
      for (const [u, text, ago] of [[others[0], "こんばんは！", 50], [others[1], "音きこえてます 🔥", 40], [friend, "ありがとう〜 今日はノードの話をします", 30], [others[2], "楽しみ", 20]])
        await publish(u, { kind: 1311, created_at: now() - ago, content: text, tags: [["a", coord, "", "root"]] });
      const clip = `${BASE}/e2e-media/clip.webm`;
      const v = await publish(friend, { kind: 21, created_at: now() - 10, content: "夕方の丘で撮りました", tags: [["title", "夕焼けの丘"], ["imeta", `url ${clip}`, "m video/webm", "dim 160x90", `image ${BASE}/e2e/noroshi-art.png`, "duration 75"]] });
      await publish(friend, { kind: 34236, created_at: now() - 8, content: "縦の動画", tags: [["d", "s"], ["title", "けむりの縦の動画"], ["imeta", `url ${clip}`, "m video/webm", "dim 90x160", `image ${BASE}/e2e/icon-512.png`, "duration 12"]] });
      await publish(friend, { kind: 20, created_at: now() - 5, content: "丘の上の写真です #のろし", tags: [["imeta", `url ${BASE}/e2e/noroshi-art.png`, "m image/png", "dim 1024x1024"], ["t", "のろし"]] });
      await page.goto(`${BASE}/stream/${nip19.naddrEncode({ kind: 30311, pubkey: friend.pk, identifier: "tour" })}`);
      await sleep(3000);
      await page.screenshot({ path: path.join(dir, "media-stream.png") });
      await page.goto(`${BASE}/thread/${v.id}`);
      await sleep(2500);
      await page.screenshot({ path: path.join(dir, "media-video-thread.png") });
      await page.goto(BASE);
      await sleep(3000);
      await page.screenshot({ path: path.join(dir, "media-home.png") });
      await page.mouse.move(195, 500);
      await page.mouse.wheel(0, 600);
      await sleep(800);
      await page.screenshot({ path: path.join(dir, "media-home-2.png") });
      await page.goto(`${BASE}/compose`);
      await sleep(1500);
      await composeTool(page, "落書き");
      await sleep(800);
      await sleep(700);
      const paperBox = await page.getByLabel(/^落書きの紙/).filter({ visible: true }).first().boundingBox();
      await page.mouse.move(paperBox.x + 40, paperBox.y + 60);
      await page.mouse.down();
      for (let i = 1; i <= 30; i++) await page.mouse.move(paperBox.x + 40 + i * (paperBox.width - 80) / 30, paperBox.y + 60 + Math.sin(i / 4) * 40);
      await page.mouse.up();
      await sleep(500);
      await page.screenshot({ path: path.join(dir, "media-draw.png") });
    }
    // リアクションのピッカー（TOUR_PICKER=1 のとき）
    if (process.env.TOUR_PICKER) {
      await page.goto(`${BASE}/thread/${first.id}`);
      await sleep(2500);
      await page.screenshot({ path: path.join(dir, "thread-reactions.png") });
      await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
      await sleep(1200);
      await page.screenshot({ path: path.join(dir, "picker.png") });
    }
    return page;
  });
}

// ─── Marmot（MLS のグループチャット） ───────────────────────────────

/**
 * Marmot に対応したほかのアプリ（White Noise など）の代わり：marmot-ts をそのまま使う相手を、Node の上で動かす。
 * アプリのつなぎ（NDK の通信・署名・保存）を通らないので、アプリが決まりどおりのものをリレーに出しているかを確かめられる
 */
async function marmotPeer(u) {
  // E2E_MARMOT_LOG=2：marmot-ts の中の記録（どのエポックの鍵で包んだ・開いたか）も出す（debug は読み込むときに見るので、先に決める）
  if (process.env.E2E_MARMOT_LOG === "2") process.env.DEBUG = "marmot-ts:group-crypto";
  const { MarmotClient, GroupRumorHistory, createApplicationMessageIntent, createChatRumor, getMediaAttachments, downloadMediaAttachment } = await import("@internet-privacy/marmot-ts");
  const { getEventHash } = await import("nostr-tools/pure");
  const { InMemoryKeyValueStore, KeyValueRumorHistoryBackend } = await import("@internet-privacy/marmot-ts/extra");
  const { SimplePool } = await import("nostr-tools/pool");
  const pool = new SimplePool();
  const network = {
    async publish(relays, event) {
      const out = {};
      const pending = pool.publish(relays, event);
      await Promise.all(
        relays.map(async (url, i) => {
          try {
            await pending[i];
            out[url] = { from: url, ok: true };
          } catch (e) {
            out[url] = { from: url, ok: false, message: String(e?.message ?? e) };
          }
        }),
      );
      return out;
    },
    async request(relays, filters) {
      const all = [];
      for (const f of Array.isArray(filters) ? filters : [filters]) all.push(...(await pool.querySync(relays, f)));
      return [...new Map(all.map((e) => [e.id, e])).values()];
    },
    subscription(relays, filters) {
      return {
        subscribe(observer) {
          const subs = (Array.isArray(filters) ? filters : [filters]).map((f) => pool.subscribe(relays, f, { onevent: (ev) => observer.next?.(ev) }));
          return { unsubscribe: () => subs.forEach((s) => s.close()) };
        },
      };
    },
    getUserInboxRelays: async () => [RELAY],
  };
  const histories = new Map();
  const client = new MarmotClient({
    signer: {
      getPublicKey: async () => u.pk,
      signEvent: async (t) => finalizeEvent({ ...t }, u.sk),
      nip44: {
        encrypt: async (peer, text) => nip44.encrypt(text, nip44.getConversationKey(u.sk, peer)),
        decrypt: async (peer, text) => nip44.decrypt(text, nip44.getConversationKey(u.sk, peer)),
      },
    },
    network,
    groupStateStore: new InMemoryKeyValueStore(),
    keyPackageStore: new InMemoryKeyValueStore(),
    historyFactory: GroupRumorHistory.makeFactory((groupId) => {
      const id = bytesToHex(groupId);
      if (!histories.has(id)) histories.set(id, new InMemoryKeyValueStore());
      return new KeyValueRumorHistoryBackend(histories.get(id));
    }),
    clientId: bytesToHex(generateSecretKey()),
  });
  // E2E_MARMOT_LOG=1：相手の側で、届いたイベントをどう扱ったかを出す（届かないときの手がかり）
  if (process.env.E2E_MARMOT_LOG) {
    client.groups.on("ingestResult", (id, r) =>
      log(
        `      [相手] ${r.kind} ${r.reason ?? ""} ${JSON.stringify(r.disposition ?? "")} ${(r.event ?? r.envelope)?.id?.slice(0, 8) ?? ""}` +
          (r.kind === "unreadable" ? ` 復号の失敗=${r.decryptFailure ?? false} わけ=${(r.errors ?? []).map(String).join(" / ")} いまのエポック=${client.groups.loaded.find((g) => g.idStr === bytesToHex(id))?.snapshot.epoch}` : ""),
      ),
    );
    client.groups.on("unreadable", (_id, e) => log(`      [相手] 読めない ${e.id.slice(0, 8)}`));
    client.groups.on("rejected", (_id, e, reason) => log(`      [相手] 断った ${e.id.slice(0, 8)} ${JSON.stringify(reason)}`));
  }
  const sync = client.groups.connectAll();
  const listening = await client.invites.listen([RELAY]);
  return {
    client,
    publishKeyPackage: () => client.keyPackages.ensurePublished({ relays: [RELAY] }),
    /** 届いた招待を受けて参加する（参加したグループを返す） */
    async join() {
      let invite;
      await until(async () => (invite = (await client.invites.getUnread())[0]), "相手（marmot-ts）に招待が届かない", 20_000);
      const { group } = await client.joinGroupFromWelcome({ welcomeRumor: invite });
      await client.invites.markAsRead(invite.id);
      await group.selfUpdate();
      return group;
    },
    /** その人の鍵パッケージ（リレーにいちばん新しく出ているもの） */
    async keyPackageOf(pubkey) {
      let found = [];
      await until(async () => (found = await network.request([RELAY], [{ kinds: [30443], authors: [pubkey] }])).length > 0, "鍵パッケージがリレーに出ていない", 20_000);
      return found.sort((a, b) => b.created_at - a.created_at)[0];
    },
    say: (groupId, text) => client.groups.send(groupId, createApplicationMessageIntent(createChatRumor({ pubkey: u.pk, content: text }))),
    async texts(groupId) {
      const group = await client.groups.get(groupId);
      return (await group.history.queryRumors({ kinds: [9] })).map((r) => r.content);
    },
    /** その kind の、読めたひとこと（kind 9・7・5） */
    async rumors(groupId, kind) {
      const group = await client.groups.get(groupId);
      return group.history.queryRumors({ kinds: [kind] });
    },
    /** リアクション（kind 7）を送る */
    async react(groupId, target, emoji) {
      const r = { pubkey: u.pk, created_at: Math.floor(Date.now() / 1000), kind: 7, tags: [["e", target.id], ["p", target.pubkey], ["k", "9"]], content: emoji };
      return client.groups.send(groupId, createApplicationMessageIntent({ ...r, id: getEventHash(r) }));
    },
    /** ひとことの添付（写真）を取ってきて復号する（Blossom のまねから、そのまま読む） */
    async media(groupId, rumor) {
      const group = await client.groups.get(groupId);
      const [att] = getMediaAttachments(rumor.tags);
      if (!att) throw new Error("写真の添付がない");
      const source = await group.session.mediaSourceForRumor(rumor.id);
      const transport = {
        upload: async () => {
          throw new Error("使わない");
        },
        fetch: async ({ url }) => new Uint8Array(await (await fetch(url)).arrayBuffer()),
      };
      return { attachment: att, data: (await downloadMediaAttachment(group, att, source, { transport })).data };
    },
    close() {
      sync.unsubscribe();
      listening.unsubscribe?.();
      pool.close([RELAY]);
    },
  };
}

test("Marmot：はじめると鍵パッケージが出て、グループを作って招待し、marmot-ts の相手と話せる。相手からの招待も受けられ、開き直しても残り、ログアウトで消える", async () => {
  const me = user("e2e-marmot-me");
  const friend = user("e2e-marmot-friend");
  const stranger = user("e2e-marmot-nokp");
  await publish(me, { kind: 0, content: JSON.stringify({ name: me.name }) });
  await publish(friend, { kind: 0, content: JSON.stringify({ name: "マーモの友" }) });
  await publish(stranger, { kind: 0, content: JSON.stringify({ name: "未対応の人" }) });
  await publish(me, { kind: 3, tags: [["p", friend.pk]] });
  const peer = await marmotPeer(friend);
  await peer.publishKeyPackage();
  const page = await open(me);
  // SHOT=フォルダ：主な画面を撮って残す（見た目の確認用）
  const shot = async (name) => {
    if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, `marmot-${name}.png`) });
  };
  try {
    // はじめる：説明を読んで押すと、鍵パッケージ（kind 30443）がリレーに出る
    await goInApp(page, "/marmot");
    await page.getByRole("button", { name: "グループチャットをはじめる" }).waitFor({ timeout: 15_000 });
    await shot("1-intro");
    await page.getByRole("button", { name: "グループチャットをはじめる" }).click();
    await until(() => visible(page, "まだグループがありません"), "はじめたあと、空の一覧が出ない", 30_000);
    // 招待を受け取れる状態か（鍵パッケージを出せたか）を、一覧の上に出す
    await page.getByTestId("marmot-keypackage-ok").waitFor({ timeout: 20_000 });
    await shot("2-empty");
    let mine = [];
    await until(async () => (mine = await query({ kinds: [30443], authors: [me.pk] })).length > 0, "自分の鍵パッケージがリレーに出ない", 20_000);
    if (!/^[0-9a-f]{64}$/.test(mine[0].tags.find((t) => t[0] === "d")?.[1] ?? "")) throw new Error("鍵パッケージの d タグが、64 桁の 16 進数でない");

    // 作る：鍵パッケージのない人は招待できないと出て、作れない
    await page.getByRole("button", { name: "グループチャットを作る" }).click();
    await page.getByLabel("グループの名前").fill("のろしの会");
    await page.getByLabel("招待する人を探す").fill(nip19.npubEncode(stranger.pk));
    await page.getByLabel("招待する人を探す").press("Enter");
    await until(() => visible(page, "Marmot に対応したアプリを使っていません"), "鍵パッケージのない人を、招待できないと出さない", 20_000);
    if (!(await visible(page, "招待できない人を外してください"))) throw new Error("招待できない人がいるのに、作れるボタンになっている");
    await shot("3-new-blocked");
    await page.getByLabel("未対応の人 を外す").click();
    await page.getByLabel("招待する人を探す").fill(nip19.npubEncode(friend.pk));
    await page.getByLabel("招待する人を探す").press("Enter");
    await until(() => visible(page, "招待できます"), "鍵パッケージのある人を、招待できると出さない", 20_000);
    await shot("4-new-ok");
    await page.getByRole("button", { name: "2 人ではじめる" }).click();
    await page.getByLabel("グループに書く").waitFor({ timeout: 30_000 });

    // 相手（marmot-ts）に招待が届いて参加でき、両方向に話せる
    const theirs = await peer.join();
    if (theirs.snapshot.groupData?.name !== "のろしの会") throw new Error(`相手に見えるグループの名前が違う：${theirs.snapshot.groupData?.name}`);
    const id = theirs.idStr;
    await page.getByLabel("グループに書く").fill("こんにちは、マーモット");
    await page.getByRole("button", { name: "送る", exact: true }).click();
    await until(async () => (await peer.texts(id)).includes("こんにちは、マーモット"), "アプリから送ったひとことが、相手に届かない", 20_000);
    await until(async () => !(await visible(page, "送信中…")), "送れたのに「送信中」のまま");
    await peer.say(id, "やあ、のろし");
    await until(() => visible(page, "やあ、のろし"), "相手のひとことが、アプリに出ない", 20_000);
    await shot("5-chat");

    // リレーに出たグループのイベント（445）は、使い捨ての鍵で署名し、参加者の公開鍵を出さない
    const wire = await query({ kinds: [445] });
    if (wire.length < 2) throw new Error("グループのイベント（kind 445）がリレーに出ていない");
    for (const e of wire) {
      if (e.pubkey === me.pk || e.pubkey === friend.pk) throw new Error("kind 445 を、自分の鍵で署名している");
      if (e.tags.some((t) => t[0] === "p") || /こんにちは|のろしの会/.test(e.content)) throw new Error("kind 445 に、参加者や中身がそのまま出ている");
    }

    // メンバーと設定：名前を変えると、相手にも伝わる
    await page.getByLabel("メンバーと設定").click();
    await until(() => visible(page, "メンバー（2 人）"), "メンバーの一覧が出ない");
    await shot("6-settings");
    await page.getByLabel("グループの名前").fill("のろしの会 2");
    await page.getByRole("button", { name: "名前と説明を変える" }).click();
    await until(() => theirs.snapshot.groupData?.name === "のろしの会 2", "変えた名前が、相手に伝わらない", 20_000);

    // 相手からの招待：一覧に出て、参加すると話せる
    const room = await peer.client.groups.create("友の部屋", { relays: [RELAY], invitees: [await peer.keyPackageOf(me.pk)] });
    await goInApp(page, "/marmot");
    await until(() => visible(page, "マーモの友 からの招待"), "相手からの招待が、一覧に出ない", 30_000);
    await shot("7-invite");
    await page.getByRole("button", { name: "友の部屋 に参加する" }).click();
    await page.getByLabel("グループに書く").waitFor({ timeout: 30_000 });
    await until(() => room.snapshot.members.length === 2, "相手から見て、2 人になっていない", 20_000);
    // アプリは参加した直後に自分の鍵を更新する（commit）。相手がそれを受け取ってから話す。
    // 相手は marmot-ts をそのまま使っていて、commit を処理している最中に送りはじめると、そのあとのひとことを読めなくなることがある
    // （marmot-ts 0.9.0 の競合。アプリの側は、関所＝src/nostr/marmot/gate.ts で重ねないようにしている）
    await until(() => room.snapshot.epoch >= 2n && room.convergenceStatus === "Settled", "アプリの鍵の更新（commit）が、相手に届かない", 20_000);
    await peer.say(room.idStr, "ようこそ");
    await until(() => visible(page, "ようこそ"), "招待されたグループのひとことが出ない", 20_000);
    await page.getByLabel("グループに書く").fill("おじゃまします");
    await page.getByRole("button", { name: "送る", exact: true }).click();
    await until(async () => (await peer.texts(room.idStr)).includes("おじゃまします"), "招待されたグループで送ったひとことが、相手に届かない", 20_000);

    // 見ていないあいだに届くと、DM のタブと一覧に未読が付く
    await goInApp(page, "/dm");
    await page.getByLabel(/^グループチャット/).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    await peer.say(room.idStr, "見ていないあいだのひとこと");
    await until(async () => (await page.getByLabel(/グループチャット（新着 1 件）/).filter({ visible: true }).count()) > 0, "見ていないあいだに届いても、未読が付かない", 20_000);
    await shot("8-dm-tab");

    // 開き直しても、グループと履歴が残る（鍵と履歴は、このブラウザの中にある）
    await page.reload();
    // DM のタブで開き直す。入り口の行に、未読の数が残っている
    await until(async () => (await page.getByLabel(/グループチャット（新着 1 件）/).filter({ visible: true }).count()) > 0, "開き直したら、未読の数が消えた", 30_000);
    await goInApp(page, "/marmot");
    await until(async () => (await visible(page, "のろしの会 2")) && (await visible(page, "友の部屋")), "開き直したら、グループが消えた", 30_000);
    await shot("9-list");
    await page.getByLabel(/^グループ のろしの会 2/).click();
    await until(async () => (await visible(page, "こんにちは、マーモット")) && (await visible(page, "やあ、のろし")), "開き直したら、履歴が消えた", 20_000);
    await peer.say(id, "開き直したあとも届く");
    await until(() => visible(page, "開き直したあとも届く"), "開き直したあと、新しいひとことが届かない", 20_000);

    // ログアウトすると、この端末の Marmot のデータ（グループの鍵・履歴）を消す
    const dbName = `noroshi-marmot-${me.pk}`;
    const has = () => page.evaluate(async (name) => (await indexedDB.databases()).some((d) => d.name === name), dbName);
    if (!(await has())) throw new Error("Marmot のデータの置き場（IndexedDB）が見つからない");
    await goInApp(page, "/settings?section=account");
    await page.getByRole("button", { name: /ログアウト/ }).filter({ visible: true }).first().click();
    await until(async () => !(await has()), "ログアウトしても、Marmot のデータが端末に残っている", 15_000);
  } finally {
    peer.close();
  }
  return page;
});


test("グループチャット（Marmot）：注意書きが出て、写真を暗号化して送り、リアクション・送信の取り消し・消える時間・解散が相手（marmot-ts）に伝わる", async () => {
  const me = user("e2e-mgroup-me");
  const friend = user("e2e-mgroup-friend");
  await publish(me, { kind: 0, content: JSON.stringify({ name: me.name }) });
  await publish(friend, { kind: 0, content: JSON.stringify({ name: "グルチャの友" }) });
  await publish(me, { kind: 3, tags: [["p", friend.pk]] });
  const peer = await marmotPeer(friend);
  await peer.publishKeyPackage();
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  const shot = async (name) => {
    if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, `mgroup-${name}.png`) });
  };
  try {
    await goInApp(page, "/marmot");
    await page.getByRole("button", { name: "グループチャットをはじめる" }).waitFor({ timeout: 15_000 });
    // 注意書き：Marmot 対応のアプリどうしでだけ話せる
    if (!(await visible(page, "Marmot 対応のアプリどうしで話せます"))) throw new Error("はじめる画面に、Marmot 対応のアプリが要るという注意書きがない");
    await page.getByRole("button", { name: "グループチャットをはじめる" }).click();
    await until(() => visible(page, "まだグループがありません"), "はじめたあと、空の一覧が出ない", 30_000);
    await page.getByRole("button", { name: "グループチャットを作る" }).click();
    await page.getByLabel("グループの名前").fill("写真の会");
    await page.getByLabel("招待する人を探す").fill(nip19.npubEncode(friend.pk));
    await page.getByLabel("招待する人を探す").press("Enter");
    await until(() => visible(page, "招待できます"), "鍵パッケージのある人を、招待できると出さない", 20_000);
    await page.getByRole("button", { name: "2 人ではじめる" }).click();
    await page.getByLabel("グループに書く").waitFor({ timeout: 30_000 });
    const theirs = await peer.join();
    const id = theirs.idStr;
    await until(() => theirs.convergenceStatus === "Settled", "相手のグループが落ち着かない", 20_000);

    // 写真：選ぶと送る前の欄に置き、ひとことと一緒に送る。管理者なので、写真を使えるようにしてから送る
    const file = path.join(ROOT, "assets/icon/icon-192.png");
    // 置き場（blobs）はほかの確認と共有で、同じ画像を平文で置く確認がある。この確認のあいだに増えたものだけを見る
    const blobsBefore = new Set(blobs.keys());
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真・動画を添える").click()]);
    await chooser.setFiles(file);
    await until(async () => (await page.getByTestId("marmot-staged").filter({ visible: true }).count()) === 1, "選んだ写真が、送る前の欄に置かれない");
    await page.getByLabel("グループに書く").fill("のろしの写真");
    await page.getByRole("button", { name: "送る", exact: true }).click();
    let photo;
    await until(async () => !!(photo = (await peer.rumors(id, 9)).find((r) => r.content === "のろしの写真" && r.tags.some((t) => t[0] === "imeta"))), "写真のひとことが、相手に届かない", 40_000);
    if (!theirs.snapshot.groupData?.encryptedMedia) throw new Error("相手のグループで、写真が使えるようになっていない");
    const got = await peer.media(id, photo);
    const original = new Uint8Array(fs.readFileSync(file));
    if (bytesToHex(sha256(got.data)) !== bytesToHex(sha256(original))) throw new Error("相手が復号した写真が、送った写真と違う");
    const plainHash = bytesToHex(sha256(original));
    if (blobs.has(plainHash) && !blobsBefore.has(plainHash)) throw new Error("Blossom に、暗号化していない写真が置かれた");
    await until(async () => (await page.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0, "送った写真が、アプリの吹き出しに出ない", 20_000);
    await shot("1-photo");

    // 相手のリアクションが、写真のひとことの下に出る
    await peer.react(id, photo, "❤️");
    await until(async () => (await page.getByLabel("❤️ 1（押すと同じものを付ける）").filter({ visible: true }).count()) > 0, "相手のリアクションが出ない", 20_000);

    // 相手のひとことに、アプリからリアクションを付ける
    await peer.say(id, "いい写真！");
    await until(() => visible(page, "いい写真！"), "相手のひとことが出ない", 20_000);
    const theirLine = (await peer.rumors(id, 9)).find((r) => r.content === "いい写真！");
    await page.getByRole("button", { name: "リアクションを付ける" }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "👍 を付ける" }).click();
    await until(async () => (await peer.rumors(id, 7)).some((r) => r.pubkey === me.pk && r.content === "👍" && r.tags.some((t) => t[0] === "e" && t[1] === theirLine.id)), "アプリのリアクションが、相手に届かない", 20_000);
    await until(async () => (await page.getByLabel("👍 1（押すと取り消す）").filter({ visible: true }).count()) > 0, "付けたリアクションが、自分の画面に出ない", 20_000);
    await shot("2-reactions");

    // 送信の取り消し：自分のひとことを取り消すと、相手に kind 5 が届き、自分の画面から消える
    await page.getByLabel("グループに書く").fill("まちがえたひとこと");
    await page.getByRole("button", { name: "送る", exact: true }).click();
    let wrong;
    await until(async () => !!(wrong = (await peer.rumors(id, 9)).find((r) => r.content === "まちがえたひとこと")), "ひとことが相手に届かない", 20_000);
    await until(async () => !(await visible(page, "送信中…")), "送れたのに「送信中」のまま");
    await page.getByRole("button", { name: "リアクションを付ける" }).filter({ visible: true }).first().click();
    await page.getByText("送信を取り消す", { exact: true }).click();
    await until(async () => (await peer.rumors(id, 5)).some((r) => r.pubkey === me.pk && r.tags.some((t) => t[0] === "e" && t[1] === wrong.id)), "取り消しが、相手に届かない", 20_000);
    await until(async () => !(await visible(page, "まちがえたひとこと")), "取り消したひとことが、自分の画面に残っている", 20_000);

    // メンバーと設定：消えるメッセージの時間が、相手にも伝わる
    await page.getByLabel("メンバーと設定").click();
    await until(() => visible(page, "メンバー（2 人）"), "メンバーの一覧が出ない");
    if (!(await visible(page, "このグループでは、写真・動画を送れます（端末の中で暗号化してから置きます。サーバーには暗号文しか置かれません）"))) throw new Error("写真を使えるグループなのに、設定にそう出ない");
    await page.getByLabel("消えるメッセージ：24 時間").click();
    await until(() => theirs.snapshot.groupData?.messageRetention === 86400n, "消えるメッセージの時間が、相手に伝わらない", 20_000);
    // 選んだ時間の札は、選んだ形（押せない）になる
    await until(() => page.getByLabel("消えるメッセージ：24 時間").isDisabled(), "消える時間を決めたことが、設定に出ない", 10_000);
    await shot("3-settings");

    // 解散：確かめのあと、相手のグループも解散になる
    await until(() => theirs.convergenceStatus === "Settled", "相手のグループが落ち着かない", 20_000);
    await page.getByRole("button", { name: "グループを解散する" }).click();
    await until(() => theirs.status === "disbanded", "解散が、相手に伝わらない", 40_000);
    await until(() => visible(page, "グループを解散しました"), "解散したと出ない", 20_000);
  } finally {
    peer.close();
  }
  return page;
});

// ─── 遊び機能（docs/roadmap.md のフェーズ 2〜10）の確認は、この下に足す ───────────────
// 足すとき：下の「ここより上に足す」の行のすぐ上に、まとまりごとに続けて書く（ほかの人の確認の途中に差し込まない）。
// 使える部品：open(me, { prefs, play: { 機能の id: true } })・turnOnPlay・goInApp・until・user・profile・publish など（上のほうにある）

test("足あと・「見ました」は、はじめはオフ：選んでいない人がプロフィールを見ても、相手に何も送らない", async () => {
  const visitor = user("e2e-foot-off-visitor");
  const owner = user("e2e-foot-off-owner");
  await Promise.all([profile(visitor), profile(owner)]);
  await contacts(visitor, [owner]);
  await publish(owner, { kind: 10050, content: "", tags: [["relay", RELAY]] });
  await note(owner, "足あとを残さない相手の投稿", 30);
  const page = await openFresh();
  await openLoginMethods(page);
  await page.getByText("秘密鍵を入れる").first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(visitor.sk));
  await page.getByText("保存せずにログイン").first().click();
  await until(() => visible(page, "足あとを残さない相手の投稿"), "フォローの人の投稿が出ない", 15_000);
  await page.getByText("e2e-foot-off-owner", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "フォロワー"), "プロフィールが開かない");
  // 足あとは 3 秒ほど見ると送る作り。十分に待っても、封筒が 1 つも出ていないこと
  await page.waitForTimeout(6000);
  const wraps = (await query({ kinds: [1059], "#p": [owner.pk] })).filter((e) => e.tags.some((t) => t[0] === "k" && (t[1] === "2771" || t[1] === "2772")));
  if (wraps.length > 0) throw new Error("足あとを選んでいないのに、相手に封筒を送った");
  return page;
});

// ── 遊び機能「投稿を作る」の 2（post2）：合言葉投稿・俳句モード・語尾フィルター・酔っ払いガード・タイプライター音・投稿ルーレット・使い捨て投稿

/** 投稿画面の「のろしを上げる」を押す */
const post2Send = (page) => page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
/** 投稿画面の設定の札（遊びの札）を押す */
/** 投稿画面の設定の札（遊びの札）。「そのほか」を開いてから数える・押す */
const post2Chip = (page, name) => {
  const loc = () => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  return {
    count: async () => (await openComposeMore(page), loc().count()),
    click: async () => (await openComposeMore(page), loc().click()),
  };
};

test("合言葉投稿（遊び機能・初期オフ）：札「合言葉で包む」で本文を包んで上げ（noroshi-secret）、合言葉を入れた人だけが読める。違う合言葉では開かない", async () => {
  const me = user("e2e-secret-me");
  const friend = user("e2e-secret-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(friend, [me]);
  const page = await open(me);
  // 初期オフ：投稿画面に札がない
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").waitFor({ timeout: 15_000 });
  if ((await post2Chip(page, "合言葉で包む").count()) > 0) throw new Error("オフなのに、投稿画面に「合言葉で包む」の札がある");

  await turnOnPlay(page, { secretWord: true });
  await page.goto(`${BASE}/compose`);
  const secretText = "集合は 19 時、丘の上で 🔥";
  await page.getByLabel("投稿の本文").fill(secretText);
  await post2Chip(page, "合言葉で包む").click();
  await until(() => visible(page, "短い合言葉は総当たりで破られます。本当の秘密には DM を"), "札を押しても、合言葉の欄と注意が出ない");
  // 合言葉がなければ送らない（打った文は残る）
  await post2Send(page);
  await until(() => visible(page, "合言葉を 4 文字以上で入れてください"), "合言葉なしで押しても、わけを出さない");
  await page.getByLabel("合言葉", { exact: true }).fill("のろし台");
  await page.getByLabel("合言葉のヒント").fill("丘の上の台");
  await post2Send(page);
  let ev;
  await until(async () => !!(ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "noroshi-secret"))), "合言葉で包んだ投稿がリレーに届かない", 20_000);
  if (!ev.tags.some((t) => t[0] === "noroshi-secret" && t[1] === "v1")) throw new Error("印（noroshi-secret v1）が違う");
  if (ev.tags.find((t) => t[0] === "noroshi-secret-hint")?.[1] !== "丘の上の台") throw new Error("ヒントのタグが違う");
  const [notice, line, ...more] = ev.content.split("\n");
  if (notice !== "🔑 合言葉で読める投稿です（Noroshi）" || !line?.startsWith("noroshi-secret:v1:") || more.length > 0) throw new Error(`本文の形が違う：${ev.content.slice(0, 80)}`);
  if (ev.content.includes("19 時") || ev.content.includes("のろし台")) throw new Error("本文か合言葉が、そのままリレーに出ている");
  // 仕様書（docs/custom-events.md）どおりの形か：ここでは Noroshi のコードを使わずに開ける（scrypt → XChaCha20-Poly1305）
  const { scryptAsync } = await import("@noble/hashes/scrypt.js");
  const { xchacha20poly1305 } = await import("@noble/ciphers/chacha.js");
  const raw = Buffer.from(line.slice("noroshi-secret:v1:".length), "base64url");
  const enc = new TextEncoder();
  const key = await scryptAsync(enc.encode("のろし台"), raw.subarray(0, 16), { N: 2 ** 15, r: 8, p: 1, dkLen: 32 });
  const opened = new TextDecoder().decode(xchacha20poly1305(key, raw.subarray(16, 40), enc.encode("noroshi-secret:v1:")).decrypt(raw.subarray(40)));
  if (opened !== secretText) throw new Error(`仕様書どおりに開けたものが、書いた文と違う：${opened}`);

  // 読む人（機能がオン）：本文の代わりに合言葉の欄が出る。違う合言葉では開かず、正しい合言葉で読める
  const page2 = await open(friend, { play: { secretWord: true } });
  const card = page2.getByTestId("note-secret").filter({ visible: true }).first();
  await until(async () => (await card.count()) > 0, "合言葉で読める投稿の枠が出ない", 20_000);
  await until(() => visible(page2, "ヒント：丘の上の台"), "ヒントが出ない");
  if (await visible(page2, /noroshi-secret:v1:/)) throw new Error("包んだ文（読めない 1 行）が、そのまま出ている");
  const field = page2.getByLabel("合言葉を入れる").filter({ visible: true }).first();
  await field.click();
  await field.fill("ちがう合言葉");
  await page2.getByRole("button", { name: "開ける", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page2, "合言葉が違います"), "違う合言葉で、わけを出さない", 15_000);
  if ((await page2.getByTestId("note-secret-plain").count()) > 0) throw new Error("違う合言葉で開いた");
  // 欄・ボタンを押しても、投稿（スレッド）を開かない
  if (new URL(page2.url()).pathname !== "/") throw new Error(`合言葉の欄を押したら、画面が移った（${page2.url()}）`);
  await field.fill("のろし台");
  await page2.getByRole("button", { name: "開ける", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page2.getByTestId("note-secret-plain").filter({ visible: true }).first().innerText().catch(() => "")) === secretText, "正しい合言葉で、本文が出ない", 15_000);
  // 合言葉・開けた本文を、端末に残さない
  const stored = await page2.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join("\n"));
  if (stored.includes("のろし台") || stored.includes("19 時")) throw new Error("合言葉か開けた本文が、端末に保存されている");
  // 「しまう」で、また合言葉の欄に戻る
  await page2.getByRole("button", { name: "しまう", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page2.getByTestId("note-secret-plain").count()) === 0, "しまっても、本文が出たまま");
  if (process.env.E2E_SHOTS) await page2.screenshot({ path: path.join(process.env.E2E_SHOTS, "post2-secret.png") });
  page.errors.push(...page2.errors);
  return page;
});

test("俳句モード（遊び機能・初期オフ）：上五・中七・下五の欄で音を数え（漢字の句は、よみで）、noroshi-verse を付けて上げると、短冊（縦書き）で出る", async () => {
  const me = user("e2e-haiku-me");
  const friend = user("e2e-haiku-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  // 印は付いているが、リンクの入った本文：短冊にせず、ふつうの本文で出す
  await publish(friend, { kind: 1, created_at: now() - 60, content: "句のあとにリンク\nhttps://example.com/haiku", tags: [["noroshi-verse", "5-7-5"]] });
  const page = await open(me, { play: { haiku: true } });
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").waitFor({ timeout: 15_000 });
  await post2Chip(page, "俳句・川柳にする").click();
  await page.getByLabel("上五", { exact: true }).fill("ふるいけや");
  await page.getByLabel("中七", { exact: true }).fill("かわずとびこむ");
  const count = async (i) => (await page.getByTestId(`play-haiku-count-${i}`).filter({ visible: true }).first().innerText()).trim();
  await until(async () => (await count(0)) === "5/5" && (await count(1)) === "7/7", `かなの句の音の数が違う（${await count(0)}・${await count(1)}）`);
  // 漢字の句：よみを入れるまでは数えきれない（「+」が付く）。よみを入れると数えられる
  await page.getByLabel("下五", { exact: true }).fill("水の音");
  await until(async () => (await count(2)) === "1+/5", `漢字の句の表示が違う（${await count(2)}）`);
  await until(() => visible(page, "漢字・英数字の句は、よみを入れると数えられます（このままでも送れます）"), "よみが要ることを出していない");
  await page.getByLabel("下五のよみ（かな）").fill("みずのおと");
  await until(async () => (await count(2)) === "5/5", `よみで数えた音の数が違う（${await count(2)}）`);
  await until(() => visible(page, "5・7・5 にそろっています"), "そろったことを出していない");
  // 3 つの欄は、本文の 1〜3 行目そのもの
  const body = await page.getByLabel("投稿の本文").inputValue();
  if (body !== "ふるいけや\nかわずとびこむ\n水の音") throw new Error(`欄で打った句が、本文に入っていない：${JSON.stringify(body)}`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "post2-haiku-compose.png") });
  await post2Send(page);
  let ev;
  await until(async () => !!(ev = (await query({ kinds: [1], authors: [me.pk] }))[0]), "俳句がリレーに届かない", 20_000);
  if (ev.content !== "ふるいけや\nかわずとびこむ\n水の音") throw new Error(`本文が 3 行の文でない：${JSON.stringify(ev.content)}`);
  if (!ev.tags.some((t) => t[0] === "noroshi-verse" && t[1] === "5-7-5")) throw new Error("印（noroshi-verse 5-7-5）が付いていない");
  if (ev.content.includes("みずのおと")) throw new Error("よみ（数えるためだけのもの）が、本文に入っている");
  // ホーム：短冊で出る（句ごとに 1 列）。リンクの入ったものは短冊にしない
  const strip = page.getByTestId("note-tanzaku").filter({ visible: true });
  await until(async () => (await strip.count()) === 1, `短冊の数が違う（${await strip.count()}）`, 20_000);
  if ((await strip.first().getByTestId("note-tanzaku-column").count()) !== 3) throw new Error("短冊の列が 3 つでない");
  if ((await strip.first().getAttribute("aria-label")) !== "短冊：ふるいけや\nかわずとびこむ\n水の音") throw new Error(`短冊の読み上げが違う：${await strip.first().getAttribute("aria-label")}`);
  // 縦書き：1 列は幅より高い
  const box = await strip.first().getByTestId("note-tanzaku-column").nth(1).boundingBox();
  if (!box || box.height < box.width * 3) throw new Error(`句が縦に並んでいない（${box?.width}×${box?.height}）`);
  await until(() => visible(page, "句のあとにリンク"), "リンクの入った句が、ふつうの本文で出ていない");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "post2-haiku.png") });
  return page;
});

test("語尾フィルター（遊び機能・初期オフ）：口調を選んで「変換する」を押すと本文が変わり（リンクは変えない）、「元に戻す」で戻る。送るときに勝手には変えない", async () => {
  const me = user("e2e-dialect-me");
  await profile(me);
  const page = await open(me, { play: { dialect: true } });
  await page.goto(`${BASE}/compose`);
  const input = page.getByLabel("投稿の本文");
  const original = "今日はいい天気です。ありがとう https://example.com/desu";
  await input.fill(original);
  await post2Chip(page, "語尾を変える").click();
  await page.getByRole("radio", { name: "口調：武士語" }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "変換する", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await input.inputValue()) === "今日はいい天気でござる。かたじけない https://example.com/desu", `武士語に変わらない：${await input.inputValue()}`);
  // 続けて別の口調：変える前の文から変える（武士語にした文を、さらに関西弁にしない）
  await page.getByRole("radio", { name: "口調：関西弁" }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "変換する", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await input.inputValue()) === "今日はええ天気や。おおきに https://example.com/desu", `関西弁に変わらない：${await input.inputValue()}`);
  await page.getByRole("button", { name: "元に戻す", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await input.inputValue()) === original, `元に戻らない：${await input.inputValue()}`);
  // 札をオンにしたままでも、送るときに勝手には変えない
  await post2Send(page);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === original), "元の文のまま届かない", 20_000);
  return page;
});

test("酔っ払いガード（遊び機能・初期オフ）：決めた時間帯に投稿すると計算問題が出て、まちがえると送らず（文は残る）、正しく答えると送る。時間帯の外では出ない", async () => {
  const me = user("e2e-drunk-me");
  await profile(me);
  const h = new Date().getHours();
  const page = await open(me, { play: { drunkGuard: true }, playOpts: { drunkGuard: { from: h, to: (h + 2) % 24 } } });
  await page.goto(`${BASE}/compose`);
  const input = page.getByLabel("投稿の本文");
  await input.fill("夜おそくのひとこと");
  const quiz = async () => {
    let m = null;
    await until(async () => {
      const titles = await page.getByText(/^酔っ払いガード：\d+ ＋ \d+ は？$/).filter({ visible: true }).allInnerTexts();
      m = /：(\d+) ＋ (\d+) は/.exec(titles[0] ?? "");
      return !!m;
    }, "計算問題が出ない");
    return Number(m[1]) + Number(m[2]);
  };
  const choice = (n) => page.getByRole("button", { name: String(n), exact: true }).filter({ visible: true });
  await post2Send(page);
  let answer = await quiz();
  if ((await choice(answer).count()) !== 1) throw new Error("選択肢に、正しい答えがない");
  // まちがえる：送らない・打った文は残る
  let wrong = null;
  for (const d of [10, -10, 1, -1, 2, -2, 11, -9]) if ((await choice(answer + d).count()) > 0) wrong = answer + d;
  if (wrong === null) throw new Error("まちがいの選択肢が見つからない");
  await choice(wrong).first().click();
  await until(() => visible(page, /ちがいます。投稿は送っていません/), "まちがえたときの知らせが出ない");
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("まちがえたのに、送った");
  if ((await input.inputValue()) !== "夜おそくのひとこと") throw new Error("まちがえたら、打った文が消えた");
  // 答えずに閉じる：送らない
  await post2Send(page);
  await quiz();
  // シートの × で閉じる（Escape は、シートが出てくる途中だと受け取られないことがある）
  await page.getByRole("button", { name: "閉じる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await page.getByText(/^酔っ払いガード：\d+ ＋ \d+ は？$/).filter({ visible: true }).count()) === 0, "計算問題のシートが閉じない");
  await sleep(2500);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("答えずに閉じたのに、送った");
  // 正しく答える：送る
  await post2Send(page);
  answer = await quiz();
  await choice(answer).first().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "夜おそくのひとこと"), "正しく答えても、届かない", 20_000);
  // 時間帯の外：問題を出さずに送る
  await page.evaluate(([from, to]) => localStorage.setItem("noroshi.play.opts.v1", JSON.stringify({ state: { opts: { drunkGuard: { from, to } } }, version: 1 })), [(h + 2) % 24, (h + 4) % 24]);
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("昼のひとこと");
  await post2Send(page);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "昼のひとこと"), "時間帯の外なのに、すぐ届かない", 20_000);
  if (await visible(page, /^酔っ払いガード：/)) throw new Error("時間帯の外なのに、計算問題を出した");
  return page;
});

test("タイプライター音（遊び機能・初期オフ）：投稿を打つたびに打鍵の音（続けて打っても 60ms に 1 回まで）、送るときにベルの音。オフでは鳴らない", async () => {
  const me = user("e2e-type-me");
  await profile(me);
  const page = await open(me);
  const sounds = () => page.evaluate(() => window.__noroshiSound ?? []);
  const listen = () => page.evaluate(() => void (window.__noroshiSound = []));
  // 初期オフ：打っても鳴らない
  await page.goto(`${BASE}/compose`);
  await listen();
  await page.getByLabel("投稿の本文").pressSequentially("abc", { delay: 90 });
  if ((await sounds()).includes("key")) throw new Error("オフなのに、打鍵の音が鳴った");

  await turnOnPlay(page, { typeSound: true });
  await page.goto(`${BASE}/compose`);
  await listen();
  const input = page.getByLabel("投稿の本文");
  // ゆっくり打つ：1 文字ごとに鳴る
  await input.pressSequentially("katakata", { delay: 110 });
  const slow = (await sounds()).filter((s) => s === "key").length;
  if (slow < 6) throw new Error(`ゆっくり打っても、打鍵の音が足りない（8 文字で ${slow} 回）`);
  // まとめて入った文（貼り付け）は 1 回だけ。すぐ続けて入れても、重ねて鳴らさない
  await listen();
  await page.evaluate(() => {
    const el = document.querySelector('textarea[aria-label="投稿の本文"]');
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    for (const v of ["a", "ab", "abc", "abcd", "abcde", "abcdef"]) {
      set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  await sleep(300);
  const fast = (await sounds()).filter((s) => s === "key").length;
  if (fast < 1 || fast > 2) throw new Error(`続けて打ったときの打鍵の音の数が違う（6 回の入力で ${fast} 回。60ms に 1 回まで）`);
  // 送ると、ベルの音
  await input.fill("タイプライターで打った投稿");
  await listen();
  await post2Send(page);
  await until(async () => (await sounds()).includes("ding"), "送っても、ベルの音が鳴らない", 15_000);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "タイプライターで打った投稿"), "投稿が届かない", 20_000);
  return page;
});

test("投稿ルーレット（遊び機能・初期オフ）：下書きが 2 つ以上あるとボタンが出て、くじで 1 つ選んで投稿画面を開く（勝手に送らない・続けて同じものを選ばない）", async () => {
  const me = user("e2e-roulette-me");
  await profile(me);
  const page = await open(me);
  const texts = ["一つ目の下書き", "二つ目の下書き", "三つ目の下書き"];
  await page.evaluate(
    ([pk, list]) => localStorage.setItem("noroshi.drafts.v1", JSON.stringify(list.map((text, i) => ({ id: `e2e-roulette-${i}`, owner: pk, text, mentions: [], updatedAt: Date.now() - i * 1000 })))),
    [me.pk, texts],
  );
  // 初期オフ：ボタンがない
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "一つ目の下書き"), "下書きの一覧が出ない", 15_000);
  const spin = page.getByRole("button", { name: "ルーレットで選ぶ", exact: true }).filter({ visible: true });
  if ((await spin.count()) > 0) throw new Error("オフなのに、ルーレットのボタンがある");

  await turnOnPlay(page, { draftRoulette: true });
  let last = null;
  for (let round = 0; round < 4; round++) {
    await goInApp(page, "/drafts");
    await until(async () => (await spin.count()) > 0, "オンにしても、ルーレットのボタンが出ない", 15_000);
    await spin.first().click();
    const input = page.getByLabel("投稿の本文").filter({ visible: true }).first();
    let got = "";
    await until(async () => texts.includes((got = await input.inputValue().catch(() => ""))), "ルーレットを回しても、下書きの入った投稿画面が開かない", 15_000);
    if (got === last) throw new Error(`続けて同じ下書きを選んだ（${got}）`);
    last = got;
    // 選ぶだけで、送らない
    await sleep(400);
    if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("ルーレットが、勝手に送った");
    await page.keyboard.press("Escape");
    await sleep(300);
  }
  // 下書きが 1 つだけなら、ボタンを出さない
  await page.evaluate(([pk]) => localStorage.setItem("noroshi.drafts.v1", JSON.stringify([{ id: "e2e-roulette-only", owner: pk, text: "ひとつだけ", mentions: [], updatedAt: Date.now() }])), [me.pk]);
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "ひとつだけ"), "下書きの一覧が出ない（1 つ）", 15_000);
  if ((await spin.count()) > 0) throw new Error("下書きが 1 つなのに、ルーレットのボタンがある");
  return page;
});

test("使い捨て投稿（遊び機能・初期オフ・ブラウザと Mac アプリだけ）：確かめてから、その場で作った鍵で上げて鍵を捨てる。p タグを付けない・秘密鍵の入った文は送らない・1 分に 1 回まで", async () => {
  const me = user("e2e-burner-me");
  const friend = user("e2e-burner-friend");
  await Promise.all([profile(me), profile(friend)]);
  const page = await open(me);
  // 初期オフ：メニューに出ない・画面を開いても使えない
  await goInApp(page, "/me");
  await until(async () => (await page.getByLabel("機能をさがす").filter({ visible: true }).count()) > 0, "メニューが開かない", 15_000);
  if ((await page.getByRole("button", { name: /^使い捨て投稿/ }).filter({ visible: true }).count()) > 0) throw new Error("オフなのに、メニューに使い捨て投稿がある");
  await goInApp(page, "/burner");
  await until(() => visible(page, "使い捨て投稿はいまは使えません"), "オフのとき、わけを出していない", 10_000);

  await turnOnPlay(page, { burner: true });
  // メニューの遊び場は 2026-11-26 に外した。画面へ直に移る
  await goInApp(page, "/burner");
  await until(() => visible(page, "だれが書いたかは残りませんが、リレーには IP が見えます。消すことはできません。"), "注意の文が出ない", 10_000);
  const input = page.getByLabel("使い捨て投稿の本文").filter({ visible: true }).first();
  const send = page.getByRole("button", { name: "使い捨ての鍵で上げる", exact: true }).filter({ visible: true }).first();
  // このテストのあいだに届いた投稿（使い捨ての鍵はだれのものかわからないので、書いた人では絞れない）
  const recent = () => query({ kinds: [1], since: now() - 600 });
  // 秘密鍵の入った文は送らない（打った文は残る）
  const nsec = nip19.nsecEncode(generateSecretKey());
  await input.fill(`まちがえて貼った ${nsec}`);
  await send.click();
  await until(() => page.dialogs.some((d) => d.includes("秘密鍵が入っています")), "秘密鍵の入った文を、止めていない");
  await sleep(800);
  if ((await recent()).some((e) => e.content.includes("まちがえて貼った"))) throw new Error("秘密鍵の入った文を送った");
  // 上げる：確かめが出て、だれのものでもない鍵で届く
  const text = `名前のないひとこと nostr:${nip19.npubEncode(friend.pk)} #burner`;
  await input.fill(text);
  await send.click();
  let ev;
  await until(async () => !!(ev = (await recent()).find((e) => e.content === text)), "使い捨ての投稿がリレーに届かない", 20_000);
  if (!page.dialogs.some((d) => d.includes("使い捨ての鍵で上げますか"))) throw new Error("送る前に、確かめが出ていない");
  if (ev.pubkey === me.pk) throw new Error("自分の鍵で署名している");
  if (getEventHash(ev) !== ev.id) throw new Error("id が中身と合わない");
  if (ev.tags.some((t) => t[0] === "p" || t[0] === "e" || t[0] === "imeta")) throw new Error(`付けないはずのタグが付いている：${JSON.stringify(ev.tags)}`);
  await until(() => visible(page, "使い捨ての鍵で上げました。鍵は捨てました"), "上げた知らせが出ない");
  // 鍵を残さない：端末の保存に、使い捨ての公開鍵も nsec もない（ログインしているアカウントも増えない）
  const stored = await page.evaluate(() => Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`).join("\n"));
  if (stored.includes(ev.pubkey) || /nsec1[0-9a-z]{20,}/.test(stored)) throw new Error("使い捨ての鍵が、端末に残っている");
  // 1 分に 1 回まで
  await input.fill("続けてもうひとこと");
  await send.click();
  await until(() => visible(page, /使い捨て投稿は 1 分に 1 回までです/), "続けて上げようとしても、止めない");
  await sleep(1000);
  if ((await recent()).some((e) => e.content === "続けてもうひとこと")) throw new Error("1 分たたずに、2 つ目を上げた");
  // 開き直しても、1 分に 1 回までを守る
  await page.goto(`${BASE}/burner`);
  await page.getByLabel("使い捨て投稿の本文").filter({ visible: true }).first().fill("開き直してもうひとこと");
  await page.getByRole("button", { name: "使い捨ての鍵で上げる", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, /使い捨て投稿は 1 分に 1 回までです/), "開き直すと、続けて上げられる");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "post2-burner.png") });
  return page;
});

// ── 投稿の遊び（まとまり post1）：スクラッチ・手紙・サイコロとおみくじ・効果音・絵文字だけ・21 文字チャレンジ
// 札は投稿画面の「投稿の設定」の並び（components/compose/play）、表示は本文のまわり（components/note/play）

/** 投稿画面を開いて本文を入れる（開き直さない。window に置いた記録を残すため） */
async function post1Compose(page, text) {
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill(text);
}
/** 投稿の設定の札を押す */
const post1Chip = async (page, label) => (await openComposeMore(page), page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).first().click());
const post1Send = (page) => page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
/** 自分の kind 1 のうち、本文がこれのもの（リレーに届くまで待つ） */
async function post1Sent(me, content, label) {
  let ev;
  await until(async () => !!(ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === content)), label, 20_000);
  return ev;
}
/** この文が、読み上げ・操作から隠した枠（aria-hidden）の中にあるか */
const post1Hidden = (page, text) =>
  page
    .getByText(text)
    .filter({ visible: true })
    .first()
    .evaluate((el) => !!el.closest('[aria-hidden="true"]'));
/** id の i 番の 4 バイトから n 面を振る（docs/custom-events.md の決め方を、アプリのコードとは別に書いたもの） */
function post1Roll(id, sides, from = 0) {
  const limit = Math.floor(0x100000000 / sides) * sides;
  for (let i = from; i < 8; i++) {
    const v = parseInt(id.slice(i * 8, i * 8 + 8), 16);
    if (v < limit) return (v % sides) + 1;
  }
  return (parseInt(id.slice(from * 8, from * 8 + 8), 16) % sides) + 1;
}

test("スクラッチ投稿：札を選んで上げると閲覧注意と印のタグが付き、Noroshi では銀の面を横にこするとめくれる。「めくる」でも開く。オフではふつうの閲覧注意", async () => {
  const me = user("e2e-scratch-me");
  const friend = user("e2e-scratch-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  // 友だちのスクラッチ：本人が別に付けた閲覧注意もある（めくったあとに、いつもの閲覧注意が出る）
  await publish(friend, { kind: 1, created_at: now() - 60, content: "二重に隠した中身", tags: [["content-warning", "ネタバレ"], ["content-warning", "スクラッチ"], ["noroshi-scratch", "1"]] });
  const page = await open(me);
  await until(async () => (await page.getByTestId("scratch-cover").filter({ visible: true }).count()) === 1, "友だちのスクラッチ投稿に、銀の面が出ない", 15_000);

  // 札を選んで上げる（初期オン）。本文はそのまま、閲覧注意（NIP-36）と印のタグが付く
  await post1Compose(page, "スクラッチの中身のひみつ");
  await post1Chip(page, "スクラッチにする");
  await until(() => visible(page, "スクラッチで上げます"), "札をオンにしても、説明が出ない");
  await post1Send(page);
  const sent = await post1Sent(me, "スクラッチの中身のひみつ", "スクラッチ投稿がリレーに届かない（本文が変わった？）");
  if (!sent.tags.some((t) => t[0] === "content-warning" && t[1] === "スクラッチ")) throw new Error(`閲覧注意のタグがない：${JSON.stringify(sent.tags)}`);
  if (!sent.tags.some((t) => t[0] === "noroshi-scratch" && t[1] === "1")) throw new Error(`スクラッチの印のタグがない：${JSON.stringify(sent.tags)}`);

  // 自分の投稿も銀の面でおおわれる。中身は読み上げ・操作から隠れていて、閲覧注意の「もっと見る」は出ない
  const covers = page.getByTestId("scratch-cover").filter({ visible: true });
  await until(async () => (await covers.count()) === 2, "上げたスクラッチ投稿に、銀の面が出ない", 15_000);
  if (!(await post1Hidden(page, "スクラッチの中身のひみつ"))) throw new Error("おおっているのに、中身が読み上げから隠れていない");
  if ((await page.getByLabel(/^閲覧注意：スクラッチ/).filter({ visible: true }).count()) !== 0) throw new Error("スクラッチなのに、閲覧注意（理由：スクラッチ）の札が見えている");
  if (!(await visible(page, "こすってめくる"))) throw new Error("銀の面に「こすってめくる」が出ていない");

  // 縦に動かしはじめたら（スクロールしたい）、こすったと数えない。こするのは自分の投稿（いちばん上）の面
  // （一覧は行を位置で並べるので、DOM の順は画面の順と限らない）
  const boxes = (await Promise.all((await covers.all()).map((c) => c.boundingBox()))).filter(Boolean);
  const box = boxes.reduce((a, b) => (b.y < a.y ? b : a));
  const x0 = box.x + 8;
  const x1 = box.x + box.width - 8;
  await page.mouse.move(x0, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(x0, box.y + box.height - 6, { steps: 6 });
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(x1, box.y + box.height * 0.3, { steps: 10 });
    await page.mouse.move(x0, box.y + box.height * 0.7, { steps: 10 });
  }
  await page.mouse.up();
  await sleep(500);
  if ((await covers.count()) !== 2) throw new Error("縦に動かしはじめたのに、めくれた");
  if (page.url().includes("/thread/")) throw new Error("銀の面を押したら、投稿が開いた");

  // 横にこすると、半分ほどでめくれる。投稿は開かない
  await page.mouse.move(x0, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(x1, box.y + box.height * 0.25, { steps: 14 });
  await page.mouse.move(x0, box.y + box.height * 0.75, { steps: 14 });
  await page.mouse.move(x1, box.y + box.height * 0.75, { steps: 14 });
  await page.mouse.up();
  await until(async () => (await covers.count()) === 1, "横にこすっても、めくれない", 10_000);
  if (await post1Hidden(page, "スクラッチの中身のひみつ")) throw new Error("めくったのに、中身が隠れたまま");
  await sleep(400);
  if (page.url().includes("/thread/")) throw new Error("こすって離したら、投稿が開いた");

  // 「めくる」のボタンでも開く。本人が付けた閲覧注意は、めくったあとに出る
  await page.getByRole("button", { name: "スクラッチをめくる" }).filter({ visible: true }).first().click();
  await until(async () => (await covers.count()) === 0, "「めくる」を押しても、めくれない", 10_000);
  await until(async () => (await page.getByLabel(/^閲覧注意：ネタバレ。タップで表示/).filter({ visible: true }).count()) === 1, "本人が付けた閲覧注意が、めくったあとに出ない", 10_000);
  if (await visible(page, "二重に隠した中身")) throw new Error("本人が付けた閲覧注意の中身が、めくっただけで見えた");

  // めくったことは覚えている（投稿を開いて戻っても、銀の面に戻らない）
  await page.getByText("スクラッチの中身のひみつ").filter({ visible: true }).first().click();
  await until(() => page.url().includes("/thread/"), "めくった投稿の本文を押しても、開かない", 10_000);
  if ((await covers.count()) !== 0) throw new Error("開いた投稿で、また銀の面に戻った");
  await page.goBack();
  await until(() => visible(page, "スクラッチの中身のひみつ"), "戻ったら、めくった投稿が出ない", 10_000);
  if ((await covers.count()) !== 0) throw new Error("戻ったら、また銀の面に戻った");

  // オフにすると、ふつうの閲覧注意の投稿に見える。投稿画面の札も出ない
  await turnOnPlay(page, { scratch: false });
  await until(async () => (await page.getByLabel(/^閲覧注意：スクラッチ。タップで表示/).filter({ visible: true }).count()) === 1, "オフのとき、ふつうの閲覧注意として出ない", 15_000);
  if ((await covers.count()) !== 0) throw new Error("オフなのに、銀の面が出た");
  await post1Compose(page, "オフのとき");
  await openComposeMore(page);
  if ((await page.getByRole("button", { name: "スクラッチにする", exact: true }).filter({ visible: true }).count()) !== 0) throw new Error("オフなのに、投稿画面にスクラッチの札がある");
  return page;
});

test("手紙モード：宛先のない手紙は送れず、返信で選ぶと印のタグが付く。Noroshi では封筒で届き、押すと開く。自分あては紙吹雪。オフではふつうの投稿", async () => {
  const me = user("e2e-letter-me");
  const friend = user("e2e-letter-friend");
  const other = user("e2e-letter-other");
  await Promise.all([profile(me), profile(friend), profile(other)]);
  await contacts(me, [friend]);
  const target = await note(friend, "返事を待っています", 300);
  await publish(friend, { kind: 1, created_at: now() - 120, content: "あなたへの手紙の本文", tags: [["p", me.pk], ["noroshi-letter", "1"]] });
  await publish(friend, { kind: 1, created_at: now() - 90, content: "ほかの人への手紙の本文", tags: [["p", other.pk], ["noroshi-letter", "1"]] });
  // 宛先のない「手紙」は、ふつうの投稿として出す
  await publish(friend, { kind: 1, created_at: now() - 60, content: "宛先のない手紙の本文", tags: [["noroshi-letter", "1"]] });
  const page = await open(me);
  await until(() => visible(page, "宛先のない手紙の本文"), "宛先のない手紙が、ふつうの投稿として出ない", 15_000);
  const envelopes = page.getByTestId("letter-envelope").filter({ visible: true });
  await until(async () => (await envelopes.count()) === 2, "手紙が封筒で出ない", 15_000);
  if ((await visible(page, "あなたへの手紙の本文")) || (await visible(page, "ほかの人への手紙の本文"))) throw new Error("開ける前に、手紙の本文が見えている");
  await until(() => visible(page, "あなた さんへ"), "自分あての封筒に「あなた さんへ」が出ない");
  await until(() => visible(page, `${other.name} さんへ`), "封筒に宛先の名前が出ない", 15_000);

  // ほかの人あての手紙を開ける：本文が出る。紙吹雪は出ない
  await page.evaluate(() => (window.__noroshiFx = []));
  await page.getByRole("button", { name: new RegExp(`^${other.name} さんへの手紙を開ける`) }).click();
  await until(() => visible(page, "ほかの人への手紙の本文"), "封筒を押しても、本文が出ない");
  await sleep(600);
  if ((await page.evaluate(() => window.__noroshiFx.length)) > 0) throw new Error("ほかの人あての手紙で、紙吹雪を出した");
  // 自分あての手紙を開ける：本文と、紙吹雪
  await page.getByRole("button", { name: /^あなた さんへの手紙を開ける/ }).click();
  await until(() => visible(page, "あなたへの手紙の本文"), "自分あての封筒を押しても、本文が出ない");
  await until(async () => (await page.evaluate(() => window.__noroshiFx.join())) === "confetti", "自分あての手紙を開けても、紙吹雪が出ない", 10_000);
  if ((await envelopes.count()) !== 0) throw new Error("開けたのに、封筒が残っている");

  // 宛先のない手紙は送れない（わけを出す）
  const before = (await query({ kinds: [1], authors: [me.pk] })).length;
  await post1Compose(page, "宛先を入れていない手紙");
  await post1Chip(page, "手紙にする");
  await until(() => visible(page, /手紙は公開の投稿です/), "手紙の札に、公開の投稿であることを書いていない");
  if ((await page.getByTestId("letter-needs-recipient").filter({ visible: true }).count()) !== 1) throw new Error("宛先がないことを、札に出していない");
  await post1Send(page);
  await until(() => visible(page, /手紙には宛先が要ります/), "宛先のない手紙を、わけを出さずに止めた（または送った）");
  await sleep(800);
  if ((await query({ kinds: [1], authors: [me.pk] })).length !== before) throw new Error("宛先のない手紙を送った");

  // 返信で手紙にする：印のタグと、宛先（p タグ）が付く。本文はそのまま
  await page.goto(`${BASE}/compose?reply=${target.id}`);
  await page.getByLabel("返信の本文").fill("お返事の手紙です");
  await openComposeMore(page);
  await until(async () => (await page.getByRole("button", { name: "手紙にする", exact: true }).filter({ visible: true }).count()) > 0, "返信の画面に、手紙の札が出ない", 15_000);
  await post1Chip(page, "手紙にする");
  await until(() => visible(page, "手紙で上げます"), "札をオンにしても、説明が出ない");
  if ((await page.getByTestId("letter-needs-recipient").filter({ visible: true }).count()) !== 0) throw new Error("返信なのに、宛先がないと出た");
  await page.getByText("返信する", { exact: true }).filter({ visible: true }).last().click();
  const sent = await post1Sent(me, "お返事の手紙です", "返信の手紙がリレーに届かない");
  if (!sent.tags.some((t) => t[0] === "noroshi-letter" && t[1] === "1")) throw new Error(`手紙の印のタグがない：${JSON.stringify(sent.tags)}`);
  if (!sent.tags.some((t) => t[0] === "p" && t[1] === friend.pk)) throw new Error("手紙に、宛先の p タグがない");
  if (sent.tags.some((t) => t[0] === "content-warning")) throw new Error("手紙に、閲覧注意が付いた");

  // オフにすると、ふつうの投稿に見える。投稿画面の札も出ない
  await turnOnPlay(page, { letter: false });
  await until(async () => (await visible(page, "あなたへの手紙の本文")) && (await visible(page, "ほかの人への手紙の本文")), "オフのとき、手紙がふつうの投稿として出ない", 15_000);
  if ((await envelopes.count()) !== 0) throw new Error("オフなのに、封筒が出た");
  await post1Compose(page, "オフのとき");
  await openComposeMore(page);
  if ((await page.getByRole("button", { name: "手紙にする", exact: true }).filter({ visible: true }).count()) !== 0) throw new Error("オフなのに、投稿画面に手紙の札がある");
  return page;
});

test("サイコロ投稿・おみくじ投稿（初期オフ）：札を選んで上げると印のタグが付き、結果は投稿の id から決まって本文の下に出る。オフではふつうの投稿", async () => {
  const me = user("e2e-fortune-me");
  const friend = user("e2e-fortune-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  // 知らない値のサイコロには、札を出さない
  await publish(friend, { kind: 1, created_at: now() - 60, content: "七面のサイコロ", tags: [["noroshi-dice", "d7"]] });
  const page = await open(me);
  await until(() => visible(page, "七面のサイコロ"), "投稿が出ない", 15_000);
  // 初期オフ：投稿画面に札がない
  await post1Compose(page, "まだオフ");
  await sleep(300);
  for (const label of ["サイコロを振る", "おみくじを引く"])
    if ((await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) !== 0) throw new Error(`オフなのに、投稿画面に「${label}」がある`);

  await turnOnPlay(page, { dice: true, omikuji: true });
  await until(() => visible(page, "七面のサイコロ"), "投稿が出ない", 15_000);
  // サイコロ：d20 を選んで上げる
  await post1Compose(page, "サイコロを振ります");
  await post1Chip(page, "サイコロを振る");
  await page.getByRole("radio", { name: "サイコロ：d20" }).click();
  await until(async () => (await page.getByRole("radio", { name: "サイコロ：d20" }).getAttribute("aria-checked")) === "true", "d20 を選べない");
  await post1Send(page);
  const dice = await post1Sent(me, "サイコロを振ります", "サイコロ投稿がリレーに届かない（本文が変わった？）");
  if (!dice.tags.some((t) => t[0] === "noroshi-dice" && t[1] === "d20")) throw new Error(`サイコロのタグがない：${JSON.stringify(dice.tags)}`);
  if (dice.tags.some((t) => t[0] === "noroshi-omikuji")) throw new Error("選んでいないおみくじのタグが付いた");
  const roll = post1Roll(dice.id, 20);
  await until(async () => (await page.getByLabel(`サイコロ（d20）の目は ${roll}`, { exact: true }).filter({ visible: true }).count()) === 1, `サイコロの目が、id から決めた ${roll} になっていない`, 15_000);
  if ((await page.getByTestId("dice-badge").filter({ visible: true }).count()) !== 1) throw new Error("知らない値（d7）のサイコロに、札を出した");

  // おみくじ：運勢とひとことは id から
  await post1Compose(page, "おみくじを引きます");
  await post1Chip(page, "おみくじを引く");
  await post1Send(page);
  const omikuji = await post1Sent(me, "おみくじを引きます", "おみくじ投稿がリレーに届かない");
  if (!omikuji.tags.some((t) => t[0] === "noroshi-omikuji" && t[1] === "1")) throw new Error(`おみくじのタグがない：${JSON.stringify(omikuji.tags)}`);
  const pick = post1Roll(omikuji.id, 100, 2);
  const ranks = [["大吉", 16], ["中吉", 36], ["小吉", 56], ["吉", 78], ["末吉", 90], ["凶", 98], ["大凶", 100]];
  const rank = ranks.find(([, upTo]) => pick <= upTo)[0];
  await until(async () => (await page.getByLabel(new RegExp(`^おみくじは ${rank}。.+`)).filter({ visible: true }).count()) === 1, `おみくじの運勢が、id から決めた「${rank}」になっていない`, 15_000);

  // 開き直しても同じ結果。オフにすると、札は出ない（本文は、ふつうの投稿として出る）
  await turnOnPlay(page, {});
  await until(async () => (await visible(page, "サイコロを振ります")) && (await visible(page, "おみくじを引きます")), "オフのとき、ふつうの投稿として出ない", 15_000);
  if ((await page.getByTestId("dice-badge").count()) + (await page.getByTestId("omikuji-badge").count()) !== 0) throw new Error("オフなのに、結果の札が出た");
  await turnOnPlay(page, { dice: true, omikuji: true });
  await until(async () => (await page.getByLabel(`サイコロ（d20）の目は ${roll}`, { exact: true }).filter({ visible: true }).count()) === 1, "開き直したら、サイコロの目が変わった", 15_000);
  await until(async () => (await page.getByLabel(new RegExp(`^おみくじは ${rank}。`)).filter({ visible: true }).count()) === 1, "開き直したら、おみくじの運勢が変わった", 15_000);
  return page;
});

test("効果音付き投稿（初期オフ）：音を選んで上げると名前のタグが付き、札を押すと鳴る。投稿を開くと 1 回だけ自動で鳴る。知らない名前・オフでは札を出さない", async () => {
  const me = user("e2e-sound-me");
  const friend = user("e2e-sound-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  // 付けられない音（通知の音）・知らない名前には、札を出さない
  await publish(friend, { kind: 1, created_at: now() - 60, content: "通知の音を付けた投稿", tags: [["noroshi-sound", "alert"]] });
  const page = await open(me, { play: { soundPost: true } });
  await until(() => visible(page, "通知の音を付けた投稿"), "投稿が出ない", 15_000);
  await page.evaluate(() => (window.__noroshiSound = []));
  await post1Compose(page, "音の出る投稿です");
  await post1Chip(page, "効果音を付ける");
  // 選んだ音を、その場で聞かせる
  await page.getByRole("radio", { name: "効果音：たき火" }).click();
  await until(async () => (await page.evaluate(() => window.__noroshiSound.join())) === "crackle", "音を選んでも、ためしに鳴らさない");
  await post1Send(page);
  const sent = await post1Sent(me, "音の出る投稿です", "効果音付き投稿がリレーに届かない（本文が変わった？）");
  if (!sent.tags.some((t) => t[0] === "noroshi-sound" && t[1] === "crackle")) throw new Error(`効果音のタグがない：${JSON.stringify(sent.tags)}`);

  // 一覧では、押すまで鳴らさない。札を押すと鳴る（投稿は開かない）
  const badge = page.getByTestId("sound-badge").filter({ visible: true });
  await until(async () => (await badge.count()) === 1, "効果音の札が出ない（または、知らない名前の投稿にも出た）", 15_000);
  // 上げたときの「送った」の音が鳴り終わるのを待ってから、記録を空にする
  await sleep(1200);
  await page.evaluate(() => (window.__noroshiSound = []));
  await sleep(800);
  if ((await page.evaluate(() => window.__noroshiSound.length)) > 0) throw new Error("一覧で、押していないのに鳴らした");
  await badge.first().click();
  await until(async () => (await page.evaluate(() => window.__noroshiSound.join())) === "crackle", "札を押しても鳴らない");
  if (page.url().includes("/thread/")) throw new Error("札を押したら、投稿が開いた");

  // 投稿を開く（スレッドの主役）と、1 回だけ自動で鳴る
  await page.evaluate(() => (window.__noroshiSound = []));
  await page.getByText("音の出る投稿です").filter({ visible: true }).first().click();
  await until(() => page.url().includes("/thread/"), "投稿が開かない", 10_000);
  await until(async () => (await page.evaluate(() => window.__noroshiSound.join())) === "crackle", "投稿を開いても、自動で鳴らない", 10_000);
  await sleep(1500);
  if ((await page.evaluate(() => window.__noroshiSound.join())) !== "crackle") throw new Error("開いた投稿で、2 回以上鳴らした");

  // オフにすると、札は出ない（開いても鳴らない）
  await turnOnPlay(page, {});
  await until(() => visible(page, "音の出る投稿です"), "オフのとき、ふつうの投稿として出ない", 15_000);
  if ((await page.getByTestId("sound-badge").count()) !== 0) throw new Error("オフなのに、効果音の札が出た");
  await page.evaluate(() => (window.__noroshiSound = []));
  await page.getByText("音の出る投稿です").filter({ visible: true }).first().click();
  await until(() => page.url().includes("/thread/"), "投稿が開かない", 10_000);
  await sleep(1200);
  if ((await page.evaluate(() => window.__noroshiSound.length)) > 0) throw new Error("オフなのに、開いたら鳴った");
  return page;
});

test("絵文字だけ投稿（初期オフ）：札をオンにすると絵文字のほかは打てず、前に打った文は「絵文字のほかを消す」で消せる。上がるのはふつうの投稿", async () => {
  const me = user("e2e-emojionly-me");
  await profile(me);
  const page = await open(me);
  await post1Compose(page, "まだオフ");
  await sleep(300);
  await openComposeMore(page);
  if ((await page.getByRole("button", { name: "絵文字だけにする", exact: true }).filter({ visible: true }).count()) !== 0) throw new Error("オフなのに、投稿画面に「絵文字だけ」の札がある");

  await turnOnPlay(page, { emojiOnly: true });
  const input = page.getByLabel("投稿の本文");
  // 前に打ってあった文は、札をオンにしても勝手に消さない。そのままでは送れない
  await post1Compose(page, "こんにちは🔥");
  await post1Chip(page, "絵文字だけにする");
  await until(() => visible(page, "絵文字だけで上げます"), "札をオンにしても、説明が出ない");
  if ((await input.inputValue()) !== "こんにちは🔥") throw new Error("札をオンにしただけで、打ってあった文を消した");
  await post1Send(page);
  await until(() => visible(page, /絵文字だけにしてください/), "絵文字でない文が残っているのに、わけを出さずに止めた（または送った）");
  await page.getByRole("button", { name: "絵文字のほかを消す" }).filter({ visible: true }).first().click();
  await until(async () => (await input.inputValue()) === "🔥", "「絵文字のほかを消す」で、絵文字だけにならない");
  // 打っても、絵文字のほかは入らない（つないだ絵文字・国旗・カスタム絵文字は入る）
  await input.fill("abc🔥かな🎉 123 👨‍👩‍👧🇯🇵 :noroshi_iine: !");
  await until(async () => (await input.inputValue()) === "🔥🎉  👨‍👩‍👧🇯🇵 :noroshi_iine: ", `絵文字のほかが入った：${await input.inputValue()}`);
  await input.fill("🍣🍵\n🍡");
  await post1Send(page);
  const sent = await post1Sent(me, "🍣🍵\n🍡", "絵文字だけの投稿がリレーに届かない");
  if (sent.tags.some((t) => String(t[0]).startsWith("noroshi-"))) throw new Error(`絵文字だけ投稿に、独自のタグが付いた：${JSON.stringify(sent.tags)}`);
  if ((await query({ kinds: [1], authors: [me.pk] })).length !== 1) throw new Error("絵文字でない文の投稿も上がった");
  // 札を外すと、ふつうに打てる
  await post1Compose(page, "");
  await input.fill("ふつうの文も打てる");
  if ((await input.inputValue()) !== "ふつうの文も打てる") throw new Error("札をオンにしていないのに、文字が打てない");
  return page;
});

test("21 文字チャレンジ（初期オフ）：ちょうど 21 文字のときだけ送れ、リレーに届いたら達成を数えて紙吹雪。本当に 21 文字の投稿にだけ「21」の札が出る", async () => {
  const me = user("e2e-c21-me");
  const friend = user("e2e-c21-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const exact = "のろしを上げて、遠くの丘の仲間へ知らせよう";
  if ([...exact].length !== 21) throw new Error("確認の文が 21 文字でない");
  // 印だけ付けた、21 文字でない投稿には、札を出さない。添付の URL は数えない
  await publish(friend, { kind: 1, created_at: now() - 90, content: "印だけ付けた、短い投稿", tags: [["noroshi-challenge21", "1"]] });
  const theirs = "友だちも二十一文字ちょうどで書いてみたよ！";
  if ([...theirs].length !== 21) throw new Error("確認の文（友だち）が 21 文字でない");
  await publish(friend, { kind: 1, created_at: now() - 60, content: `${theirs}\nhttps://example.com/a`, tags: [["noroshi-challenge21", "1"]] });
  const page = await open(me, { play: { challenge21: true } });
  await until(() => visible(page, "印だけ付けた、短い投稿"), "投稿が出ない", 15_000);
  await until(async () => (await page.getByTestId("challenge21-badge").filter({ visible: true }).count()) === 1, "21 文字の投稿にだけ札が出る、になっていない", 15_000);

  await page.evaluate(() => (window.__noroshiFx = []));
  await post1Compose(page, exact.slice(0, 20));
  await post1Chip(page, "21 文字チャレンジに挑む");
  const count = page.getByTestId("challenge21-count").filter({ visible: true });
  await until(async () => ((await count.textContent()) ?? "").replace(/\s/g, "") === "20/21", "文字数が出ない");
  if (!(await visible(page, "あと 1 文字"))) throw new Error("残りの文字数が出ない");
  // 20 文字では送れない（わけを出す）
  await post1Send(page);
  await until(() => visible(page, "21 文字ちょうどのときだけ送れます（いま 20 文字）"), "20 文字なのに、わけを出さずに止めた（または送った）");
  // 空白・改行・@ の言葉は数えない。22 文字は多い
  const input = page.getByLabel("投稿の本文");
  await input.fill(`${exact}！`);
  await until(() => visible(page, "1 文字多い"), "22 文字で「多い」と出ない");
  await input.fill(`のろしを上げて、\n遠くの丘の 仲間へ 知らせよう`);
  await until(() => visible(page, "ちょうど 21 文字！"), "空白・改行を数えている");
  await input.fill(exact);
  await sleep(600);
  if ((await query({ kinds: [1], authors: [me.pk] })).length !== 0) throw new Error("21 文字でない投稿を送った");
  if ((await page.evaluate(() => window.__noroshiFx.length)) > 0) throw new Error("送る前に、紙吹雪を出した");
  await post1Send(page);
  const sent = await post1Sent(me, exact, "21 文字の投稿がリレーに届かない（本文が変わった？）");
  if (!sent.tags.some((t) => t[0] === "noroshi-challenge21" && t[1] === "1")) throw new Error(`21 文字チャレンジのタグがない：${JSON.stringify(sent.tags)}`);
  // リレーが受け取ったあとに、達成を数えて紙吹雪
  await until(async () => (await page.evaluate(() => window.__noroshiFx.join())) === "confetti", "達成しても、紙吹雪が出ない", 15_000);
  await until(() => visible(page, "21 文字チャレンジ達成！（1 回目）"), "達成の知らせが出ない");
  const stored = await page.evaluate((pk) => localStorage.getItem(`noroshi.play.c21.${pk}`), me.pk);
  if (stored !== "1") throw new Error(`達成の数を端末に覚えていない：${stored}`);
  await until(async () => (await page.getByTestId("challenge21-badge").filter({ visible: true }).count()) === 2, "上げた 21 文字の投稿に、札が出ない", 15_000);
  // 次に開くと、これまでの数が出る
  await post1Compose(page, "");
  await post1Chip(page, "21 文字チャレンジに挑む");
  await until(() => visible(page, "これまでに 1 回"), "これまでの達成の数が出ない");

  // オフにすると、札は出ない（ふつうの投稿として出る）
  await turnOnPlay(page, {});
  await until(() => visible(page, exact), "オフのとき、ふつうの投稿として出ない", 15_000);
  if ((await page.getByTestId("challenge21-badge").count()) !== 0) throw new Error("オフなのに、「21」の札が出た");
  // ログアウトすると、達成の数を端末から消す
  await goInApp(page, "/settings?section=account");
  await page.getByRole("button", { name: /ログアウト/ }).filter({ visible: true }).first().click();
  await until(async () => (await page.evaluate((pk) => localStorage.getItem(`noroshi.play.c21.${pk}`), me.pk)) === null, "ログアウトしても、達成の数が端末に残っている", 15_000);
  return page;
});

// ── scene1：タイムラインの景色（ブロック高の時刻表示・新ブロックの区切り線・価格で天気が変わる・時間帯で景色が変わる・半減期カウントダウン）
// どれも初期オフ。mempool.space はまねる（オフのあいだは問い合わせないことも見る）

/** mempool.space のまね。state（height・blocks・price・dayAgo）を書き換えると、次の問い合わせから返事が変わる。返すのは、問い合わせた URL の並び */
async function sceneMempool(page, state) {
  const calls = [];
  const cors = { "access-control-allow-origin": "*" };
  await page.route("https://mempool.space/**", (route) => {
    const url = route.request().url();
    calls.push(url);
    const json = (body) => (body ? route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(body) }) : route.fulfill({ status: 500, body: "x" }));
    if (url.endsWith("/api/blocks/tip/height")) return state.height ? route.fulfill({ status: 200, contentType: "text/plain", headers: cors, body: String(state.height) }) : route.fulfill({ status: 500, body: "x" });
    if (url.endsWith("/api/v1/blocks")) return json(state.blocks);
    if (url.endsWith("/api/v1/prices")) return json(state.price);
    if (url.includes("/api/v1/historical-price")) return json(state.dayAgo ? { prices: [state.dayAgo], exchangeRates: {} } : null);
    return route.fulfill({ status: 404, body: "x" });
  });
  return calls;
}
/** tip から下へ n 個のブロック（いちばん新しいものが t0 - first、その前は gap 秒ごと） */
const sceneBlocks = (tip, t0, n, first = 200, gap = 600) => Array.from({ length: n }, (_, i) => ({ height: tip - i, timestamp: t0 - first - i * gap }));
const sceneY = async (page, text) => (await page.getByText(text).filter({ visible: true }).first().boundingBox())?.y ?? -1;

test("景色：どれもオフ（初期値）なら mempool.space に問い合わせず、時刻・見出し・一覧は今までどおり", async () => {
  const me = user("e2e-scene-off-me");
  const friend = user("e2e-scene-off-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "景色がオフのときの投稿", 300);
  // 前からある流れ星（初期オン）も切って、どこからも問い合わせない形にする
  const page = await open(me, { prefs: { blockMeteors: false } });
  const calls = await sceneMempool(page, { height: 976300, blocks: sceneBlocks(976300, now(), 12), price: { time: now(), USD: 103000, JPY: 15450000 }, dayAgo: { time: now() - 86400, USD: 100000, JPY: 15000000 } });
  await page.reload();
  await until(() => visible(page, "景色がオフのときの投稿"), "ホームに投稿が出ない", 20_000);
  await sleep(2500);
  // オフの画面を開いても読み込まない
  await goInApp(page, "/halving");
  await until(() => visible(page, "半減期カウントダウンはいまは使えません"), "オフのとき、わけを出していない", 10_000);
  await sleep(1200);
  if (calls.length > 0) throw new Error(`景色の機能がどれもオフなのに、mempool.space に問い合わせた（${calls[0]}）`);
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await until(() => visible(page, "景色がオフのときの投稿"), "ホームに戻れない", 10_000);
  for (const id of ["block-line", "halving-card"]) if ((await page.getByTestId(id).count()) > 0) throw new Error(`オフなのに、${id} が出ている`);
  if ((await page.locator('[data-testid^="scene-sky-"], [data-testid^="price-weather-"]').count()) > 0) throw new Error("オフなのに、見出しに空の色か天気が出ている");
  // 時刻は「5分」の形のまま
  if (!(await visible(page, /^\d+分$/))) throw new Error("オフなのに、時刻が「N分」の形で出ていない");
  if (await visible(page, /#976,/)) throw new Error("オフなのに、ブロック高が出ている");
  return page;
});

test("景色・ブロック高の時刻表示（初期オフ）：オンにすると、時刻の代わりに書かれたころのブロック高が出る。表の外は「約」、押すと日時、行ごとには問い合わせない", async () => {
  const me = user("e2e-scene-bt-me");
  const friend = user("e2e-scene-bt-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const t0 = now();
  await publish(friend, { kind: 1, created_at: t0 - 500, content: "ブロックのあいだの投稿" });
  await publish(friend, { kind: 1, created_at: t0 - 3 * 86400, content: "三日前の投稿" });
  const page = await open(me, { width: 375, height: 700, prefs: { blockMeteors: false }, play: { blockTime: true } });
  // 976,300（t0 - 200）から下へ 12 個（10 分ごと）
  const calls = await sceneMempool(page, { height: 976300, blocks: sceneBlocks(976300, t0, 12) });
  await page.reload();
  await until(() => visible(page, "ブロックのあいだの投稿"), "ホームに投稿が出ない", 20_000);
  // t0 - 500 は、976,299（t0 - 800）と 976,300（t0 - 200）のあいだ → #976,299（「約」は付かない）
  await until(() => visible(page, "#976,299"), "時刻の代わりに、ブロック高が出ない", 15_000);
  if (await visible(page, "約 #976,299")) throw new Error("対応表でわかるブロック高に「約」が付いている");
  // 3 日前は表より前：いちばん古い対応（976,289・t0 - 6800）から、10 分に 1 ブロックで推しはかる（約）
  const old = 976289 + Math.floor((t0 - 3 * 86400 - (t0 - 6800)) / 600);
  await until(() => visible(page, `約 #${old.toLocaleString("en-US")}`), `表の外の投稿に、推しはかりのブロック高（約 #${old.toLocaleString("en-US")}）が出ない`, 10_000);
  await shotIf(page, "scene-blocktime");
  // 読み上げの名前には日時が入っている。押すと日時、もう一度押すとブロック高に戻る
  const stamp = page.getByRole("button", { name: /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}（ブロック #976,299）$/ }).filter({ visible: true }).first();
  if ((await stamp.count()) === 0) throw new Error("時刻の読み上げの名前に、日時とブロック高が入っていない");
  const box = await stamp.boundingBox();
  if (!box || box.x + box.width > 375.5) throw new Error(`ブロック高の時刻が、小さな iPhone の幅からはみ出している（右端 ${box ? box.x + box.width : "?"}）`);
  await stamp.click();
  await until(async () => /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}$/.test((await stamp.innerText()).trim()), "ブロック高を押しても、日時にならない");
  await stamp.click();
  await until(async () => (await stamp.innerText()).trim() === "#976,299", "もう一度押しても、ブロック高に戻らない");
  // 読むのはブロック高とブロックの一覧だけ（行ごとに問い合わせない・価格は読まない）
  if (!calls.some((u) => u.endsWith("/api/v1/blocks"))) throw new Error("ブロックの一覧を読んでいない");
  const extra = calls.find((u) => /mining\/blocks\/timestamp|prices|historical/.test(u));
  if (extra) throw new Error(`行ごとの問い合わせ・使っていない外部データを読んでいる（${extra}）`);
  if (calls.length > 6) throw new Error(`mempool.space への問い合わせが多すぎる（${calls.length} 回）`);
  // オフに戻すと、ふつうの時刻
  await turnOnPlay(page, {});
  await until(() => visible(page, "ブロックのあいだの投稿"), "オフに戻すと、投稿が出ない", 20_000);
  await until(() => visible(page, /^\d+分$/), "オフに戻しても、時刻が「N分」に戻らない", 10_000);
  if (await visible(page, "#976,299")) throw new Error("オフに戻しても、ブロック高が出ている");
  return page;
});

test("景色・新ブロックの区切り線（初期オフ）：ホームの一覧の、ブロックが見つかった時刻のところに区切りが出る。読んでいるあいだは位置をずらさず、先頭に戻ると新しいブロックの線が出る", async () => {
  const me = user("e2e-scene-bl-me");
  const friend = user("e2e-scene-bl-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const t0 = now();
  // ブロック：976,300（t0 - 200）・976,299（t0 - 800）・…（10 分ごとに 10 個。いちばん古いのは 976,291・t0 - 5600）
  await publish(friend, { kind: 1, created_at: t0 - 100, content: "いちばん新しい投稿" });
  await publish(friend, { kind: 1, created_at: t0 - 500, content: "ひとつ前のブロックのころ" });
  await publish(friend, { kind: 1, created_at: t0 - 2100, content: "四つ前のブロックのころ" });
  for (let i = 0; i < 14; i++) await publish(friend, { kind: 1, created_at: t0 - 86400 - i * 60, content: `きのうの投稿 ${i + 1}\nつづき\nつづき` });
  const page = await open(me, { prefs: { blockMeteors: false }, play: { blockLines: true }, clock: true });
  const state = { height: 976300, blocks: sceneBlocks(976300, t0, 10) };
  const calls = await sceneMempool(page, state);
  await page.reload();
  await until(() => visible(page, "いちばん新しい投稿"), "ホームに投稿が出ない", 20_000);
  // 976,300 は「いちばん新しい投稿」と「ひとつ前」のあいだ。976,297〜976,299 は「ひとつ前」と「四つ前」のあいだ（1 本にまとめる）
  await until(() => visible(page, "⛏️ ブロック #976,300"), "新しいブロックの区切りが出ない", 15_000);
  await until(() => visible(page, "⛏️ ブロック #976,297〜#976,299"), "続いたブロックが 1 本の区切りにまとまっていない", 10_000);
  const ys = [];
  for (const text of ["いちばん新しい投稿", "⛏️ ブロック #976,300", "ひとつ前のブロックのころ", "⛏️ ブロック #976,297〜#976,299", "四つ前のブロックのころ"]) ys.push(await sceneY(page, text));
  if (ys.some((y, i) => y < 0 || (i > 0 && y <= ys[i - 1]))) throw new Error(`区切りの位置が、ブロックの時刻の順になっていない（${ys.map(Math.round)}）`);
  // きのうの投稿の上には、表のいちばん古いところまで（976,291〜976,296）。それより古いブロックは作らない
  await until(() => visible(page, "⛏️ ブロック #976,291〜#976,296"), "表でわかるいちばん古いブロックまでの区切りが出ない", 10_000);
  if ((await page.getByTestId("block-line").count()) !== 3) throw new Error(`区切りの数が違う（${await page.getByTestId("block-line").count()} 本）`);
  await shotIf(page, "scene-blocklines");
  if (calls.some((u) => /mining\/blocks\/timestamp|prices|historical/.test(u))) throw new Error("区切り線のために、使っていない外部データを読んでいる");

  // 少し下へ読み進めてから、新しいブロック（976,301）が見つかる：見えている行の上に線を足さない（読んでいる位置がずれない）
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, 160);
  await sleep(900);
  const before = await sceneY(page, "四つ前のブロックのころ");
  state.height = 976301;
  state.blocks = [{ height: 976301, timestamp: t0 + 20 }, ...state.blocks];
  const asked = calls.filter((u) => u.endsWith("/api/v1/blocks")).length;
  await page.clock.fastForward(61_000);
  await until(async () => calls.filter((u) => u.endsWith("/api/v1/blocks")).length > asked, "新しいブロックのあと、ブロックの一覧を読み直さない", 15_000);
  await sleep(1200);
  if ((await page.getByText("ブロック #976,301").count()) > 0) throw new Error("読んでいるあいだに、見えている行の上へ区切りを足した（読んでいる位置がずれる）");
  const after = await sceneY(page, "四つ前のブロックのころ");
  if (Math.abs(after - before) > 1.5) throw new Error(`読んでいるあいだに新しいブロックが見つかったら、読んでいる位置がずれた（${before} → ${after}）`);
  // 先頭に戻ると（次の決め直しで）、いちばん新しい投稿の上に線が出る。行の数は変わらない
  await page.mouse.wheel(0, -5000);
  await sleep(600);
  await page.clock.fastForward(61_000);
  await until(() => visible(page, "⛏️ ブロック #976,301"), "先頭に戻っても、新しいブロックの区切りが出ない", 15_000);
  const top = await sceneY(page, "⛏️ ブロック #976,301");
  const first = await sceneY(page, "いちばん新しい投稿");
  if (!(top >= 0 && top < first)) throw new Error(`新しいブロックの区切りが、いちばん新しい投稿の上にない（${top} / ${first}）`);
  if ((await page.getByText("いちばん新しい投稿").count()) !== 1) throw new Error("区切りを足したら、投稿の行が重なった");
  return page;
});

test("景色・価格で天気が変わる（初期オフ）：24 時間の変わり方で見出しの天気が変わり、押すと変わり方が出る。価格を読めなければ何も出さない", async () => {
  const me = user("e2e-scene-pw-me");
  await profile(me);
  const t0 = now();
  const page = await open(me, { width: 375, height: 700, prefs: { blockMeteors: false }, play: { priceWeather: true }, clock: true });
  // はじめは読めない（500）：落ちず、何も出さない
  const state = { price: null, dayAgo: null };
  const calls = await sceneMempool(page, state);
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await until(async () => calls.some((u) => u.endsWith("/api/v1/prices")), "オンなのに、価格を読みに行かない", 10_000);
  await sleep(800);
  if ((await page.locator('[data-testid^="price-weather-"]').count()) > 0) throw new Error("価格を読めていないのに、天気を出している");
  // 読めるようになる（10 分ごとの読み直し）：+3.0% → 晴れ
  state.price = { time: t0, USD: 103000, JPY: 15450000 };
  state.dayAgo = { time: t0 - 86400, USD: 100000, JPY: 15000000 };
  await page.clock.fastForward(10 * 60_000 + 2000);
  const sunny = page.getByTestId("price-weather-sunny").filter({ visible: true }).first();
  await until(async () => (await sunny.count()) > 0, "+3% なのに「晴れ」が出ない", 15_000);
  if ((await sunny.getAttribute("aria-label")) !== "価格の天気：晴れ。押すと 24 時間の変わり方") throw new Error(`天気の読み上げの名前が違う（${await sunny.getAttribute("aria-label")}）`);
  // 見出しが、小さな iPhone の幅からはみ出さない（天気・リレー・さがすが並ぶ）
  const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll('[role="button"], [role="link"]')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.top < 60).map((r) => r.right)));
  if (right > 375.5) throw new Error(`見出しのボタンが、幅からはみ出している（右端 ${right}）`);
  await shotIf(page, "scene-weather");
  await sunny.click();
  await until(() => visible(page, /晴れ：ビットコインの価格は、この 24 時間で \+3\.0%/), "天気を押しても、24 時間の変わり方が出ない", 8000);
  // 大きく下げる（-7%）→ 雷雨
  state.price = { time: t0 + 600, USD: 93000, JPY: 13950000 };
  await page.clock.fastForward(10 * 60_000 + 2000);
  await until(async () => (await page.getByTestId("price-weather-storm").filter({ visible: true }).count()) > 0, "-7% なのに「雷雨」にならない", 15_000);
  // 読むのは価格だけ（ブロック高は読まない）
  const extra = calls.find((u) => !/v1\/prices|v1\/historical-price/.test(u));
  if (extra) throw new Error(`天気のために、価格のほかを読んでいる（${extra}）`);
  // 売り買いをすすめる文を出さない
  if (await page.evaluate(() => /買い時|売り時|買いましょう|売りましょう/.test(document.body.innerText))) throw new Error("天気のところに、売り買いをすすめる文がある");
  return page;
});

test("景色・時間帯で景色が変わる（初期オフ）：見出しの地が、朝・昼・夕方・夜の空の色にうすく変わる（押せない・動き続けない・どこにも問い合わせない）", async () => {
  const me = user("e2e-scene-sky-me");
  await profile(me);
  const page = await open(me, { prefs: { blockMeteors: false }, play: { timeSky: true }, clock: true });
  const calls = await sceneMempool(page, {});
  const at = (h) => {
    const d = new Date();
    d.setHours(h, 0, 0, 0);
    return d;
  };
  await page.clock.setSystemTime(at(7));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await until(async () => (await page.getByTestId("scene-sky-morning").count()) > 0, "朝の 7 時に、朝の空の色が出ない", 15_000);
  const look = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('[data-testid="scene-sky-morning"]'));
    return { image: cs.backgroundImage, pointer: cs.pointerEvents, anim: cs.animationName, position: cs.position };
  });
  if (!/linear-gradient/.test(look.image)) throw new Error(`空の色がグラデーションになっていない（${look.image}）`);
  // うすく重ねるだけ（どの色も半分より透けている）
  const alphas = [...look.image.matchAll(/rgba\([^)]*,\s*([\d.]+)\)/g)].map((m) => Number(m[1]));
  if (alphas.length < 2 || alphas.some((a) => !(a > 0 && a <= 0.45))) throw new Error(`空の色が濃すぎる・透けていない（${look.image}）`);
  if (look.pointer !== "none" || look.position !== "absolute") throw new Error("空の色の層が、押せてしまう・場所を取っている");
  if (look.anim !== "none") throw new Error("空の色の層が、動き続けている");
  // 見出しは今までどおり読めて押せる
  if (!(await visible(page, "Noroshi"))) throw new Error("空の色を重ねたら、見出しのロゴが見えない");
  await shotIf(page, "scene-sky-morning");
  for (const [h, name] of [[12, "day"], [17, "evening"], [22, "night"]]) {
    await page.clock.setSystemTime(at(h));
    await page.clock.runFor(16_000);
    await until(async () => (await page.getByTestId(`scene-sky-${name}`).count()) > 0, `${h} 時に、空の色が ${name} にならない`, 10_000);
    await shotIf(page, `scene-sky-${name}`);
  }
  await page.getByRole("button", { name: /^リレー \d+ 個中/ }).filter({ visible: true }).first().click();
  await until(() => visible(page, /リレーの状態|つなぎ直す|リレー/), "空の色を重ねたら、見出しのボタンが押せない", 8000);
  await page.keyboard.press("Escape");
  if (calls.length > 0) throw new Error(`時間帯の景色だけなのに、mempool.space に問い合わせた（${calls[0]}）`);
  return page;
});

test("景色・半減期カウントダウン（初期オフ）：オンにするとメニューの遊び場と右の列に出て、残りのブロック数・目安の日数・進みぐあいが出る。新しいブロックで減る", async () => {
  const me = user("e2e-scene-hv-me");
  await profile(me);
  const page = await open(me, { prefs: { blockMeteors: false }, clock: true });
  const state = { height: 976300 };
  const calls = await sceneMempool(page, state);
  // 初期オフ：メニューに出ない
  await goInApp(page, "/me");
  await until(async () => (await page.getByLabel("機能をさがす").filter({ visible: true }).count()) > 0, "メニューが開かない", 15_000);
  if ((await page.getByRole("button", { name: /^半減期カウントダウン/ }).filter({ visible: true }).count()) > 0) throw new Error("オフなのに、メニューに半減期カウントダウンがある");
  if (calls.length > 0) throw new Error("オフなのに、mempool.space に問い合わせた");

  await turnOnPlay(page, { halving: true });
  // メニューの遊び場は 2026-11-26 に外した。画面へ直に移る
  await goInApp(page, "/halving");
  // 976,300 → 次は 1,050,000。残り 73,700 ブロック（10 分に 1 ブロックで 511.8 日 → 512 日）
  await until(async () => (await page.getByTestId("halving-left").filter({ visible: true }).first().innerText().catch(() => "")) === "73,700 ブロック", "残りのブロック数が出ない", 20_000);
  if (!(await visible(page, /^目安：あと約 512 日（\d{4} 年 \d{1,2} 月ごろ）$/))) throw new Error("目安の日数が出ない");
  // いまの区間（840,000 から）の 136,300 / 210,000 = 64.9%
  if (!(await visible(page, "いまの区間の 64.9%（136,300 / 210,000 ブロック）"))) throw new Error("区間の進みぐあいの文が違う");
  const bar = page.getByTestId("halving-bar").filter({ visible: true }).first();
  if ((await bar.getAttribute("aria-valuenow")) !== "64") throw new Error(`進みぐあいの棒の値が違う（${await bar.getAttribute("aria-valuenow")}）`);
  const fill = await bar.evaluate((el) => el.firstElementChild.getBoundingClientRect().width / el.getBoundingClientRect().width);
  if (Math.abs(fill - 0.649) > 0.01) throw new Error(`進みぐあいの棒の長さが違う（${fill}）`);
  for (const text of ["#976,300", "#1,050,000", "3.125 BTC → 1.5625 BTC"]) if (!(await visible(page, text))) throw new Error(`「${text}」が出ない`);
  await shotIf(page, "scene-halving");
  // 新しいブロック（1 分ごとの読み直し）で、残りが減る
  state.height = 976301;
  await page.clock.fastForward(61_000);
  await until(async () => (await page.getByTestId("halving-left").filter({ visible: true }).first().innerText().catch(() => "")) === "73,699 ブロック", "新しいブロックで、残りが減らない", 15_000);
  // 読むのはブロック高だけ
  const extra = calls.find((u) => !u.endsWith("/api/blocks/tip/height"));
  if (extra) throw new Error(`半減期のために、ブロック高のほかを読んでいる（${extra}）`);

  // パソコンの広い画面：右の列にカード
  const wide = await open(me, { width: 1280, height: 800, prefs: { blockMeteors: false }, play: { halving: true } });
  await sceneMempool(wide, state);
  await wide.reload();
  await wide.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  const card = wide.getByTestId("halving-card").filter({ visible: true }).first();
  await until(async () => /73,699 ブロック/.test(await card.innerText().catch(() => "")), "右の列に、半減期カウントダウンのカードが出ない", 20_000);
  if (process.env.SHOT) await wide.screenshot({ path: path.join(process.env.SHOT, "scene-halving-wide.png") });
  await card.getByRole("link", { name: "半減期カウントダウン：くわしく" }).click();
  await until(() => visible(wide, "次の半減期のブロック高"), "右の列のカードから、くわしい画面が開かない", 10_000);
  if (wide.errors.length > 0) throw new Error(`広い画面でエラー：${wide.errors[0]}`);
  await wide.context().close();
  return page;
});

// ── 描く（draw2）：ドット絵・手描きアイコン・署名・写真フレーム・投稿カード（docs/notes/draw2.md）

/** ドット絵の紙の上をなぞる（from・to は紙の中の割合） */
async function pixelStroke(page, from, to) {
  const paper = page.getByLabel("ドット絵の紙。指やマウスでなぞると塗れます").filter({ visible: true }).first();
  await paper.waitFor({ timeout: 15_000 });
  const box = await paper.boundingBox();
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    const t = i / 12;
    await page.mouse.move(box.x + box.width * (from[0] + (to[0] - from[0]) * t), box.y + box.height * (from[1] + (to[1] - from[1]) * t));
  }
  await page.mouse.up();
}

test("ドット絵：なぞって塗り（色・ひとつ戻す）、描きかけは閉じても戻り、添付すると 512 四方のぼやけない PNG と alt「ドット絵」が kind 1 に入る", async () => {
  const me = user("e2e-pixel-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("ドット絵を描いた");
  await composeTool(page, "ドット絵");
  await page.getByLabel("ドットの色：赤").click();
  await pixelStroke(page, [0.1, 0.5], [0.9, 0.5]);
  await page.getByLabel("ドットの色：青").click();
  await pixelStroke(page, [0.5, 0.1], [0.5, 0.9]);
  // ひとつ戻す：青の線だけ消える
  await page.getByLabel("ひとつ戻す").filter({ visible: true }).first().click();
  // 閉じて開き直すと、描きかけが戻る
  await page.getByLabel("ドット絵を閉じる").click();
  await until(async () => (await page.getByLabel("ドット絵の紙。指やマウスでなぞると塗れます").filter({ visible: true }).count()) === 0, "ドット絵が閉じない");
  await composeTool(page, "ドット絵");
  await until(() => visible(page, "描きかけを戻しました"), "閉じたあと、描きかけが戻らない");
  await shotIf(page, "pixel-pad");
  await page.getByRole("button", { name: "このドット絵を添付する" }).click();
  // はじめから説明（alt）「ドット絵」が付いている
  await until(async () => (await page.getByLabel("画像の説明：ドット絵").count()) > 0, "ドット絵が説明つきで添付に並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "ドット絵を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("ドット絵を描いた"));
      return !!ev;
    },
    "ドット絵の投稿が上がらない",
    15_000,
  );
  const imeta = imetaOf(ev);
  if (!imeta.url || !ev.content.includes(imeta.url)) throw new Error("ドット絵の URL が投稿に入っていない");
  if (imeta.m !== "image/png" || imeta.dim !== "512x512" || imeta.alt !== "ドット絵") throw new Error(`ドット絵の imeta がおかしい（${JSON.stringify(imeta)}）`);
  // 色はぴったり（ぼやけない）：赤（#e0452f）・白い地だけで、間の色がない。青は「ひとつ戻す」で消えた
  const counts = await countPixels(page, imeta.url, {
    red: { min: [0xe0, 0x45, 0x2f, 255], max: [0xe0, 0x45, 0x2f, 255] },
    white: { min: [255, 255, 255, 255] },
    blue: { min: [0x2f, 0x6f, 0xe0, 255], max: [0x2f, 0x6f, 0xe0, 255] },
  });
  if (counts.width !== 512 || counts.height !== 512) throw new Error(`ドット絵の大きさが 512 四方でない（${counts.width}x${counts.height}）`);
  if (counts.red < 512 * 32 * 0.8) throw new Error(`赤の線が入っていない（${JSON.stringify(counts)}）`);
  if (counts.blue > 0) throw new Error(`「ひとつ戻す」で消した青が残っている（${JSON.stringify(counts)}）`);
  if (counts.red + counts.white !== counts.total) throw new Error(`ぼやけた色が混ざっている（${JSON.stringify(counts)}）`);
  // 添付したあとは描きかけを残さない
  await page.goto(`${BASE}/compose`);
  await composeTool(page, "ドット絵");
  await page.getByLabel("ドット絵の紙。指やマウスでなぞると塗れます").filter({ visible: true }).first().waitFor();
  await sleep(500);
  if (await visible(page, "描きかけを戻しました")) throw new Error("添付したドット絵が、描きかけとして残っている");
  // 小さな iPhone の幅（375）：送るボタンがはみ出さないよう、ドット絵は設定の札の段（横にすべらせる）に出る
  const small = await open(me, { width: 375, height: 667, prefs: { mediaServer: `${BASE}/blossom` }, play: { photoFrame: true } });
  await small.goto(`${BASE}/compose`);
  await small.locator("textarea").first().fill("小さな幅");
  await sleep(600);
  const send = await small.getByRole("button", { name: /のろしを上げる/ }).filter({ visible: true }).last().boundingBox();
  if (!send || send.x + send.width > 375) throw new Error(`375 の幅で、送るボタンが画面の外にはみ出した（${JSON.stringify(send)}）`);
  // ドット絵・写真をかざるは「そのほか」の一覧にある
  await openComposeMore(small);
  for (const label of ["ドット絵", "写真をかざる"]) if ((await small.getByRole("button", { name: label, exact: true }).count()) !== 1) throw new Error(`375 の幅で「${label}」が 1 つだけ出ていない`);
  await small.getByRole("button", { name: "ドット絵", exact: true }).click();
  await small.getByLabel("ドット絵の紙。指やマウスでなぞると塗れます").filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await small.close();
  // オフにすると道具が出ない
  await page.getByLabel("ドット絵を閉じる").click();
  await turnOnPlay(page, { pixelArt: false });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().waitFor();
  await sleep(500);
  if ((await page.getByRole("button", { name: "ドット絵", exact: true }).count()) > 0) throw new Error("オフにしても「ドット絵」の道具が出ている");
  return page;
});

test("手描きアイコン：プロフィールの編集の「アイコンを変える」→「描いて作る」で描いた絵が、512 四方の PNG で置かれてアイコンになる", async () => {
  const me = user("e2e-drawavatar-me");
  await profile(me);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/profile-edit`);
  await page.getByLabel("表示名", { exact: true }).waitFor({ timeout: 15_000 });
  await page.getByLabel("アイコンを変える").click();
  await page.getByText("描いて作る", { exact: true }).click();
  const box = await doodlePaper(page);
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.2, 0.3], [0.8, 0.7]);
  await page.getByRole("button", { name: "アイコンにする" }).click();
  let url = "";
  await until(async () => {
    await page.getByLabel("画像の URL を開く").click().catch(() => {});
    url = await page.getByLabel("アイコン画像の URL", { exact: true }).inputValue().catch(() => "");
    return url.startsWith(`${BASE}/blossom/`);
  }, "描いた絵がアイコンにならない", 15_000);
  const counts = await countPixels(page, url, { red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] } });
  if (counts.width !== counts.height || counts.width > 512 || counts.width < 256) throw new Error(`アイコンの大きさがおかしい（${counts.width}x${counts.height}）`);
  if (counts.red < 200) throw new Error(`描いた線がアイコンに入っていない（${JSON.stringify(counts)}）`);
  return page;
});

test("写真フレームとステッカー（遊び機能・初期オフ）：選んだ写真に枠（ポップ）と絵文字のステッカーを重ね、1 枚の PNG にして添付できる", async () => {
  const me = user("e2e-frame-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` }, play: { photoFrame: true } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("かざった写真");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), composeTool(page, "写真をかざる")]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await page.getByLabel(/^かざる写真/).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await page.getByLabel("枠：ポップ").click();
  await page.getByLabel("ステッカー ⭐ を置く").click();
  await until(() => visible(page, "選んだステッカー"), "置いたステッカーが選ばれない");
  await page.getByLabel("ステッカーを大きく").click();
  await shotIf(page, "photo-frame");
  await page.getByRole("button", { name: "この写真を添付する" }).click();
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "かざった写真が添付に並ばない", 15_000);
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "かざった写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(async () => {
    ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("かざった写真"));
    return !!ev;
  }, "かざった写真の投稿が上がらない", 15_000);
  const imeta = imetaOf(ev);
  if (imeta.m !== "image/png") throw new Error(`かざった写真が PNG でない（${JSON.stringify(imeta)}）`);
  // ポップの枠：黄色の地とピンクの影が入っている
  const counts = await countPixels(page, imeta.url, {
    yellow: { min: [245, 218, 80, 250], max: [255, 238, 104, 255] },
    pink: { min: [245, 50, 125, 250], max: [255, 72, 150, 255] },
  });
  if (counts.yellow < counts.total * 0.05 || counts.pink < 500) throw new Error(`ポップの枠が絵に入っていない（${JSON.stringify(counts)}）`);
  return page;
});

test("投稿を画像にして共有：投稿の「⋯」→「共有・コピー」→「画像にして共有」で、名前・本文の白いカードの見本が出て、PNG で保存できる", async () => {
  const me = user("e2e-notecard-me");
  await profile(me);
  await note(me, "カードにする投稿です", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "カードにする投稿です"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("画像にして共有", { exact: true }).filter({ visible: true }).first().click();
  await page.getByTestId("note-card-preview").filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await shotIf(page, "note-card");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "画像を保存" }).click()]);
  if (!/^noroshi-[0-9a-f]{8}\.png$/.test(download.suggestedFilename())) throw new Error(`保存するファイルの名前がおかしい（${download.suggestedFilename()}）`);
  const bytes = await fs.promises.readFile(await download.path());
  if (bytes.subarray(1, 4).toString() !== "PNG") throw new Error("保存した画像が PNG でない");
  // CSP が data: の読み込みを許さないので、ページの中で blob: にして数える
  const src = await page.evaluate((b64) => URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" })), bytes.toString("base64"));
  const counts = await countPixels(page, src, { white: { min: [250, 250, 250, 250] }, ink: { max: [80, 80, 90, 255] } });
  if (counts.width !== 1080) throw new Error(`カードの幅が 1080 でない（${counts.width}）`);
  if (counts.white < counts.total * 0.4 || counts.ink < 300) throw new Error(`白いカードと文字が入っていない（${JSON.stringify(counts)}）`);
  // オフにすると、メニューに出ない
  await turnOnPlay(page, { noteCard: false });
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "カードにする投稿です"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await sleep(400);
  if (await visible(page, "画像にして共有")) throw new Error("オフにしても「画像にして共有」が出ている");
  return page;
});

// ── 表示モード（modes1）。モードの札（components/modes/ModeHost.tsx の ModeSwitch）で選ぶ
/** ホームの上の、表示モードの札を押す */
async function pickViewMode(page, name) {
  const radio = page.getByRole("radio", { name: `表示モード：${name}` }).filter({ visible: true }).first();
  await radio.waitFor({ timeout: 15_000 });
  await radio.click();
  await until(async () => (await radio.getAttribute("aria-checked")) === "true", `表示モードの札「${name}」を押しても選ばれない`);
}

test("表示モード・Instagram（初期オフ）：オンにするとホームの上にモードの札が出て、選ぶと写真のある投稿だけが 3 列のタイルに。ミュートした人は出ず、押すとスレッド、札でタイムラインに戻せる", async () => {
  const me = user("e2e-mode-ig-me");
  const friend = user("e2e-mode-ig-friend");
  const muted = user("e2e-mode-ig-muted");
  await Promise.all([profile(me), profile(friend), profile(muted)]);
  await contacts(me, [friend, muted]);
  const img = (n) => `${BASE}/e2e/icon-${n}.png`;
  const photo = await note(friend, `モードの写真の投稿 ${img(192)}`, 300);
  await note(friend, "モードの文字だけの投稿", 200);
  await note(muted, `ミュートした人のモードの写真 ${img(512)}`, 100);
  // オフ（初期値）：札は出ない
  const off = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  await until(() => visible(off, "モードの文字だけの投稿"), "ホームに投稿が出ない", 20_000);
  if ((await off.getByRole("radiogroup", { name: "表示モード" }).count()) > 0) throw new Error("表示モードがどれもオフなのに、モードの札が出ている");
  await off.context().close();

  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] }, play: { modeInstagram: true } });
  await until(() => visible(page, "モードの文字だけの投稿"), "モードをオンにしても、はじめはタイムラインのまま出ない", 20_000);
  const group = page.getByRole("radiogroup", { name: "表示モード" }).filter({ visible: true });
  if ((await group.count()) === 0) throw new Error("表示モードをオンにしても、モードの札が出ない");
  const timeline = page.getByRole("radio", { name: "表示モード：タイムライン" }).filter({ visible: true }).first();
  if ((await timeline.getAttribute("aria-checked")) !== "true") throw new Error("はじめにタイムラインの札が選ばれていない");
  await shotIf(page, "mode-switch");
  await pickViewMode(page, "Instagram モード");
  const tiles = page.getByTestId("mode-instagram-tile").filter({ visible: true });
  await until(async () => (await tiles.count()) === 1, "Instagram モードに、写真のある投稿のタイルが出ない", 15_000);
  await sleep(1500);
  if ((await tiles.count()) !== 1) throw new Error(`タイルの数が違う（ミュートした人の写真が出ている？ ${await tiles.count()} 枚）`);
  if (await visible(page, "モードの文字だけの投稿")) throw new Error("Instagram モードに、写真のない投稿が出ている");
  await shotIf(page, "mode-instagram");
  await tiles.first().click();
  await until(() => page.url().includes(`/thread/${photo.id}`), "タイルを押しても、その投稿のスレッドが開かない");
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  // 選んだモードはフィードごとに覚える
  await until(async () => (await tiles.count()) === 1, "戻ると、選んだモードを忘れている", 15_000);
  await pickViewMode(page, "タイムライン");
  await until(() => visible(page, "モードの文字だけの投稿"), "札でタイムラインに戻せない", 15_000);
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・Hacker News（初期オフ）：番号つきの 1 行で、タイトルは本文の 1 行目。点（反応＋リポスト＋Zap）と新しさで並び、返信の数が出る。押すとスレッド", async () => {
  const me = user("e2e-mode-hn-me");
  const friend = user("e2e-mode-hn-friend");
  const fans = [user("e2e-mode-hn-fan1"), user("e2e-mode-hn-fan2"), user("e2e-mode-hn-fan3")];
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const hot = await note(friend, "HN の人気の投稿\nこれは 2 行目", 900);
  await note(friend, "HN のふつうの投稿", 60);
  for (const f of fans) await publish(f, { kind: 7, content: "+", tags: [["e", hot.id], ["p", friend.pk]] });
  await publish(fans[0], { kind: 6, content: "", tags: [["e", hot.id], ["p", friend.pk]] });
  await publish(fans[1], { kind: 1, content: "返信です", tags: [["e", hot.id, "", "root"], ["p", friend.pk]] });
  const page = await open(me, { play: { modeHN: true } });
  await until(() => visible(page, "HN のふつうの投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "Hacker News モード");
  const rows = page.getByTestId("mode-hn-row").filter({ visible: true });
  await until(async () => (await rows.count()) >= 2, "Hacker News モードに行が出ない", 15_000);
  // 人気の投稿（いいね 3・リポスト 1 → 4 点）が 1 番、1 行目だけがタイトル
  await until(async () => /^1\. HN の人気の投稿（4 点・e2e-mode-hn-friend）$/.test((await rows.first().getAttribute("aria-label")) ?? ""), `点の多い投稿が 1 番に来ない（${await rows.first().getAttribute("aria-label")}）`, 15_000);
  if (await visible(page, "これは 2 行目")) throw new Error("Hacker News モードに、本文の 2 行目まで出ている");
  await until(() => visible(page, /4 点 · e2e-mode-hn-friend · .* · 返信 1/), "点・書いた人・時刻・返信の数の行が出ない", 10_000);
  await shotIf(page, "mode-hn");
  await rows.first().click();
  await until(() => page.url().includes(`/thread/${hot.id}`), "行を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・2 ちゃんねる（初期オフ）：「1 ：名無しさん（名前）：日付 ID:xxxxxxxx」の形で古いものから番号。ID は公開鍵と日本時間の日付から決まり、返信は「>>番号」。押すとスレッド", async () => {
  const me = user("e2e-mode-2ch-me");
  const friend = user("e2e-mode-2ch-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const first = await note(friend, "2ch の最初の書き込み", 600);
  const reply = await publish(friend, { kind: 1, created_at: now() - 300, content: "2ch の返信の書き込み", tags: [["e", first.id, "", "root"], ["p", friend.pk]] });
  const page = await open(me, { play: { mode2ch: true } });
  await until(() => visible(page, "2ch の最初の書き込み"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "2 ちゃんねるモード");
  const res = page.getByTestId("mode-2ch-res").filter({ visible: true });
  await until(async () => (await res.count()) === 2, "2 ちゃんねるモードに書き込みが出ない", 15_000);
  const jst = (sec) => new Date((sec + 9 * 3600) * 1000).toISOString().slice(0, 10);
  const id = Buffer.from(sha256(new TextEncoder().encode(`noroshi-2ch:${friend.pk}:${jst(first.created_at)}`))).toString("base64").slice(0, 8);
  await until(() => visible(page, `1 ：名無しさん（e2e-mode-2ch-friend）：`), "「1 ：名無しさん（名前）：」の見出しが出ない", 10_000);
  await until(() => visible(page, new RegExp(`\\d{4}/\\d{2}/\\d{2}\\(.\\) \\d{2}:\\d{2}:\\d{2} ID:${id.replace(/[+/]/g, "\\$&")}`)), `日付と ID（${id}）が出ない`, 10_000);
  await until(() => visible(page, /^>>1/), "返信に「>>1」が出ない", 10_000);
  // 古いものが上
  const boxes = await Promise.all([page.getByText("2ch の最初の書き込み").first().boundingBox(), page.getByText("2ch の返信の書き込み").first().boundingBox()]);
  if (!boxes[0] || !boxes[1] || boxes[0].y > boxes[1].y) throw new Error("2 ちゃんねるモードで、古い書き込みが上になっていない");
  await shotIf(page, "mode-2ch");
  await page.getByLabel(/^2 番：/).click();
  await until(() => page.url().includes(`/thread/${reply.id}`), "書き込みを押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・LINE（初期オフ）：自分の投稿は右の吹き出し、ほかの人は左（アイコンと名前）。返信は返信先を上に小さく引用。押すとスレッド", async () => {
  const me = user("e2e-mode-line-me");
  const friend = user("e2e-mode-line-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const mine = await note(me, "LINE の自分の投稿", 600);
  const answer = await publish(friend, { kind: 1, created_at: now() - 300, content: "LINE の友だちの返信", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  const page = await open(me, { play: { modeLine: true } });
  await until(() => visible(page, "LINE の友だちの返信"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "LINE モード");
  const myBubble = page.getByTestId("mode-line-mine").filter({ visible: true });
  const theirs = page.getByTestId("mode-line-bubble").filter({ visible: true });
  await until(async () => (await myBubble.count()) === 1 && (await theirs.count()) === 1, "LINE モードに、自分と友だちの吹き出しが出ない", 15_000);
  const [a, b] = await Promise.all([myBubble.first().boundingBox(), theirs.first().boundingBox()]);
  if (!a || !b || a.x + a.width < b.x + b.width) throw new Error("自分の吹き出しが右に寄っていない");
  await until(() => visible(page, "e2e-mode-line-me：LINE の自分の投稿"), "返信の吹き出しの上に、返信先の引用が出ない", 10_000);
  await shotIf(page, "mode-line");
  await theirs.first().click();
  await until(() => page.url().includes(`/thread/${answer.id}`), "吹き出しを押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・パソコン通信（初期オフ）：黒い地に等幅の文字で「No.0001 名前 日時」と本文。文字の色を緑・琥珀から選べ、押すとスレッド", async () => {
  const me = user("e2e-mode-pc-me");
  const friend = user("e2e-mode-pc-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const post = await note(friend, "パソコン通信の書き込み", 300);
  const page = await open(me, { play: { modePasocom: true } });
  await until(() => visible(page, "パソコン通信の書き込み"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "パソコン通信モード");
  await until(() => visible(page, /^No\.0001 {2}e2e-mode-pc-friend {2}\d{2}\/\d{2}\/\d{2} \d{2}:\d{2}$/), "「No.0001 名前 日時」の見出しが出ない", 15_000);
  const bg = await page.getByTestId("mode-pasocom").first().evaluate((el) => getComputedStyle(el).backgroundColor);
  if (bg !== "rgb(0, 0, 0)") throw new Error(`パソコン通信モードの地が黒くない（${bg}）`);
  const amber = page.getByRole("radio", { name: "文字の色：琥珀" });
  await amber.click();
  await until(async () => (await amber.getAttribute("aria-checked")) === "true", "文字の色を琥珀にできない");
  const color = await page.getByText("パソコン通信の書き込み").first().evaluate((el) => getComputedStyle(el).color);
  if (color !== "rgb(255, 176, 0)") throw new Error(`琥珀を選んでも、文字の色が変わらない（${color}）`);
  await shotIf(page, "mode-pasocom");
  await page.getByTestId("mode-pasocom-post").first().click();
  await until(() => page.url().includes(`/thread/${post.id}`), "書き込みを押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・ターミナル（初期オフ）：流れる行に番号。help・like・open が使え、post は確かめてから投稿（秘密鍵が入っていたら送らない）。zap はない", async () => {
  const me = user("e2e-mode-term-me");
  const friend = user("e2e-mode-term-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const post = await note(friend, "ターミナルで読む投稿", 300);
  const page = await open(me, { play: { modeTerminal: true } });
  await until(() => visible(page, "ターミナルで読む投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "ターミナルモード");
  await until(() => visible(page, "$ tail -f follow.feed"), "「$ tail -f」の行が出ない", 15_000);
  await until(async () => /^\[001\] \d{2}:\d{2} e2e-mode-term-friend> ターミナルで読む投稿$/.test((await page.getByTestId("mode-terminal-line").first().innerText().catch(() => "")).trim()), "流れる行に番号・時刻・名前・本文が出ない", 15_000);
  const input = page.getByTestId("mode-terminal-input");
  const run = async (cmd) => {
    await input.fill(cmd);
    await input.press("Enter");
  };
  await run("help");
  await until(() => visible(page, /^like <番号>/), "help でコマンドの一覧が出ない");
  await run("zap 1 21");
  await until(() => visible(page, "zap: コマンドが見つかりません（help で一覧）"), "zap のコマンドがないことを知らせない");
  await run("like 1");
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [post.id] })).length > 0, "like 1 でリアクションが届かない");
  // 秘密鍵が入っていたら送らない（確かめのダイアログも出さない）
  const nsec = nip19.nsecEncode(generateSecretKey());
  await run(`post ${nsec}`);
  await until(() => visible(page, "秘密鍵が入っていたので送りませんでした"), "秘密鍵の入った post を止めない");
  if (await visible(page, nsec)) throw new Error("秘密鍵が出力に残っている");
  await run("post ターミナルからの投稿です");
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "ターミナルからの投稿です"), "post で投稿が届かない");
  if (!page.dialogs.some((m) => m.includes("この文で投稿しますか？"))) throw new Error("post の前に確かめていない");
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.includes("nsec1"))) throw new Error("秘密鍵の入った投稿を送った");
  await shotIf(page, "mode-terminal");
  await run("open 1");
  await until(() => page.url().includes("/thread/"), "open 1 でスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・RPG（初期オフ）：メッセージウィンドウに「〇〇の　ひとこと！」で 1 件ずつ。押すと次の投稿、「一覧に戻る」でタイムライン、「投稿を開く」でスレッド", async () => {
  const me = user("e2e-mode-rpg-me");
  const friend = user("e2e-mode-rpg-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "RPG の一つ目の投稿", 100);
  const second = await note(friend, "RPG の二つ目の投稿", 400);
  const page = await open(me, { play: { modeRPG: true } });
  await until(() => visible(page, "RPG の一つ目の投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "RPG モード");
  await until(() => visible(page, "e2e-mode-rpg-friendの　ひとこと！"), "メッセージウィンドウに「〇〇の　ひとこと！」が出ない", 15_000);
  const text = page.getByTestId("mode-rpg-text");
  await until(async () => (await text.innerText()).trim() === "RPG の一つ目の投稿", "はじめに新しい投稿が出ない");
  await shotIf(page, "mode-rpg");
  await page.getByTestId("mode-rpg-window").click();
  await until(async () => (await text.innerText()).trim() === "RPG の二つ目の投稿", "ウィンドウを押しても、次の投稿にならない");
  await page.getByRole("button", { name: "投稿を開く" }).click();
  await until(() => page.url().includes(`/thread/${second.id}`), "「投稿を開く」でスレッドが開かない");
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "一覧に戻る" }).click();
  await until(async () => (await page.getByRole("radio", { name: "表示モード：タイムライン" }).first().getAttribute("aria-checked")) === "true", "「一覧に戻る」でタイムラインに戻らない");
  await until(() => visible(page, "RPG の二つ目の投稿"), "タイムラインに戻っても投稿が出ない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・朝刊（初期オフ）：きのう（日本時間）の投稿だけを紙面に。反応のいちばん多い投稿が一面の大見出し、今日の投稿は載らない。押すとスレッド", async () => {
  const me = user("e2e-mode-news-me");
  const friend = user("e2e-mode-news-friend");
  const fans = [user("e2e-mode-news-fan1"), user("e2e-mode-news-fan2")];
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const local = now() + 9 * 3600;
  const todayStart = local - (local % 86400) - 9 * 3600;
  const start = todayStart - 86400;
  const top = await publish(friend, { kind: 1, created_at: start + 3600, content: "朝刊の一面になる投稿\n本文の続き" });
  await publish(friend, { kind: 1, created_at: start + 7200, content: "朝刊の小さな記事" });
  await publish(friend, { kind: 1, created_at: Math.max(todayStart + 1, now() - 30), content: "今日の投稿は載らない" });
  for (const f of fans) await publish(f, { kind: 7, content: "+", tags: [["e", top.id], ["p", friend.pk]] });
  const page = await open(me, { play: { modeNewspaper: true } });
  await until(() => visible(page, "今日の投稿は載らない"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "朝刊モード");
  await until(() => visible(page, "のろし新聞"), "題字が出ない", 15_000);
  const front = page.getByTestId("mode-newspaper-front").filter({ visible: true });
  await until(async () => /^朝刊の一面になる投稿/.test((await front.first().innerText().catch(() => "")).trim()), "反応の多い投稿が一面に来ない", 20_000);
  await until(async () => (await page.getByTestId("mode-newspaper-article").filter({ visible: true }).count()) === 1, "残りの記事が段に並ばない", 10_000);
  if (await visible(page, "今日の投稿は載らない")) throw new Error("朝刊に今日の投稿が載っている");
  await shotIf(page, "mode-newspaper");
  await front.first().click();
  await until(() => page.url().includes(`/thread/${top.id}`), "一面を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

// ── 集める・育てる・続ける（collect7）：実績バッジ・今日のお題・絵文字図鑑・年間まとめ・
//    フォローおみくじ・はじめましてボタン・穴に叫ぶ・下書き供養・相性チェック

/** 投稿画面から 1 つ上げて、リレーに届くまで待つ */
async function collectPost(page, me, text) {
  await page.goto(`${BASE}/compose`);
  // 演出の記録は、読み込み直したあとに置く（page.goto で消える）
  await page.evaluate(() => (window.__noroshiFx = []));
  await page.getByLabel("投稿の本文").fill(text);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === text), "投稿がリレーに届かない", 20_000);
}

test("実績バッジ（初期オン）：はじめて投稿すると「はじめてののろし」を解いて知らせ、紙吹雪。実績の画面に解いた・まだが出る。リレーには出さない。オフなら画面は中身を出さない", async () => {
  const me = user("e2e-ach-me");
  await profile(me);
  const page = await open(me);
  await collectPost(page, me, "はじめての投稿です");
  await until(() => visible(page, "実績を解きました：はじめてののろし"), "投稿しても、実績を解いた知らせが出ない", 15_000);
  if (!(await page.evaluate(() => window.__noroshiFx.includes("confetti")))) throw new Error("実績を解いても、紙吹雪を出していない");
  await goInApp(page, "/achievements");
  await page.getByTestId("achievements-count").waitFor({ timeout: 10_000 });
  await until(async () => (await page.getByTestId("achievements-count").innerText()) === "1 / 15 解いた", "実績の数が 1 / 15 になっていない");
  if ((await page.getByLabel("はじめてののろし：解いた").count()) === 0) throw new Error("はじめてののろしが解いたになっていない");
  if ((await page.getByLabel("のろし 10 本：まだ（1 / 10）").count()) === 0) throw new Error("まだの実績に進みぐあいが出ていない");
  // 解いた記録は端末にだけある（アカウントごと）
  const saved = await page.evaluate((pk) => localStorage.getItem(`noroshi.play.ach.${pk}`), me.pk);
  if (!saved || !JSON.parse(saved).post1) throw new Error("解いた実績を端末に覚えていない");
  if ((await query({ kinds: [8, 30009, 30008, 10008], authors: [me.pk] })).length > 0) throw new Error("実績をリレーに出している");
  await turnOnPlay(page, { achievements: false });
  await goInApp(page, "/achievements");
  await until(() => visible(page, "「実績バッジ」はいまは使えません"), "オフなのに、実績の画面が出る");
  return page;
});

test("今日のお題（初期オフ）：オンにすると日付で決まるお題が出て、読み込み直しても同じ。「このお題で書く」でお題の入った投稿画面（押しただけでは送らない）", async () => {
  const me = user("e2e-topic-me");
  await profile(me);
  const page = await open(me);
  await page.goto(`${BASE}/daily-topic`);
  await until(() => visible(page, "「今日のお題」はいまは使えません"), "オフなのに、お題の画面が出る");
  await turnOnPlay(page, { dailyTopic: true });
  await page.goto(`${BASE}/daily-topic`);
  await page.getByTestId("daily-topic").waitFor({ timeout: 15_000 });
  const topic = (await page.getByTestId("daily-topic").innerText()).trim();
  if (!topic) throw new Error("お題が出ない");
  await page.reload();
  await page.getByTestId("daily-topic").waitFor({ timeout: 15_000 });
  if ((await page.getByTestId("daily-topic").innerText()).trim() !== topic) throw new Error("読み込み直すと、お題が変わった");
  await page.getByRole("button", { name: "このお題で書く" }).click();
  await until(async () => (await page.getByLabel("投稿の本文").inputValue().catch(() => "")).startsWith(`今日のお題：${topic}`), "投稿画面にお題が入っていない", 10_000);
  if (!(await page.getByLabel("投稿の本文").inputValue()).includes("#今日のお題")) throw new Error("お題のタグが入っていない");
  await sleep(800);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("お題で書くを押しただけで、投稿を送った");
  return page;
});

test("絵文字図鑑（初期オン）：タイムラインで見かけたカスタム絵文字（NIP-30）を端末に集め、同じ画像は 1 つ・おかしな名前は集めない。押すと自分のスタンプに足せる。オフなら集めない", async () => {
  const me = user("e2e-dex-me");
  const friend = user("e2e-dex-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const img = `${BASE}/e2e/icon-192.png`;
  await publish(friend, { kind: 1, created_at: now() - 120, content: "絵文字つき :dexa: :dexb:", tags: [["emoji", "dexa", img], ["emoji", "dexb", `${BASE}/e2e/icon-512.png`], ["emoji", "bad name", `${BASE}/e2e/x.png`]] });
  await publish(friend, { kind: 1, created_at: now() - 60, content: "同じ絵文字 :dexa2:", tags: [["emoji", "dexa2", img]] });
  const page = await open(me);
  await until(() => visible(page, "同じ絵文字"), "フォローの人の投稿が出ない", 20_000);
  await sleep(2500);
  await goInApp(page, "/emoji-dex");
  await until(async () => (await page.getByTestId("emoji-dex-count").innerText().catch(() => "")) === "2 個 集めました", "図鑑に 2 個集まっていない", 15_000);
  const saved = JSON.parse((await page.evaluate(() => localStorage.getItem("noroshi.play.emojiDex.v1"))) ?? "[]");
  if (saved.length !== 2 || saved.some((e) => e.code === "bad name")) throw new Error(`集めたものがおかしい：${JSON.stringify(saved)}`);
  await page.getByRole("button", { name: ":dexb: を自分のスタンプに足す" }).click();
  await until(async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "dexb")), "図鑑から自分のスタンプに足せない", 15_000);
  await turnOnPlay(page, { emojiDex: false });
  await page.evaluate(() => localStorage.removeItem("noroshi.play.emojiDex.v1"));
  await page.goto(BASE);
  await until(() => visible(page, "同じ絵文字"), "フォローの人の投稿が出ない", 20_000);
  await sleep(2500);
  if (await page.evaluate(() => localStorage.getItem("noroshi.play.emojiDex.v1"))) throw new Error("オフなのに、絵文字を集めた");
  return page;
});

test("年間まとめ（初期オン）：今年の投稿の数をリレーから数えて 1 枚のカードにし（去年の投稿は数えない）、PNG で保存できる", async () => {
  const me = user("e2e-year-me");
  await profile(me);
  const t0 = now();
  const year = new Date().getFullYear();
  for (const back of [0, 1, 3]) await publish(me, { kind: 1, created_at: t0 - back * 3600 - 60, content: `今年の投稿 ${back}` });
  await publish(me, { kind: 1, created_at: Math.floor(new Date(year - 1, 5, 1).getTime() / 1000), content: "去年の投稿" });
  const page = await open(me);
  await goInApp(page, "/year-review");
  await until(async () => (await page.getByLabel(`${year} 年の投稿は 3 件`).count()) > 0, "今年の投稿の数が 3 件のカードにならない", 25_000);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "画像を保存" }).click()]);
  if (download.suggestedFilename() !== `noroshi-${year}.png`) throw new Error(`ファイルの名前がおかしい（${download.suggestedFilename()}）`);
  const bytes = await fs.promises.readFile(await download.path());
  if (bytes.subarray(1, 4).toString() !== "PNG") throw new Error("保存した画像が PNG でない");
  return page;
});

test("フォローおみくじ（初期オフ）：フォローの人が 2 人以上フォローしている人から、今日の 1 人を出す。押すとプロフィール", async () => {
  const me = user("e2e-omk-me");
  const a = user("e2e-omk-a");
  const b = user("e2e-omk-b");
  const c = user("e2e-omk-pick");
  const lone = user("e2e-omk-lone");
  await Promise.all([profile(me), profile(a), profile(b), profile(c), profile(lone)]);
  await contacts(me, [a, b]);
  await contacts(a, [c, lone]);
  await contacts(b, [c]);
  const page = await open(me, { play: { followOmikuji: true } });
  await goInApp(page, "/follow-omikuji");
  const pick = page.getByTestId("follow-omikuji-pick");
  await until(async () => /e2e-omk-pick/.test(await pick.innerText().catch(() => "")), "今日の 1 人に、フォローの人が 2 人フォローしている人が出ない", 20_000);
  if (!/フォローしている 2 人がフォローしています/.test(await pick.innerText())) throw new Error("選ばれたわけが出ない");
  await pick.getByRole("button", { name: /e2e-omk-pick のプロフィール/ }).click();
  await until(() => visible(page, "フォロワー"), "押してもプロフィールが開かない", 10_000);
  return page;
});

test("はじめましてボタン（初期オン）：自己紹介のタグの付いた投稿にだけ札が出て、選んだあいさつを返信で送る。送ったあとはあいさつ済み", async () => {
  const me = user("e2e-hello-me");
  const newbie = user("e2e-hello-newbie");
  await Promise.all([profile(me), profile(newbie)]);
  await contacts(me, [newbie]);
  const intro = await publish(newbie, { kind: 1, created_at: now() - 60, content: "はじめまして！今日から Nostr #自己紹介", tags: [["t", "自己紹介"]] });
  await note(newbie, "ふつうの投稿", 30);
  const page = await open(me);
  await until(() => visible(page, "ふつうの投稿"), "投稿が出ない", 20_000);
  const btn = page.getByTestId("hello-button").filter({ visible: true });
  await until(async () => (await btn.count()) === 1, "自己紹介の投稿だけに、はじめましての札が出ていない", 10_000);
  await btn.first().click();
  await page.getByText("ようこそ Nostr へ！", { exact: true }).filter({ visible: true }).first().click();
  let reply;
  await until(async () => !!(reply = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "e" && t[1] === intro.id))), "あいさつの返信がリレーに届かない", 20_000);
  if (reply.content !== "ようこそ Nostr へ！") throw new Error(`あいさつの文が違う：${reply.content}`);
  if (!reply.tags.some((t) => t[0] === "p" && t[1] === newbie.pk)) throw new Error("あいさつの返信に相手の p タグがない");
  await until(async () => (await page.getByLabel("あいさつ済み").filter({ visible: true }).count()) > 0, "送ったあと、札があいさつ済みにならない", 10_000);
  return page;
});

test("穴に叫ぶ（初期オン）：叫ぶと文が穴に吸い込まれて消え、どこにも送らず、端末にも残さない", async () => {
  const me = user("e2e-shout-me");
  await profile(me);
  const page = await open(me);
  await goInApp(page, "/shout");
  await page.getByLabel("叫ぶこと").fill("だれにも言えないひみつ e2e-shout");
  await page.getByRole("button", { name: "叫ぶ" }).click();
  await until(async () => (await page.getByLabel("叫ぶこと").inputValue()) === "", "叫んでも入力欄が空にならない", 5000);
  await until(() => visible(page, "1 回 叫びました（何も残っていません）"), "吸い込まれたあとの知らせが出ない", 8000);
  if ((await page.getByTestId("shout-flying").count()) > 0) throw new Error("吸い込まれた文が残っている");
  await sleep(1000);
  if ((await query({ authors: [me.pk] })).some((e) => e.content.includes("だれにも言えないひみつ"))) throw new Error("叫んだ文をリレーに送った");
  const stored = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k) ?? "").join("\n"));
  if (stored.includes("だれにも言えないひみつ")) throw new Error("叫んだ文を端末に残した");
  return page;
});

test("下書き供養（初期オン）：下書きの一覧の炎のボタンで、確かめてから炎の演出で消す。「元に戻す」で戻せる。オフならボタンは出ない", async () => {
  const me = user("e2e-funeral-me");
  const page = await open(me);
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("供養する下書き");
  await sleep(700);
  await page.getByLabel("閉じる", { exact: true }).filter({ visible: true }).first().click(); // 投稿画面はシートなので、左上は「×」（閉じる）
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "供養する下書き"), "下書きの一覧に出ない");
  await page.evaluate(() => (window.__noroshiFx = []));
  page.dialogs.length = 0;
  await page.getByRole("button", { name: "この下書きを供養する" }).click();
  await until(async () => !(await visible(page, "供養する下書き")), "供養しても下書きが消えない", 8000);
  if (!page.dialogs.some((m) => m.includes("この下書きを供養しますか？"))) throw new Error("供養する前に確かめていない");
  if (!(await page.evaluate(() => window.__noroshiFx.includes("fire")))) throw new Error("供養しても炎の演出を出していない");
  await page.getByText("元に戻す", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "供養する下書き"), "「元に戻す」で下書きが戻らない");
  await turnOnPlay(page, { draftFuneral: false });
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "供養する下書き"), "下書きの一覧に出ない");
  if ((await page.getByRole("button", { name: "この下書きを供養する" }).count()) > 0) throw new Error("オフなのに供養のボタンがある");
  return page;
});

test("相性チェック（初期オフ）：人のプロフィールの「そのほか」から開き、共通のフォロー・タグ・やりとりで相性（%）を出す。何も送らない", async () => {
  const me = user("e2e-compat-me");
  const friend = user("e2e-compat-friend");
  const x = user("e2e-compat-x");
  const y = user("e2e-compat-y");
  await Promise.all([profile(me), profile(friend), profile(x), profile(y)]);
  await contacts(me, [friend, x, y]);
  await contacts(friend, [me, x, y]);
  await publish(me, { kind: 1, created_at: now() - 300, content: "焚き火の話 #nostr #campfire", tags: [["t", "nostr"], ["t", "campfire"]] });
  await publish(friend, { kind: 1, created_at: now() - 200, content: "わたしも焚き火 #nostr #campfire", tags: [["t", "nostr"], ["t", "campfire"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "フォロワー"), "プロフィールが開かない", 15_000);
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await sleep(400);
  if (await visible(page, "相性チェック")) throw new Error("オフなのに相性チェックが出ている");
  await turnOnPlay(page, { compat: true });
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "フォロワー"), "プロフィールが開かない", 15_000);
  const before = (await query({ authors: [me.pk] })).length;
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("相性チェック", { exact: true }).filter({ visible: true }).first().click();
  const score = page.getByTestId("compat-score");
  await until(async () => /^\d+%$/.test((await score.innerText().catch(() => "")).trim()), "相性の % が出ない", 20_000);
  // 共通のフォロー 2 人（x・y）2/5×40=16・共通のタグ 2/5×30=12・やりとり 1/10×30=3 → 31%
  if ((await score.innerText()).trim() !== "31%") throw new Error(`相性の数がおかしい（${await score.innerText()}）`);
  if (!(await visible(page, "共通のフォロー（2 人）")) || !(await visible(page, "共通のタグ（2 個）"))) throw new Error("共通のフォロー・タグが出ない");
  await sleep(800);
  if ((await query({ authors: [me.pk] })).length !== before) throw new Error("相性チェックで何かを送った");
  return page;
});

// ── 遊び機能「タイムラインの景色・投稿」の 2（scene2）：去年の今日・風の便り・ラジオモード・壁紙・起動音・季節フレーム・消える投稿の煙・狼煙ボタン

/** 1 年前・2 年前…の今日の時刻（秒。ブラウザと同じ、この機械の時刻で） */
const scene2YearsAgo = (k, hour = 12) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - k, d.getMonth(), d.getDate() === 29 && d.getMonth() === 1 ? 28 : d.getDate());
  d.setHours(hour, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
};

test("景色・去年の今日（初期オン）：1 年前の今日の自分の投稿がホームの上のカードに出て、押すと年ごとの一覧。閉じるとその日はもう出ない", async () => {
  const me = user("e2e-s2-otd-me");
  await profile(me);
  await publish(me, { kind: 1, created_at: scene2YearsAgo(1), content: "去年のきょう書いたひとこと" });
  await publish(me, { kind: 1, created_at: scene2YearsAgo(3, 9), content: "三年前のきょうの投稿" });
  // 別の日の投稿は出さない
  await publish(me, { kind: 1, created_at: scene2YearsAgo(1) - 3 * 86400, content: "去年のちがう日の投稿" });
  await note(me, "いまの投稿");
  const page = await open(me);
  const card = page.getByRole("button", { name: /^去年の今日の投稿を見る（2 件）/ }).filter({ visible: true }).first();
  await until(async () => (await card.count()) > 0, "去年の今日のカードが出ない", 20_000);
  if (!/去年のきょう書いたひとこと/.test(await card.innerText())) throw new Error("カードに 1 年前の投稿の冒頭が出ない");
  await shotIf(page, "scene2-on-this-day-card");
  await card.click();
  await until(async () => (await page.getByTestId("on-this-day-1").filter({ visible: true }).count()) > 0, "去年の今日の画面が開かない", 10_000);
  for (const text of ["去年のきょう書いたひとこと", "三年前のきょうの投稿", "3 年前の今日"]) if (!(await visible(page, text))) throw new Error(`去年の今日の画面に「${text}」が出ない`);
  if (await visible(page, "去年のちがう日の投稿")) throw new Error("別の日の投稿まで出ている");
  await shotIf(page, "scene2-on-this-day");
  await page.goBack();
  await page.getByRole("button", { name: "去年の今日を閉じる" }).filter({ visible: true }).first().click();
  await until(async () => (await card.count()) === 0, "閉じても、カードが消えない", 8000);
  // 開き直しても、その日は出さない
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await until(() => visible(page, "いまの投稿"), "開き直したら、タイムラインが出ない", 15_000);
  await page.waitForTimeout(1500);
  if ((await card.count()) > 0) throw new Error("閉じたのに、開き直したらまたカードが出た");
  // オフにすると出ない
  const off = await open(me, { play: { onThisDay: false } });
  await until(() => visible(off, "いまの投稿"), "オフの画面で、タイムラインが出ない", 15_000);
  await off.waitForTimeout(2000);
  if ((await off.getByRole("button", { name: /^去年の今日の投稿を見る/ }).count()) > 0) throw new Error("オフなのに、去年の今日のカードが出た");
  return page;
});

test("景色・風の便り（初期オフ）：フォローしていない人の投稿を、ホームの「フォロー」に札つきで 1 件まぜる（いちばん上には出さない・ミュートした人は出さない）", async () => {
  const me = user("e2e-s2-wind-me");
  const friend = user("e2e-s2-wind-friend");
  const stranger = user("e2e-s2-wind-stranger");
  const muted = user("e2e-s2-wind-muted");
  await Promise.all([profile(me), profile(friend), profile(stranger), profile(muted)]);
  await contacts(me, [friend]);
  for (let i = 0; i < 9; i++) await note(friend, `フォローの人の投稿その${i + 1}`, 60 * (i + 1));
  await note(muted, "ミュートした人の風の便り", 5);
  // まぜるのは新しいものから（ほかの確認の投稿より新しくしておく）
  await note(stranger, "風に乗って届いた知らない人のひとこと", 0);
  // 初期オフ：まぜない
  const off = await open(me);
  await until(() => visible(off, "フォローの人の投稿その1"), "フォローの人の投稿が出ない", 20_000);
  await off.waitForTimeout(2500);
  if ((await off.getByTestId("wind-mail").count()) > 0) throw new Error("オフなのに、風の便りが出た");
  await off.context().close();

  const page = await open(me, { play: { windMail: true }, prefs: { mutedPubkeys: [muted.pk] } });
  await until(() => visible(page, "フォローの人の投稿その1"), "フォローの人の投稿が出ない", 20_000);
  const wind = page.getByTestId("wind-mail").first();
  await until(async () => (await wind.count()) > 0, "風の便りがまざらない", 20_000);
  await wind.scrollIntoViewIfNeeded();
  const text = await wind.innerText();
  if (!/風の便り/.test(text) || !/風に乗って届いた知らない人のひとこと/.test(text)) throw new Error(`風の便りの中身が違う（${text.slice(0, 80)}）`);
  if (await page.getByText("ミュートした人の風の便り").count()) throw new Error("ミュートした人の投稿が風の便りに出た");
  if ((await page.getByTestId("wind-mail").count()) !== 1) throw new Error("風の便りが 2 件以上まざった（行が少ないのに）");
  // いちばん上には出さない（フォローの人の投稿のうしろ）
  const top = await page.getByText("フォローの人の投稿その1").first().boundingBox();
  const box = await wind.boundingBox();
  if (!top || !box || box.y <= top.y) throw new Error("風の便りが、タイムラインのいちばん上に出ている");
  await shotIf(page, "scene2-wind-mail");
  // 押すと、ふつうの投稿の画面が開く
  await wind.getByText("風に乗って届いた知らない人のひとこと").click();
  await until(() => page.url().includes("/thread/"), "風の便りを押しても、投稿が開かない", 10_000);
  return page;
});

test("景色・ラジオモード（初期オフ・Web だけ）：オンにすると遊び場に出て、タイムラインの投稿を名前つきで読み上げる（URL は読まない）。次・止める", async () => {
  const me = user("e2e-s2-radio-me");
  const friend = user("e2e-s2-radio-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "ラジオで読むひとつめ https://example.com/radio?x=1 です", 60);
  await note(friend, "ラジオで読むふたつめ nostr:npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", 30);
  const page = await open(me, { play: { radioMode: true } });
  await until(() => visible(page, /ラジオで読むふたつめ/), "フォローの人の投稿が出ない", 20_000);
  await page.evaluate(() => {
    window.__spoken = [];
    window.__cancels = 0;
    window.SpeechSynthesisUtterance = function (text) {
      this.text = text;
      this.lang = "";
      this.onend = null;
      this.onerror = null;
    };
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        speak(u) {
          window.__spoken.push({ text: u.text, lang: u.lang });
          window.__last = u;
        },
        cancel() {
          window.__cancels += 1;
        },
      },
    });
  });
  await goInApp(page, "/radio");
  const play = page.getByRole("button", { name: "再生" }).filter({ visible: true }).first();
  await until(() => visible(page, /^2 件の投稿を読めます$/), "読める投稿の数が出ない", 15_000);
  await play.click();
  await until(async () => (await page.evaluate(() => window.__spoken.length)) === 1, "再生を押しても読み上げない", 8000);
  const first = await page.evaluate(() => window.__spoken[0]);
  if (!/^.{1,40}さん。ラジオで読むふたつめ$/.test(first.text)) throw new Error(`読み上げる文が違う（${first.text}）`);
  if (first.lang !== "ja-JP") throw new Error(`読み上げの言葉が違う（${first.lang}）`);
  if (!(await visible(page, "1 / 2 を読んでいます"))) throw new Error("いま何番目を読んでいるかが出ない");
  // 読み終わったら次へ
  await page.evaluate(() => window.__last.onend());
  await until(async () => (await page.evaluate(() => window.__spoken.length)) === 2, "読み終わっても、次を読まない", 8000);
  const second = await page.evaluate(() => window.__spoken[1].text);
  if (/https?:|example\.com/.test(second) || !/ラジオで読むひとつめ です/.test(second)) throw new Error(`URL を読んでいる・文が違う（${second}）`);
  // 最後まで読んだら止まる
  await page.evaluate(() => window.__last.onend());
  await until(() => visible(page, /^2 件の投稿を読めます$/), "最後まで読んでも、止まらない", 8000);
  // 次・止める
  await play.click();
  await page.getByRole("button", { name: "次" }).filter({ visible: true }).first().click();
  await until(() => visible(page, "2 / 2 を読んでいます"), "次を押しても、次へ進まない", 8000);
  const cancels = await page.evaluate(() => window.__cancels);
  await page.getByRole("button", { name: "止める" }).filter({ visible: true }).first().click();
  await until(async () => (await page.evaluate(() => window.__cancels)) > cancels, "止めるを押しても、読み上げを止めない", 5000);
  await until(() => visible(page, /^2 件の投稿を読めます$/), "止めても、再生のボタンに戻らない", 5000);
  return page;
});

test("景色・壁紙（初期オフ）：オンにするとホームの一覧の地に模様をうすく敷く（押せない）。設定で模様を選べる", async () => {
  const me = user("e2e-s2-wall-me");
  await profile(me);
  await note(me, "壁紙の上の投稿");
  const off = await open(me);
  await until(() => visible(off, "壁紙の上の投稿"), "投稿が出ない", 20_000);
  if ((await off.locator('[data-testid^="wallpaper-"]').count()) > 0) throw new Error("オフなのに壁紙が出た");
  await off.context().close();
  const page = await open(me, { play: { wallpaper: true }, playOpts: { wallpaper: { pattern: "grid" } } });
  await until(() => visible(page, "壁紙の上の投稿"), "投稿が出ない", 20_000);
  const wall = page.getByTestId("wallpaper-grid").first();
  await until(async () => (await wall.count()) > 0, "選んだ模様（方眼）の壁紙が出ない", 10_000);
  const look = await wall.evaluate((el) => ({ pointer: getComputedStyle(el).pointerEvents, w: el.getBoundingClientRect().width, pattern: !!el.querySelector("pattern") }));
  if (look.pointer !== "none" || look.w < 300 || !look.pattern) throw new Error(`壁紙の層がおかしい（${JSON.stringify(look)}）`);
  await shotIf(page, "scene2-wallpaper-grid");
  // 投稿は今までどおり押せる
  await page.getByText("壁紙の上の投稿").first().click();
  await until(() => page.url().includes("/thread/"), "壁紙を敷いたら、投稿が押せない", 10_000);
  return page;
});

test("景色・起動音（初期オフ）：オンにすると、開いて最初に触ったときに選んだ音を 1 回だけ鳴らす（ブラウザは触る前は鳴らさない）", async () => {
  const me = user("e2e-s2-boot-me");
  await profile(me);
  const page = await open(me, { play: { bootSound: true }, playOpts: { bootSound: { sound: "bootBell" } } });
  await page.context().addInitScript(() => (window.__noroshiSound = []));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(800);
  if ((await page.evaluate(() => window.__noroshiSound.length)) > 0) throw new Error("触る前に音を鳴らそうとした");
  await page.mouse.click(5, 400);
  await until(async () => (await page.evaluate(() => window.__noroshiSound.join(","))) === "bootBell", "触っても、選んだ起動音が鳴らない", 5000);
  await page.mouse.click(5, 420);
  await page.waitForTimeout(500);
  if ((await page.evaluate(() => window.__noroshiSound.length)) !== 1) throw new Error("起動音が 2 回以上鳴った");
  // 効果音をオフにしていると鳴らさない
  const quiet = await open(me, { play: { bootSound: true }, prefs: { sound: false } });
  await quiet.context().addInitScript(() => (window.__noroshiSound = []));
  await quiet.reload();
  await quiet.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await quiet.mouse.click(5, 400);
  await quiet.waitForTimeout(800);
  if ((await quiet.evaluate(() => window.__noroshiSound.length)) > 0) throw new Error("効果音がオフなのに、起動音を鳴らした");
  return page;
});

test("景色・季節フレーム（初期オフ）：オンにすると自分のアイコンに今の季節の飾り。「みんな」にするとほかの人にも付く", async () => {
  const me = user("e2e-s2-season-me");
  const friend = user("e2e-s2-season-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "季節の飾りを見る投稿", 30);
  const m = new Date().getMonth();
  const season = m >= 2 && m <= 4 ? "spring" : m >= 5 && m <= 7 ? "summer" : m >= 8 && m <= 10 ? "autumn" : "winter";
  const off = await open(me);
  await until(() => visible(off, "季節の飾りを見る投稿"), "投稿が出ない", 20_000);
  if ((await off.locator('[data-testid^="season-frame-"]').count()) > 0) throw new Error("オフなのに季節の飾りが出た");
  await off.context().close();
  const page = await open(me, { play: { seasonFrame: true } });
  await until(() => visible(page, "季節の飾りを見る投稿"), "投稿が出ない", 20_000);
  await goInApp(page, "/profile");
  await until(async () => (await page.getByTestId(`season-frame-${season}`).filter({ visible: true }).count()) > 0, `マイページのアイコンに、今の季節（${season}）の飾りが出ない`, 15_000);
  await shotIf(page, "scene2-season-me");
  // 自分だけ：ほかの人のプロフィールのアイコンには付かない
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, "季節の飾りを見る投稿"), "友だちのプロフィールが開かない", 15_000);
  await page.waitForTimeout(800);
  if ((await page.getByTestId(`season-frame-${season}`).filter({ visible: true }).count()) > 0) throw new Error("自分だけなのに、ほかの人のアイコンに飾りが付いた");
  const all = await open(me, { play: { seasonFrame: true }, playOpts: { seasonFrame: { who: "all" } } });
  await goInApp(all, `/user/${friend.pk}`);
  await until(async () => (await all.getByTestId(`season-frame-${season}`).filter({ visible: true }).count()) > 0, "「みんな」にしても、ほかの人のアイコンに飾りが付かない", 15_000);
  return page;
});

test("投稿・消える投稿の煙（初期オン）：期限つきの投稿が見ているあいだに消えるとき、煙を 1 回上げて一覧から消える", async () => {
  const me = user("e2e-s2-vanish-me");
  const friend = user("e2e-s2-vanish-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "ずっと残る投稿", 120);
  const expires = now() + 75;
  await publish(friend, { kind: 1, content: "もうすぐ煙になる投稿", tags: [["expiration", String(expires)]] });
  const page = await open(me, { clock: true });
  await until(() => visible(page, "もうすぐ煙になる投稿"), "期限つきの投稿が出ない", 20_000);
  if (!(await visible(page, /^あと \d+ 分 ?で消える$/))) throw new Error("消える前の「あと N 分で消える」が出ない");
  await page.evaluate(() => (window.__noroshiFx = []));
  // 一覧から消えるのは期限のあとの分の境目。その 1 秒前まで時計を飛ばし、そこからはふつうに進める
  // （一度に飛ばすと、1 分ごとの時計が先に動いて行が消え、煙の見張りが動く前に外れる。実際の時間の流れではそうならない）
  const browserNow = await page.evaluate(() => Date.now());
  await page.clock.fastForward(Math.ceil(expires / 60) * 60_000 - 1000 - browserNow);
  await page.clock.runFor(3000);
  await until(async () => (await page.evaluate(() => window.__noroshiFx.filter((k) => k === "smoke").length)) === 1, "消えるときに煙が上がらない", 15_000);
  await page.clock.runFor(16_000);
  await until(async () => !(await visible(page, "もうすぐ煙になる投稿")), "期限が過ぎても、一覧から消えない", 15_000);
  if (!(await visible(page, "ずっと残る投稿"))) throw new Error("期限のない投稿まで消えた");
  await page.clock.runFor(30_000);
  if ((await page.evaluate(() => window.__noroshiFx.length)) !== 1) throw new Error("煙が 2 回以上上がった");
  return page;
});

test("投稿・狼煙ボタン（初期オン）：ホームの見出しのボタンから「今ひま」を 1 回押すと、1 時間で消える空の合図（NIP-38）を上げて煙が上がる", async () => {
  const me = user("e2e-s2-beacon-me");
  await profile(me);
  const page = await open(me);
  const button = page.getByTestId("beacon-button").filter({ visible: true }).first();
  await until(async () => (await button.count()) > 0, "見出しに狼煙ボタンがない", 15_000);
  await page.evaluate(() => (window.__noroshiFx = []));
  await button.click();
  await page.getByText("🔥 今ひま", { exact: true }).filter({ visible: true }).first().click();
  let ev;
  await until(async () => {
    [ev] = await query({ kinds: [30315], authors: [me.pk], "#d": ["general"] });
    return !!ev;
  }, "合図がリレーに届かない", 15_000);
  if (ev.content !== "🔥 今ひま") throw new Error(`合図の中身が違う（${JSON.stringify(ev)}）`);
  // 「今ひま」は DM の上の列の今ひま（d = noroshi-chat）も同じ 1 時間で出す
  let chat;
  await until(async () => !!(chat = (await query({ kinds: [30315], authors: [me.pk], "#d": ["noroshi-chat"] }))[0]), "狼煙の今ひまが、DM の上の列の今ひまにならない", 15_000);
  const chatExp = Number(chat.tags.find((t) => t[0] === "expiration")?.[1]);
  if (!(Math.abs(chatExp - (chat.created_at + 3600)) <= 5)) throw new Error(`今ひまの期限が 1 時間でない（${chatExp - chat.created_at} 秒）`);
  const exp = Number(ev.tags.find((t) => t[0] === "expiration")?.[1]);
  if (!(Math.abs(exp - (ev.created_at + 3600)) <= 5)) throw new Error(`合図の期限が 1 時間でない（${exp - ev.created_at} 秒）`);
  await until(async () => await page.evaluate(() => window.__noroshiFx.includes("smoke")), "合図を上げても、煙が上がらない", 8000);
  await until(async () => (await page.getByRole("button", { name: "狼煙ボタン（いまの合図：🔥 今ひま）" }).count()) > 0, "ボタンが、いまの合図を出していない", 8000);
  // オフにするとボタンを出さない
  const off = await open(me, { play: { beacon: false } });
  await off.waitForTimeout(1500);
  if ((await off.getByTestId("beacon-button").count()) > 0) throw new Error("オフなのに、狼煙ボタンが出た");
  return page;
});

// ── 表示モード（modes2）。mixi・Discord・回覧板・草・早送り・星空・水槽・デスクトップ・文通
/** 端末の日付（M/D）と、きょうの 0 時（秒） */
const localToday = () => {
  const d = new Date();
  return { label: `${d.getMonth() + 1}/${d.getDate()}`, start: Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000) };
};

test("表示モード・mixi（初期オフ）：マイミク（相互フォローの人だけ）と、日記のような一覧（タイトル＝1 行目・コメントの数）。日記を押すとスレッド、マイミクを押すとプロフィール", async () => {
  const me = user("e2e-mode-mixi-me");
  const friend = user("e2e-mode-mixi-friend");
  const oneway = user("e2e-mode-mixi-oneway");
  const fan = user("e2e-mode-mixi-fan");
  await Promise.all([profile(me), profile(friend), profile(oneway), profile(fan)]);
  await contacts(me, [friend, oneway]);
  await contacts(friend, [me]);
  await contacts(oneway, [fan]);
  const diary = await note(friend, "mixi の日記のタイトル\n日記の本文", 300);
  await publish(fan, { kind: 1, content: "日記へのコメント", tags: [["e", diary.id, "", "root"], ["p", friend.pk]] });
  await note(oneway, "mixi の片思いの人の日記", 200);
  const page = await open(me, { play: { modeMixi: true } });
  await until(() => visible(page, "mixi の片思いの人の日記"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "mixi モード");
  const friends = page.getByTestId("mode-mixi-friend").filter({ visible: true });
  await until(async () => (await friends.count()) === 1, "マイミク（相互フォローの人）が出ない", 20_000);
  await until(() => visible(page, "マイミク（1人）"), "マイミクの人数が出ない", 10_000);
  if ((await friends.first().getAttribute("aria-label")) !== "マイミク：e2e-mode-mixi-friend") throw new Error(`マイミクに相互フォローでない人が出ている（${await friends.first().getAttribute("aria-label")}）`);
  const rows = page.getByTestId("mode-mixi-diary").filter({ visible: true });
  await until(async () => (await rows.count()) >= 2, "日記の一覧が出ない", 15_000);
  await until(async () => (await page.getByLabel(/^mixi の日記のタイトル（e2e-mode-mixi-friend・コメント 1）/).count()) === 1, "日記のタイトル（1 行目）とコメントの数が出ない", 15_000);
  if (await visible(page, "日記の本文")) throw new Error("日記の一覧に、本文の 2 行目まで出ている");
  await shotIf(page, "mode-mixi");
  await page.getByLabel(/^mixi の日記のタイトル（/).click();
  await until(() => page.url().includes(`/thread/${diary.id}`), "日記を押しても、その投稿のスレッドが開かない");
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await friends.first().click();
  await until(() => page.url().includes(`/user/${friend.pk}`), "マイミクを押しても、その人のプロフィールが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・Discord（初期オフ）：フォローしているタグがチャンネルに並び、選ぶとそのタグの投稿を会話の形で（続けて書いたものは名前を 1 つに）。スマホは引き出しから選び、押すとスレッド", async () => {
  const me = user("e2e-mode-dc-me");
  const friend = user("e2e-mode-dc-friend");
  const stranger = user("e2e-mode-dc-stranger");
  await Promise.all([profile(me), profile(friend), profile(stranger)]);
  await contacts(me, [friend]);
  await publish(me, { kind: 10015, created_at: now() - 600, content: "", tags: [["t", "e2edctag"]] });
  await note(friend, "Discord のこのフィードの投稿", 400);
  const first = await publish(stranger, { kind: 1, created_at: now() - 300, content: "Discord のタグの 1 つ目 #e2edctag", tags: [["t", "e2edctag"]] });
  await publish(stranger, { kind: 1, created_at: now() - 240, content: "Discord のタグの 2 つ目 #e2edctag", tags: [["t", "e2edctag"]] });
  const page = await open(me, { play: { modeDiscord: true } });
  await until(() => visible(page, "Discord のこのフィードの投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "Discord モード");
  await until(async () => (await page.getByTestId("mode-discord-msg").filter({ visible: true }).count()) >= 1, "Discord モードに、このフィードの投稿が出ない", 15_000);
  // スマホは左の列を引き出しに
  await page.getByLabel("チャンネルの一覧", { exact: true }).click();
  const channel = page.getByRole("radio", { name: "チャンネル：e2edctag" });
  await channel.waitFor({ timeout: 10_000 });
  await shotIf(page, "mode-discord-drawer");
  await channel.click();
  await until(async () => (await page.getByTestId("mode-discord-title").innerText()).trim() === "e2edctag", "チャンネルを選んでも、見出しが替わらない", 10_000);
  await until(() => visible(page, "Discord のタグの 1 つ目 #e2edctag"), "タグのチャンネルに、そのタグの投稿が出ない", 20_000);
  await until(() => visible(page, "Discord のタグの 2 つ目 #e2edctag"), "タグのチャンネルに、2 つ目の投稿が出ない", 10_000);
  if (await visible(page, "Discord のこのフィードの投稿")) throw new Error("タグのチャンネルに、タグのない投稿が出ている");
  // 同じ人が続けて書いたものは、見出し（名前）が 1 つ
  await until(async () => (await page.getByTestId("mode-discord-msg").filter({ visible: true }).count()) === 1 && (await page.getByTestId("mode-discord-follow").filter({ visible: true }).count()) === 1, "続けて書いた投稿が、1 つの見出しにまとまらない", 10_000);
  await shotIf(page, "mode-discord");
  await page.getByText("Discord のタグの 1 つ目 #e2edctag").first().click();
  await until(() => page.url().includes(`/thread/${first.id}`), "投稿を押しても、そのスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・回覧板（初期オフ）：人のリストを選び、その人たちの投稿を回覧板の紙に。リアクションは押した人の名前のハンコで、押すとスレッド", async () => {
  const me = user("e2e-mode-kr-me");
  const friend = user("e2e-mode-kr-friend");
  const other = user("e2e-mode-kr-other");
  const fan = user("e2e-mode-kr-fan");
  await Promise.all([profile(me), profile(friend), profile(other), profile(fan)]);
  await contacts(me, [friend, other]);
  await publish(me, { kind: 30000, created_at: now() - 600, content: "", tags: [["d", "e2e-kairan"], ["title", "ご近所"], ["p", friend.pk]] });
  const sheet = await note(friend, "回覧板のお知らせ：ごみの日が変わります", 300);
  await note(other, "回覧板に回らない人の投稿", 200);
  await publish(fan, { kind: 7, content: "+", tags: [["e", sheet.id], ["p", friend.pk]] });
  const page = await open(me, { play: { modeKairan: true } });
  await until(() => visible(page, "回覧板に回らない人の投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "回覧板モード");
  const radio = page.getByRole("radio", { name: "回すリスト：ご近所" });
  await until(async () => (await radio.count()) > 0 && (await radio.getAttribute("aria-checked")) === "true", "人のリストが選ばれない", 15_000);
  const sheets = page.getByTestId("mode-kairan-sheet").filter({ visible: true });
  await until(async () => (await sheets.count()) === 1, "回覧板に、リストの人の投稿が出ない", 20_000);
  if (await visible(page, "回覧板に回らない人の投稿")) throw new Error("回覧板に、リストにいない人の投稿が出ている");
  await until(async () => (await page.getByLabel("e2e-mode-kr-fan のハンコ").count()) === 1, "リアクションした人のハンコが出ない", 20_000);
  if ((await page.getByLabel("e2e-mode-kr-fan のハンコ").innerText()).trim() !== "E") throw new Error("ハンコに名前のはじめの文字が入らない");
  await shotIf(page, "mode-kairan");
  await sheets.first().click();
  await until(() => page.url().includes(`/thread/${sheet.id}`), "回覧を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・草（初期オフ）：日ごとの投稿の数をマス目に。日を押すとその日の投稿、「自分」に切り替えると自分の投稿の日を数える。押すとスレッド", async () => {
  const me = user("e2e-mode-kusa-me");
  const friend = user("e2e-mode-kusa-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const { label, start } = localToday();
  const ago = (n) => Math.min(n, Math.max(1, now() - start - 2));
  await note(friend, "草の友だちの投稿", ago(300));
  await note(friend, "草の友だちの 2 つ目", ago(200));
  const mine = await note(me, "草の自分の投稿", ago(100));
  const page = await open(me, { play: { modeKusa: true } });
  await until(() => visible(page, "草の友だちの 2 つ目"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "草モード");
  const today = page.getByLabel(new RegExp(`^${label}：\\d+ 投稿$`));
  await until(async () => /：[2-9]\d* 投稿$/.test((await today.first().getAttribute("aria-label").catch(() => "")) ?? ""), "きょうのマス目に投稿の数が入らない", 15_000);
  await shotIf(page, "mode-kusa");
  await today.first().click();
  await until(() => visible(page, `${label} の投稿`), "日を押しても、その日の一覧の見出しが出ない", 10_000);
  await until(() => visible(page, "草の友だちの投稿"), "その日の投稿が出ない", 10_000);
  // 自分の草
  await page.getByRole("radio", { name: "数える投稿：自分" }).click();
  await until(() => visible(page, /^自分の草（1 投稿）$/), "「自分」に切り替えても、自分の投稿を数えない", 20_000);
  await page.getByLabel(`${label}：1 投稿`).first().click();
  await until(() => visible(page, "草の自分の投稿"), "自分のその日の投稿が出ない", 15_000);
  if (await visible(page, "草の友だちの投稿")) throw new Error("「自分」のその日の一覧に、ほかの人の投稿が出ている");
  await page.getByText("草の自分の投稿").first().click();
  await until(() => page.url().includes(`/thread/${mine.id}`), "投稿を押しても、そのスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・早送り（初期オフ）：きょうの投稿を時刻の順に 1 件ずつ流す。再生すると時計が進んで投稿が順に出て、最後まで流すと「流し終えました」。押すとスレッド", async () => {
  const me = user("e2e-mode-ff-me");
  const friend = user("e2e-mode-ff-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const { start } = localToday();
  const ago = (n) => Math.min(n, Math.max(1, now() - start - 2));
  await note(friend, "早送りの朝の投稿", ago(3 * 3600));
  const late = await note(friend, "早送りの新しい投稿", ago(30));
  const page = await open(me, { play: { modeFastForward: true } });
  await until(() => visible(page, "早送りの新しい投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "早送りモード");
  await until(() => visible(page, /いままでの 2 件を、60 秒で流します/), "きょうの投稿の数が出ない", 15_000);
  if ((await page.getByTestId("mode-ff-clock").innerText()).trim() !== "00:00") throw new Error("再生する前の時計が 0:00 でない");
  await page.getByRole("radio", { name: "速さ：2 倍" }).click();
  await until(() => visible(page, /いままでの 2 件を、30 秒で流します/), "速さを変えても、流す長さが変わらない", 5_000);
  await page.getByRole("button", { name: "再生" }).click();
  await until(async () => (await page.getByTestId("mode-ff-clock").innerText()).trim() !== "00:00", "再生しても時計が進まない", 5_000);
  await until(() => visible(page, "早送りの朝の投稿"), "時計が進んでも、投稿が流れてこない", 40_000);
  // 1 件ずつ
  if (await visible(page, "早送りの新しい投稿")) throw new Error("まだ書かれていない時刻なのに、新しい投稿が出ている");
  await until(() => visible(page, "早送りの新しい投稿"), "次の投稿に入れ替わらない", 40_000);
  if ((await page.getByTestId("mode-ff-card").filter({ visible: true }).count()) !== 1) throw new Error("流している投稿が 1 件でない");
  await until(async () => (await page.getByTestId("mode-ff-done").count()) === 1, "最後まで流しても「流し終えました」が出ない", 15_000);
  await shotIf(page, "mode-ff");
  await page.getByTestId("mode-ff-card").first().click();
  await until(() => page.url().includes(`/thread/${late.id}`), "流れている投稿を押しても、そのスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・星空（初期オフ）：投稿した人が星に（反応の多い人は名前つき）。開いたあとに投稿した人の星が瞬き、押すとその人の最新の投稿", async () => {
  const me = user("e2e-mode-star-me");
  const friend = user("e2e-mode-star-friend");
  const quiet = user("e2e-mode-star-quiet");
  const fan = user("e2e-mode-star-fan");
  await Promise.all([profile(me), profile(friend), profile(quiet)]);
  await contacts(me, [friend, quiet]);
  const old = await note(friend, "星空の友だちの投稿", 300);
  await note(quiet, "星空の静かな人の投稿", 200);
  await publish(fan, { kind: 7, content: "+", tags: [["e", old.id], ["p", friend.pk]] });
  const page = await open(me, { play: { modeStars: true } });
  await until(() => visible(page, "星空の静かな人の投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "星空モード");
  const stars = page.getByTestId("mode-stars-star").filter({ visible: true });
  await until(async () => (await stars.count()) === 2, "投稿した人が星にならない", 15_000);
  await until(() => visible(page, "e2e-mode-star-friend"), "星に名前が出ない", 10_000);
  if ((await page.getByTestId("mode-stars-fresh").count()) !== 0) throw new Error("開く前の投稿なのに、星が瞬いている");
  await sleep(1100);
  const fresh = await note(friend, "星空の新しい投稿", 0);
  await until(async () => (await page.getByTestId("mode-stars-fresh").count()) === 1, "新しく投稿した人の星が瞬かない", 20_000);
  await shotIf(page, "mode-stars");
  await page.getByLabel("e2e-mode-star-friend の星。押すと最新の投稿へ").click();
  await until(() => page.url().includes(`/thread/${fresh.id}`), "星を押しても、その人の最新の投稿が開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・水槽（初期オフ）：新しい投稿が魚になって泳ぎ（12 匹まで）、押すと泡が出てスレッドが開く", async () => {
  const me = user("e2e-mode-aq-me");
  const friend = user("e2e-mode-aq-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  let last = null;
  for (let i = 0; i < 14; i++) last = await note(friend, `水槽の投稿 ${i}`, 300 - i * 10);
  const page = await open(me, { play: { modeAquarium: true } });
  await until(() => visible(page, "水槽の投稿 13"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "水槽モード");
  const fish = page.getByTestId("mode-aquarium-fish");
  await until(async () => (await fish.count()) === 12, `魚が 12 匹にならない（${await fish.count()} 匹）`, 15_000);
  // 泳いでいる（左右に動く）
  const x0 = (await fish.first().boundingBox())?.x ?? 0;
  await sleep(1500);
  const x1 = (await fish.first().boundingBox())?.x ?? 0;
  if (Math.abs(x1 - x0) < 2) throw new Error("魚が泳いでいない");
  await shotIf(page, "mode-aquarium");
  await page.getByLabel(/^e2e-mode-aq-friend の魚：水槽の投稿 13。/).click({ force: true });
  await until(async () => (await page.getByTestId("mode-aquarium-bubbles").count()) >= 1, "魚を押しても泡が出ない", 3_000);
  await until(() => page.url().includes(`/thread/${last.id}`), "魚を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・デスクトップ（初期オフ）：人ごとのウィンドウにその人の最新の投稿。スマホは 1 枚ずつ ‹ › で切り替え、パソコンの幅では重ねて並べてドラッグで動かせる", async () => {
  const me = user("e2e-mode-desk-me");
  const a = user("e2e-mode-desk-a");
  const b = user("e2e-mode-desk-b");
  await Promise.all([profile(me), profile(a), profile(b)]);
  await contacts(me, [a, b]);
  await note(a, "デスクトップの a の古い投稿", 400);
  await note(b, "デスクトップの b の投稿", 300);
  const latestA = await note(a, "デスクトップの a の新しい投稿", 100);
  const page = await open(me, { play: { modeDesktop: true } });
  await until(() => visible(page, "デスクトップの b の投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "デスクトップモード");
  await until(async () => (await page.getByLabel("e2e-mode-desk-a のウィンドウ").count()) === 1, "新しく投稿した人のウィンドウが先に出ない", 15_000);
  await until(() => visible(page, "1 / 2"), "ウィンドウの数が出ない", 10_000);
  await until(async () => (await page.getByTestId("mode-desktop-post").filter({ visible: true }).count()) === 2, "ウィンドウに、その人の投稿が並ばない", 10_000);
  await page.getByLabel("次のウィンドウ").click();
  await until(async () => (await page.getByLabel("e2e-mode-desk-b のウィンドウ").count()) === 1, "‹ › で次のウィンドウに切り替わらない", 10_000);
  await page.getByLabel("前のウィンドウ").click();
  await page.getByText("デスクトップの a の新しい投稿").first().click();
  await until(() => page.url().includes(`/thread/${latestA.id}`), "ウィンドウの投稿を押しても、そのスレッドが開かない");
  await page.context().close();
  // パソコンの幅：重ねて並べ、タイトルバーをドラッグで動かせる
  const wide = await open(me, { width: 1280, height: 860, play: { modeDesktop: true } });
  await until(() => visible(wide, "デスクトップの b の投稿"), "ホームに投稿が出ない（パソコンの幅）", 20_000);
  await pickViewMode(wide, "デスクトップモード");
  const wins = wide.getByTestId("mode-desktop-window").filter({ visible: true });
  await until(async () => (await wins.count()) === 2, "パソコンの幅で、ウィンドウが重ねて並ばない", 15_000);
  const win = wide.getByLabel("e2e-mode-desk-b のウィンドウ");
  const before = await win.boundingBox();
  const t0 = await wide.getByText("e2e-mode-desk-b.txt").boundingBox();
  await wide.mouse.move(t0.x + 10, t0.y + 6);
  await wide.mouse.down();
  for (let i = 1; i <= 8; i++) await wide.mouse.move(t0.x + 10 + i * 20, t0.y + 6 + i * 10);
  await wide.mouse.up();
  await until(async () => {
    const after = await win.boundingBox();
    return !!after && !!before && after.x - before.x > 100 && after.y - before.y > 50;
  }, "タイトルバーをドラッグしても、ウィンドウが動かない", 5_000);
  await shotIf(wide, "mode-desktop");
  if (wide.errors.length > 0) throw new Error(`エラー：${wide.errors[0]}`);
  return wide;
});

test("表示モード・文通（初期オフ）：投稿は書かれてから 3 時間たって手紙として届き、まだのものは「運ばれています（あと N 時間）」。相手ごとに届くまでの時間を変えられ、押すとスレッド", async () => {
  const me = user("e2e-mode-letter-me");
  const friend = user("e2e-mode-letter-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const arrived = await note(friend, "文通の届いた手紙", 4 * 3600);
  await note(friend, "文通の運ばれている手紙", 90 * 60);
  const page = await open(me, { play: { modeLetters: true } });
  await until(() => visible(page, "文通の運ばれている手紙"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "文通モード");
  const letters = page.getByTestId("mode-letters-letter").filter({ visible: true });
  await until(async () => (await letters.count()) === 1, "書かれてから 3 時間たった投稿が、手紙として届かない", 20_000);
  if (await visible(page, "文通の運ばれている手紙")) throw new Error("まだ 3 時間たっていない投稿が、手紙として出ている");
  const coming = page.getByLabel(/^e2e-mode-letter-friendさんの手紙が運ばれています（あと 2 時間）/);
  await until(async () => (await coming.count()) === 1, "「運ばれています（あと 2 時間）」の札が出ない", 10_000);
  await shotIf(page, "mode-letters");
  // 相手ごとに届くまでの時間を 1 時間に
  await coming.click();
  await page.getByText("1 時間", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await letters.count()) === 2, "届くまでの時間を 1 時間にしても、手紙が届かない", 10_000);
  await until(async () => (await page.getByTestId("mode-letters-coming").count()) === 0, "全部届いたのに、運ばれている札が残っている", 10_000);
  await page.getByText("文通の届いた手紙").first().click();
  await until(() => page.url().includes(`/thread/${arrived.id}`), "手紙を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});
// ─── 反応と通知の演出（react4）───────────────────────────────

/** 自分の投稿へのリアクション（kind 7） */
const react4Like = (from, target, content = "+", extra = [], ago = 0) => publish(from, { kind: 7, created_at: now() - ago, content, tags: [["e", target.id], ["p", target.pubkey], ...extra] });
/** Zap の受領（kind 9735）。投稿・瓶（e）への Zap。comment はひとこと */
function react4Zap(from, to, eventId, sats, comment = "") {
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: comment, tags: [["p", to.pk], ["e", eventId], ["amount", String(sats * 1000)]] }, from.sk);
  // 受け取る人の Lightning アドレスのサーバー（ZAPPER）が書いた受領にする（zapProfile）
  return zapProfile(to).then(() => publish(ZAPPER, { kind: 9735, tags: [["p", to.pk], ["e", eventId], ["bolt11", fakeBolt11(sats)], ["description", JSON.stringify(request)]] }));
}

test("反応・燃える投稿（初期オン）：反応の数でくすぶり中・のろし中・大炎上の段階が出る。オフにすると前からの「のろし中」だけ", async () => {
  const me = user("e2e-burn-me");
  const author = user("e2e-burn-author");
  const fan = user("e2e-burn-fan");
  await Promise.all([profile(author), profile(fan)]);
  await contacts(me, [author]);
  const small = await note(author, "くすぶる投稿", 300);
  const mid = await note(author, "のろしの投稿", 200);
  const big = await note(author, "大炎上の投稿", 100);
  for (let i = 0; i < 7; i++) await react4Like(fan, small, "+", [], i); // 時刻をずらす（同じ中身・同じ時刻だと同じ id になる）
  for (let i = 0; i < 12; i++) await react4Like(fan, mid, "+", [], i); // 時刻をずらす（同じ中身・同じ時刻だと同じ id になる）
  for (let i = 0; i < 34; i++) await react4Like(fan, big, "+", [], i); // 時刻をずらす（同じ中身・同じ時刻だと同じ id になる）
  const page = await open(me);
  await until(() => visible(page, "大炎上の投稿"), "投稿が出ない", 20_000);
  const level = (n) => page.getByTestId(`burn-level-${n}`).filter({ visible: true });
  await until(async () => (await level(1).count()) === 1 && (await level(2).count()) === 1 && (await level(3).count()) === 1, "3 つの段階（くすぶり中・のろし中・大炎上）が出ない", 20_000);
  if ((await level(3).innerText()) !== "大炎上") throw new Error("大炎上の札の文が違う");
  if ((await level(1).innerText()) !== "くすぶり中") throw new Error("くすぶり中の札の文が違う");
  // 一覧の行の札に、ずっと動くもの（CSS のアニメーション）を置かない
  const anim = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="burn-level-"]')].some((el) => getComputedStyle(el).animationName !== "none"));
  if (anim) throw new Error("炎の段階の札が動き続けている");
  await shotIf(page, "react4-burning");
  // オフ：前からの「のろし中」（3 時間で 10 件から）だけ
  await turnOnPlay(page, { burningPosts: false });
  await until(() => visible(page, "大炎上の投稿"), "投稿が出ない（オフ）", 20_000);
  await until(async () => (await level(2).count()) === 2, "オフにしたのに、のろし中が 2 つにならない", 20_000);
  if ((await level(1).count()) + (await level(3).count()) > 0) throw new Error("オフにしたのに、くすぶり中・大炎上が出ている");
  return page;
});

test("反応・リアクションの雨（初期オフ）：開いているあいだに自分の投稿へ届いた絵文字が降る。オフなら降らない", async () => {
  const me = user("e2e-rain-me");
  const fan = user("e2e-rain-fan");
  await profile(fan);
  const mine = await note(me, "雨をふらせて", 120);
  const page = await open(me);
  await page.evaluate(() => (window.__noroshiFx = []));
  await sleep(2500);
  await react4Like(fan, mine, "🔥");
  await sleep(3500);
  if ((await page.evaluate(() => window.__noroshiFx)).includes("emojiRain")) throw new Error("オフなのに、リアクションの雨が降った");
  await turnOnPlay(page, { reactionRain: true });
  await page.evaluate(() => (window.__noroshiFx = []));
  await sleep(2500);
  await react4Like(fan, mine, "🎉");
  await react4Like(user("e2e-rain-fan2"), mine, "+");
  await until(async () => (await page.evaluate(() => window.__noroshiFx)).includes("emojiRain"), "リアクションが届いても、雨が降らない", 15_000);
  // 2 つは 1 回にまとめる。降るのは届いた絵文字（+ はハート）
  const glyphs = await page.getByTestId("fx-particle").allTextContents();
  if (!glyphs.some((g) => g.includes("🎉")) || !glyphs.some((g) => g.includes("❤️"))) throw new Error(`降る絵文字が違う（${[...new Set(glyphs)].join(" ")}）`);
  if ((await page.evaluate(() => window.__noroshiFx.filter((k) => k === "emojiRain").length)) !== 1) throw new Error("まとめて届いたのに、2 回降った");
  // 昔のリアクション（開く前のもの）では降らない
  await shotIf(page, "react4-rain");
  return page;
});

test("反応・Zap コメントの吹き出し（初期オン）：スレッドの投稿の下に、Zap のひとことと額が並ぶ。ひとことのない Zap は出さない。あとから届いたものも加わる", async () => {
  const me = user("e2e-zbub-me");
  const author = user("e2e-zbub-author");
  const fan = user("e2e-zbub-fan");
  const quiet = user("e2e-zbub-quiet");
  await Promise.all([profile(author), profile(fan), profile(quiet)]);
  const post = await note(author, "吹き出しを見て", 300);
  await react4Zap(fan, author, post.id, 2100, "おめでとう！");
  await react4Zap(quiet, author, post.id, 500, "");
  const page = await open(me);
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "吹き出しを見て"), "投稿が出ない", 15_000);
  const bubbles = page.getByTestId("zap-bubble").filter({ visible: true });
  await until(async () => (await bubbles.count()) === 1, "Zap のひとことの吹き出しが出ない", 15_000);
  // 名前はプロフィールが届いてから出る
  await until(async () => /e2e-zbub-fan から ⚡ 2,100 sats：おめでとう！/.test((await bubbles.first().getAttribute("aria-label")) ?? ""), "吹き出しの中身（名前・額・ひとこと）が違う", 10_000);
  // あとから届いた Zap も加わる（新しい順）
  await react4Zap(quiet, author, post.id, 21, "ナイス");
  await until(async () => (await bubbles.count()) === 2, "あとから届いた Zap のひとことが加わらない", 15_000);
  if (!/ナイス/.test((await bubbles.first().getAttribute("aria-label")) ?? "")) throw new Error("新しい吹き出しが上に来ない");
  await shotIf(page, "react4-zap-bubbles");
  await turnOnPlay(page, { zapBubbles: false });
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "吹き出しを見て"), "投稿が出ない（オフ）", 15_000);
  await sleep(2500);
  if ((await page.getByTestId("zap-bubble").count()) > 0) throw new Error("オフなのに、Zap の吹き出しが出た");
  return page;
});

test("反応・連打リアクション（初期オフ）：「⋯」→「そのほか」→「連打する」で押した回数を 1 つの kind 7 に noroshi-count で付けて送り、札に ×N が出る", async () => {
  const me = user("e2e-rapid-me");
  const author = user("e2e-rapid-author");
  const fan = user("e2e-rapid-fan");
  await Promise.all([profile(author), profile(fan)]);
  await contacts(me, [author]);
  const post = await note(author, "連打してね", 120);
  // ほかの人の連打（30 回）
  await react4Like(fan, post, "+", [["noroshi-count", "30"]]);
  const page = await open(me);
  await until(() => visible(page, "連打してね"), "投稿が出ない", 15_000);
  // 初期オフ：メニューに出ない・×N も出ない
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await sleep(500);
  if (await visible(page, "連打する")) throw new Error("オフなのに「連打する」がある");
  if ((await page.getByTestId("rapid-mark").count()) > 0) throw new Error("オフなのに ×N が出ている");
  await page.keyboard.press("Escape");
  await turnOnPlay(page, { rapidReact: true });
  await until(() => visible(page, "連打してね"), "投稿が出ない（オン）", 15_000);
  await until(async () => (await page.getByTestId("rapid-mark").filter({ visible: true }).first().textContent().catch(() => "")) === "×30", "ほかの人の連打（×30）が札に出ない", 15_000);
  await noteMenuItem(page, "連打する", true);
  const pad = page.getByTestId("rapid-pad").filter({ visible: true }).first();
  await pad.waitFor({ timeout: 8000 });
  for (let i = 0; i < 7; i++) await pad.click();
  await until(async () => (await page.getByTestId("rapid-count").filter({ visible: true }).first().textContent()) === "×7", "押した回数が数えられない", 5000);
  await shotIf(page, "react4-rapid-pad");
  await page.getByRole("button", { name: "7 回ぶん送る" }).click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "noroshi-count" && t[1] === "7")), "noroshi-count の付いたリアクションが届かない", 20_000);
  const sent = (await query({ kinds: [7], authors: [me.pk] })).filter((e) => e.tags.some((t) => t[0] === "e" && t[1] === post.id));
  if (sent.length !== 1) throw new Error(`連打が 1 つのリアクションにまとまっていない（${sent.length} 件）`);
  if (sent[0].content !== "+") throw new Error(`中身が違う（${sent[0].content}）`);
  await until(async () => (await page.getByTestId("rapid-mark").filter({ visible: true }).first().textContent().catch(() => "")) === "×37", "自分の連打が札の ×N に足されない", 10_000);
  return page;
});

test("反応・合いの手（初期オン）：リアクションを選ぶところに文字の並びが出て、押すとその文字で kind 7 を送る。並びは設定で変えられる", async () => {
  const me = user("e2e-chime-me");
  const author = user("e2e-chime-author");
  await profile(author);
  await contacts(me, [author]);
  const post = await note(author, "合いの手してね", 120);
  const page = await open(me);
  await until(() => visible(page, "合いの手してね"), "投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click();
  const chime = page.getByRole("button", { name: "合いの手「わかる」を送る" });
  await until(async () => (await chime.count()) > 0, "合いの手の並びが出ない", 8000);
  await shotIf(page, "react4-chime");
  await chime.click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk] })).some((e) => e.content === "わかる" && e.tags.some((t) => t[0] === "e" && t[1] === post.id)), "合いの手の文字のリアクションが届かない", 20_000);
  // 「最近」の絵文字には入れない
  const recent = await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.recentEmojis ?? []);
  if (JSON.stringify(recent).includes("わかる")) throw new Error("合いの手が「最近」の絵文字に入った");
  // 設定で変えた並び
  const page2 = await open(me, { playOpts: { chimeIn: { list: ["それだ", "すごい", ""] } } });
  await until(() => visible(page2, "合いの手してね"), "投稿が出ない（2）", 15_000);
  await page2.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click();
  await until(async () => (await page2.getByRole("button", { name: "合いの手「それだ」を送る" }).count()) > 0, "設定で変えた合いの手が出ない", 8000);
  if ((await page2.getByRole("button", { name: "合いの手「わかる」を送る" }).count()) > 0) throw new Error("変えたのに、はじめの並びが出ている");
  await page2.context().close();
  return page;
});

test("反応・伝書鳩（初期オフ）：開いているあいだに返信が届くと、画面の端から鳩が飛んでくる（続けては飛ばない）", async () => {
  const me = user("e2e-pigeon-me");
  const friend = user("e2e-pigeon-friend");
  await profile(friend);
  const mine = await note(me, "返事を待っています", 120);
  const page = await open(me, { play: { pigeon: true } });
  await page.evaluate(() => (window.__noroshiFx = []));
  await sleep(2500);
  await publish(friend, { kind: 1, content: "お返事です", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  await until(async () => (await page.evaluate(() => window.__noroshiFx)).includes("pigeon"), "返信が届いても、鳩が飛んでこない", 15_000);
  const glyphs = await page.getByTestId("fx-particle").allTextContents();
  if (!glyphs.some((g) => g.includes("🕊️"))) throw new Error(`飛んでくるのが鳩でない（${glyphs.join(" ")}）`);
  await shotIf(page, "react4-pigeon");
  await publish(friend, { kind: 1, content: "もう 1 つ", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  await sleep(2500);
  if ((await page.evaluate(() => window.__noroshiFx.filter((k) => k === "pigeon").length)) !== 1) throw new Error("続けて届いた返信で、鳩が 2 羽飛んだ");
  return page;
});

test("反応・Zap の着信音と振動（初期オン）：受け取った額で震え方が 3 段階（3・7・9 回）、大きいとコインの音も。オフならいつもの通知の音", async () => {
  const me = user("e2e-chime-zap-me");
  const fan = user("e2e-chime-zap-fan");
  await profile(fan);
  const mine = await note(me, "Zap を待っています", 120);
  const page = await open(me);
  await page.evaluate(() => {
    window.__noroshiFeel = [];
    window.__noroshiSound = [];
  });
  await sleep(2500);
  const feels = () => page.evaluate(() => [...window.__noroshiFeel]);
  const sounds = () => page.evaluate(() => [...window.__noroshiSound]);
  await react4Zap(fan, me, mine.id, 21, "a");
  await until(async () => (await feels()).includes("zap:3"), "21 sats で 3 回のビリビリにならない", 15_000);
  await react4Zap(fan, me, mine.id, 2100, "b");
  await until(async () => (await feels()).includes("zap:7"), "2,100 sats で 7 回のビリビリにならない", 15_000);
  await react4Zap(fan, me, mine.id, 21000, "c");
  await until(async () => (await feels()).includes("zap:9"), "21,000 sats で 9 回のビリビリにならない", 15_000);
  await until(async () => (await sounds()).includes("coin"), "大きな Zap でコインの音が鳴らない", 5000);
  if ((await sounds()).includes("alert")) throw new Error("Zap なのに、いつもの通知の音が鳴った");
  if ((await sounds()).filter((s) => s === "zap").length !== 3) throw new Error(`Zap の音の数が違う（${(await sounds()).join(",")}）`);
  // オフ：いつもの通知の音
  await turnOnPlay(page, { zapChime: false });
  await page.evaluate(() => {
    window.__noroshiFeel = [];
    window.__noroshiSound = [];
  });
  await sleep(2500);
  await react4Zap(fan, me, mine.id, 21000, "d");
  await until(async () => (await sounds()).includes("alert"), "オフにしたのに、いつもの通知の音にならない", 15_000);
  if ((await feels()).some((f) => f.startsWith("zap:"))) throw new Error("オフなのに、Zap のビリビリが出た");
  return page;
});

test("反応・今日の焚き火（初期オン）：メニューの遊び場から開け、その日に届いた反応・Zap が 1 枚のカードに出る。オフなら「いまは使えません」", async () => {
  const me = user("e2e-daily-me");
  const fan = user("e2e-daily-fan");
  await profile(fan);
  const mine = await note(me, "今日の投稿", 120);
  const page = await open(me);
  await sleep(2500);
  await react4Like(fan, mine, "+");
  await react4Zap(fan, me, mine.id, 210, "おつかれ");
  await sleep(1500);
  await goInApp(page, "/daily-fire");
  const card = page.getByTestId("daily-fire-card").filter({ visible: true }).first();
  await until(async () => /反応 1、返信 0、もらった Zap 210 sats/.test((await card.getAttribute("aria-label").catch(() => "")) ?? ""), "その日の反応・Zap がカードに出ない", 15_000);
  if (!(await visible(page, "1 回 · 210 sats"))) throw new Error("もらった Zap の行が出ない");
  if ((await page.getByTestId(/^daily-fire-heat-[1-4]$/).count()) === 0) throw new Error("火の絵が出ない");
  await shotIf(page, "react4-daily-fire");
  // 前の日へ（数はない）
  await page.getByRole("button", { name: "前の日" }).click();
  await until(async () => (await page.getByTestId("daily-fire-heat-0").count()) > 0, "前の日に移れない", 5000);
  await turnOnPlay(page, { dailyFire: false });
  await goInApp(page, "/daily-fire");
  await until(() => visible(page, "今日の焚き火はいまは使えません"), "オフなのに、今日の焚き火の画面が出る", 10_000);
  return page;
});

test("反応・割り勘 Zap（初期オフ）：Zap の画面から人を足して割合を決め、だれにいくらかを確かめてから、1 人ずつ払う", async () => {
  const me = user("e2e-wari-me");
  const author = user("e2e-wari-author");
  const friend = user("e2e-wari-friend");
  const provider = user("e2e-wari-ln");
  await profile(me);
  await lnProfile(author, "author@ln.example.com");
  await lnProfile(friend, "friend@ln.example.com");
  await contacts(me, [author, friend]);
  const post = await note(author, "割り勘してね", 60);
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me, { play: { splitZap: true } });
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  wallet.onAsk = (method, params) => {
    if (method !== "pay_invoice") return;
    const inv = ln.invoices.find((i) => i.pr === params.invoice);
    if (inv) wallet.preimages.set(params.invoice, inv.preimage);
  };
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  await goInApp(page, `/zap?event=${post.id}`);
  const link = page.getByRole("button", { name: "割り勘で送る（ほかの人にも分ける）" });
  await until(async () => (await link.count()) > 0, "Zap の画面に割り勘の入り口がない", 15_000);
  await link.click();
  await page.getByLabel("合計の額（sats）").waitFor({ timeout: 10_000 });
  await page.getByLabel("合計の額（sats）").fill("101");
  await page.getByLabel("割り勘のひとこと").fill("みんなで");
  await page.getByRole("button", { name: "分ける人を足す" }).click();
  await until(() => visible(page, "割り勘で分ける人を選ぶ"), "分ける人を選ぶ画面が出ない");
  await page.getByRole("checkbox", { name: friend.name }).click();
  await page.getByText("1 人を足す").click();
  // 1 人目は 51、2 人目は 50（足すと 101）
  await until(async () => (await page.getByLabel("e2e-wari-author に 51 sats").count()) > 0 && (await page.getByLabel("e2e-wari-friend に 50 sats").count()) > 0, "割り勘の額が出ない", 8000);
  await page.getByRole("button", { name: "e2e-wari-friend の割合を増やす" }).click();
  // 1 : 2 → 34 と 67
  await until(async () => (await page.getByLabel("e2e-wari-friend に 67 sats").count()) > 0, "割合を変えても額が変わらない", 5000);
  await shotIf(page, "react4-split-zap");
  await page.getByRole("button", { name: "101 sats を割り勘で送る" }).click();
  await until(() => visible(page, "⚡ 2 人に合わせて 101 sats を送りました"), "割り勘 Zap を送れない", 40_000);
  // 送る前に、だれにいくらかを確かめた
  const ask = page.dialogs.find((d) => d.includes("割り勘で 101 sats を送りますか？"));
  if (!ask || !ask.includes("e2e-wari-author：34 sats") || !ask.includes("e2e-wari-friend：67 sats")) throw new Error(`確かめの文が違う（${ask}）`);
  const sats = ln.invoices.map((i) => i.msat / 1000).sort((a, b) => a - b);
  if (JSON.stringify(sats) !== "[34,67]") throw new Error(`請求書の額が違う（${sats}）`);
  const toAuthor = ln.invoices.find((i) => i.msat === 34000);
  if (toAuthor.request.tags.find((t) => t[0] === "e")?.[1] !== post.id) throw new Error("1 人目（もとの相手）への Zap が投稿への Zap になっていない");
  if (ln.invoices.some((i) => i.request.content !== "みんなで")) throw new Error("ひとことが Zap に入っていない");
  if (wallet.asks.filter((a) => a.method === "pay_invoice").length !== 2) throw new Error("2 人ぶん払っていない");
  wallet.close();
  return page;
});

test("反応・投げ銭の瓶（初期オフ）：自分のプロフィールに瓶（NIP-75 の kind 9041）を置き、瓶への Zap がたまる（同じリクエストは 1 回）。しまえる", async () => {
  const me = user("e2e-jar-me");
  const fan = user("e2e-jar-fan");
  await zapProfile(me);
  await profile(fan);
  const page = await open(me, { play: { zapJar: true } });
  await goInApp(page, `/user/${me.pk}`);
  const put = page.getByRole("button", { name: "瓶を置く", exact: true }).filter({ visible: true }).first();
  await until(async () => (await put.count()) > 0, "自分のプロフィールに「瓶を置く」が出ない", 20_000);
  await put.click();
  await page.getByLabel("瓶の題").waitFor({ timeout: 10_000 });
  await page.getByLabel("瓶の題").fill("新しいマイク");
  await page.getByLabel("目標の額（sats）").fill("1000");
  await page.getByRole("button", { name: "1 週間" }).click();
  await page.getByRole("button", { name: "瓶を置く", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [9041], authors: [me.pk] })).length > 0, "瓶（kind 9041）が届かない", 20_000);
  const goal = (await query({ kinds: [9041], authors: [me.pk] }))[0];
  const tag = (n) => goal.tags.find((t) => t[0] === n);
  if (goal.content !== "新しいマイク" || tag("amount")?.[1] !== "1000000" || !tag("relays") || tag("relays").length < 2) throw new Error(`瓶のイベントの形が違う（${JSON.stringify(goal)}）`);
  if (Math.abs(Number(tag("closed_at")?.[1]) - (now() + 7 * 86400)) > 120) throw new Error("締め切り（closed_at）が 1 週間後でない");
  await goInApp(page, `/user/${me.pk}`);
  const raised = page.getByTestId("zap-jar-raised").filter({ visible: true }).first();
  await until(async () => (await raised.textContent().catch(() => "")) === "0 / 1,000 sats（0%）", "瓶のカードが出ない", 20_000);
  // 瓶への Zap（同じ Zap リクエストを包み直した受領は 1 回だけ数える）
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "がんばれ", tags: [["p", me.pk], ["e", goal.id], ["amount", "300000"]] }, fan.sk);
  const receipt = { kind: 9735, tags: [["p", me.pk], ["e", goal.id], ["bolt11", fakeBolt11(300)], ["description", JSON.stringify(request)]] };
  await publish(ZAPPER, receipt);
  await publish(ZAPPER, { ...receipt, created_at: now() + 1 });
  await until(async () => (await raised.textContent().catch(() => "")) === "300 / 1,000 sats（30%）", "瓶への Zap がたまらない（同じリクエストを 2 回数えていないか）", 20_000);
  await shotIf(page, "react4-jar");
  // ほかの人のプロフィールからも見える
  const other = await open(fan, { play: { zapJar: true } });
  await goInApp(other, `/user/${me.pk}`);
  await until(async () => (await other.getByTestId("zap-jar-raised").filter({ visible: true }).first().textContent().catch(() => "")) === "300 / 1,000 sats（30%）", "ほかの人のプロフィールで瓶が見えない", 20_000);
  if ((await other.getByRole("button", { name: "瓶をしまう" }).count()) > 0) throw new Error("ほかの人の瓶に「瓶をしまう」が出ている");
  await other.context().close();
  // しまう（NIP-09 の削除依頼。確かめのダイアログは自動で受ける）
  await page.getByRole("button", { name: "瓶をしまう" }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === goal.id)), "瓶を消す依頼が届かない", 20_000);
  await until(async () => (await page.getByRole("button", { name: "瓶を置く", exact: true }).filter({ visible: true }).count()) > 0, "しまっても、瓶のカードが残る", 20_000);
  return page;
});

/** group9：部屋（NIP-29）の準備。host がリレーの代わりに部屋の一覧（39000・39001・39002・39003）を出す */
async function g9Room(id, { admins = [], members = [], roles } = {}) {
  const host = user(`e2e-g9-${id}-relay`);
  await publish(host, { kind: 39000, content: "", tags: [["d", id], ["name", `部屋 ${id}`], ["public"], ["open"]] });
  await publish(host, { kind: 39001, content: "", tags: [["d", id], ...admins.map((u) => ["p", u.pk, "admin"])] });
  await publish(host, { kind: 39002, content: "", tags: [["d", id], ...[...admins, ...members].map((u) => ["p", u.pk])] });
  if (roles) await publish(host, { kind: 39003, content: "", tags: [["d", id], ...roles.map((r) => ["role", r])] });
  return host;
}

/** 部屋の発言の行の中のボタン（ラベル）を、発言の文から探す */
const g9RowButton = (page, text, label) =>
  page.getByText(text, { exact: true }).locator(`xpath=ancestor::div[.//*[@aria-label='${label}']][1]`).getByLabel(label, { exact: true }).first();

test("グループ（NIP-29）：管理者は発言をピン留めでき（kind 9010）、部屋の上にピン留めの帯が出る。メンバーには管理のメニューを出さない", async () => {
  const me = user("e2e-g9-pin-me");
  const friend = user("e2e-g9-pin-friend");
  await profile(friend);
  await g9Room("g9pin", { admins: [me], members: [friend] });
  const msg = await publish(friend, { kind: 9, created_at: now() - 60, content: "集合は 19 時です", tags: [["h", "g9pin"]] });
  await publish(friend, { kind: 9, created_at: now() - 30, content: "ふつうの雑談", tags: [["h", "g9pin"]] });
  const page = await open(me);
  await page.goto(`${BASE}/group/g9pin?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(page, "集合は 19 時です"), "部屋の発言が出ない", 15_000);
  if ((await page.getByLabel(/^ピン留め：/).count()) > 0) throw new Error("ピン留めする前から帯が出ている");
  await g9RowButton(page, "集合は 19 時です", "管理のメニュー").click();
  await page.getByText("ピン留めする", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [9010], authors: [me.pk], "#h": ["g9pin"] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === msg.id)), "ピン留めの一覧（kind 9010、h と e）が届かない", 15_000);
  if (!page.dialogs.some((d) => d.includes("この発言をピン留めしますか"))) throw new Error("ピン留めする前に確かめていない");
  await until(async () => (await page.getByLabel("ピン留め：集合は 19 時です").count()) > 0, "部屋の上にピン留めの帯が出ない", 15_000);
  // リレーが作り直した 39005 からも読める（開き直しても帯が出る）
  await until(async () => (await query({ kinds: [39005], "#d": ["g9pin"] })).length > 0, "テスト用リレーが 39005 を作り直さない", 10_000);
  await page.goto(`${BASE}/group/g9pin?relay=${encodeURIComponent(RELAY)}`);
  await until(async () => (await page.getByLabel("ピン留め：集合は 19 時です").count()) > 0, "開き直すとピン留めの帯が出ない（39005 を読んでいない）", 15_000);
  // メンバー（管理者でない人）の画面：帯は出るが、管理のメニューは出さない
  const other = await open(friend);
  await other.goto(`${BASE}/group/g9pin?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(other, "集合は 19 時です"), "メンバーの画面に発言が出ない", 15_000);
  await until(async () => (await other.getByLabel(/^ピン留め：/).count()) > 0, "メンバーの画面にピン留めの帯が出ない", 15_000);
  if ((await other.getByLabel("管理のメニュー").count()) > 0) throw new Error("管理者でない人に管理のメニューを出している");
  await other.close();
  return page;
});

test("グループ（NIP-29）：管理者は発言を消し（kind 9005）、役を付け（kind 9000）、人を外せる（kind 9001）。どれも確かめてから送る", async () => {
  const me = user("e2e-g9-mod-me");
  const friend = user("e2e-g9-mod-friend");
  const troll = user("e2e-g9-mod-troll");
  await profile(friend);
  await profile(troll);
  await g9Room("g9mod", { admins: [me], members: [friend, troll], roles: ["admin", "moderator"] });
  await publish(friend, { kind: 9, created_at: now() - 90, content: "よろしくお願いします", tags: [["h", "g9mod"]] });
  await publish(troll, { kind: 9, created_at: now() - 60, content: "荒らしの書き込み 1", tags: [["h", "g9mod"]] });
  const spam = await publish(troll, { kind: 9, created_at: now() - 30, content: "荒らしの書き込み 2", tags: [["h", "g9mod"]] });
  const page = await open(me);
  await page.goto(`${BASE}/group/g9mod?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(page, "荒らしの書き込み 2"), "部屋の発言が出ない", 15_000);
  // 消す
  await g9RowButton(page, "荒らしの書き込み 2", "管理のメニュー").click();
  await page.getByText("発言を消す（管理者）", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [9005], authors: [me.pk], "#h": ["g9mod"] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === spam.id)), "発言を消す（kind 9005、h と e）が届かない", 15_000);
  if (!page.dialogs.some((d) => d.includes("この発言を消しますか"))) throw new Error("消す前に確かめていない");
  await until(async () => !(await visible(page, "荒らしの書き込み 2")), "消した発言が画面に残っている", 15_000);
  // 役を付ける（部屋の役の一覧 39003 から選ぶ）
  await g9RowButton(page, "よろしくお願いします", "管理のメニュー").click();
  await page.getByText("役を付ける…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("moderator", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [9000], authors: [me.pk], "#h": ["g9mod"] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === friend.pk && t[2] === "moderator")), "役を付ける（kind 9000、p と役）が届かない", 15_000);
  if (!page.dialogs.some((d) => d.includes("moderator"))) throw new Error("役を付ける前に確かめていない");
  // 人を外す
  await g9RowButton(page, "荒らしの書き込み 1", "管理のメニュー").click();
  await page.getByText("この人を部屋から外す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [9001], authors: [me.pk], "#h": ["g9mod"] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === troll.pk)), "人を外す（kind 9001、p）が届かない", 15_000);
  // テスト用リレーがメンバーの一覧（39002）・管理者の一覧（39001）を作り直す
  await until(
    async () => {
      const members = (await query({ kinds: [39002], "#d": ["g9mod"] })).sort((a, b) => b.created_at - a.created_at)[0];
      const admins = (await query({ kinds: [39001], "#d": ["g9mod"] })).sort((a, b) => b.created_at - a.created_at)[0];
      return !!members && !members.tags.some((t) => t[1] === troll.pk) && !!admins?.tags.some((t) => t[1] === friend.pk && t[2] === "moderator");
    },
    "テスト用リレーが、外した人・付けた役を部屋の一覧に入れない",
    10_000,
  );
  return page;
});

test("グループ（NIP-29）：部屋で使われたカスタム絵文字（NIP-30）を、リアクションのピッカーの先頭に出し、選ぶと emoji タグ付きで送る", async () => {
  const me = user("e2e-g9-emoji-me");
  const friend = user("e2e-g9-emoji-friend");
  await profile(friend);
  await g9Room("g9emoji", { members: [me, friend] });
  const msg = await publish(friend, { kind: 9, created_at: now() - 60, content: "おつかれさま", tags: [["h", "g9emoji"], ["emoji", "g9neko", "https://example.com/g9neko.png"]] });
  // ほかの部屋の絵文字・http の絵文字は出さない
  await publish(friend, { kind: 9, created_at: now() - 50, content: "よその部屋", tags: [["h", "elsewhere"], ["emoji", "g9other", "https://example.com/other.png"]] });
  await publish(friend, { kind: 9, created_at: now() - 40, content: "古い書き方", tags: [["h", "g9emoji"], ["emoji", "g9http", "http://example.com/http.png"]] });
  const page = await open(me);
  await page.goto(`${BASE}/group/g9emoji?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(page, "おつかれさま"), "部屋の発言が出ない", 15_000);
  await g9RowButton(page, "おつかれさま", "リアクションを選ぶ").click();
  await until(async () => (await page.getByLabel("この部屋の絵文字（たたむ）").count()) > 0, "ピッカーに「この部屋の絵文字」が出ない", 10_000);
  const lead = await page.getByLabel("この部屋の絵文字（たたむ）").first().boundingBox();
  const moji = await page.getByLabel("文字スタンプ（たたむ）").first().boundingBox();
  if (!lead || !moji || lead.y > moji.y) throw new Error("部屋の絵文字がピッカーの先頭にない");
  if ((await page.getByLabel(":g9other:").count()) > 0 || (await page.getByLabel(":g9http:").count()) > 0) throw new Error("ほかの部屋・http の絵文字を出している");
  await page.getByLabel(":g9neko:").first().click();
  await until(
    async () =>
      (await query({ kinds: [7], authors: [me.pk], "#h": ["g9emoji"] })).some(
        (e) => e.content === ":g9neko:" && e.tags.some((t) => t[0] === "emoji" && t[1] === "g9neko" && t[2] === "https://example.com/g9neko.png") && e.tags.some((t) => t[0] === "e" && t[1] === msg.id),
      ),
    "部屋の絵文字のリアクション（kind 7、:name: と emoji タグ）が届かない",
    15_000,
  );
  return page;
});

test("グループ（NIP-29）：部屋の話題（kind 11）を上の札（チャンネル）に並べ、選ぶとその話題の返信だけを出して返信できる", async () => {
  const me = user("e2e-g9-ch-me");
  const friend = user("e2e-g9-ch-friend");
  await profile(friend);
  await g9Room("g9ch", { members: [me, friend] });
  await publish(friend, { kind: 9, created_at: now() - 120, content: "チャットのほうの発言", tags: [["h", "g9ch"]] });
  const topic = await publish(friend, { kind: 11, created_at: now() - 100, content: "薪の話をしよう", tags: [["h", "g9ch"], ["title", "薪のチャンネル"]] });
  await publish(friend, {
    kind: 1111,
    created_at: now() - 80,
    content: "広葉樹がいいよ",
    tags: [["h", "g9ch"], ["E", topic.id, "", friend.pk], ["K", "11"], ["P", friend.pk], ["e", topic.id, "", friend.pk], ["k", "11"], ["p", friend.pk]],
  });
  const page = await open(me);
  await page.goto(`${BASE}/group/g9ch?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(page, "チャットのほうの発言"), "部屋の発言が出ない", 15_000);
  await until(async () => (await page.getByRole("tab", { name: "チャンネル：薪のチャンネル" }).count()) > 0, "話題がチャンネルの札に出ない", 15_000);
  await page.getByRole("tab", { name: "チャンネル：薪のチャンネル" }).click();
  await until(() => visible(page, "広葉樹がいいよ"), "チャンネルを選んでも、話題の返信が出ない", 15_000);
  if (await visible(page, "チャットのほうの発言")) throw new Error("チャンネルを選んでも、チャットの発言が出ている");
  await page.getByLabel("話題に返信する").fill("針葉樹もよく燃える");
  await page.getByLabel("返信を送る").click();
  await until(
    async () => (await query({ kinds: [1111], authors: [me.pk], "#h": ["g9ch"] })).some((e) => e.content === "針葉樹もよく燃える" && e.tags.some((t) => t[0] === "E" && t[1] === topic.id)),
    "チャンネルからの返信（kind 1111、h と E）が届かない",
    15_000,
  );
  await until(() => visible(page, "針葉樹もよく燃える"), "送った返信がチャンネルに出ない");
  await page.getByRole("tab", { name: "チャンネル：チャット" }).click();
  await until(() => visible(page, "チャットのほうの発言"), "「チャット」に戻ってもチャットの発言が出ない");
  if ((await page.getByLabel("この部屋の話題（スレッド）を見る").count()) === 0) throw new Error("話題の一覧への入り口がなくなった");
  return page;
});

test("イベント（NIP-52）：月の表示で予定のある日に印が出て、日を押すとその日の予定が出る。前・次の月へ動ける", async () => {
  const me = user("e2e-g9-cal-me");
  const host = user("e2e-g9-cal-host");
  await profile(host);
  await contacts(me, [host]);
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const at15 = Math.floor(new Date(d.getFullYear(), d.getMonth(), 15, 12).getTime() / 1000);
  await publish(host, { kind: 31923, content: "", tags: [["d", "g9a"], ["title", "月なかの勉強会"], ["start", String(at15)], ["end", String(at15 + 3600)]] });
  await publish(host, { kind: 31922, content: "", tags: [["d", "g9b"], ["title", "まる一日の祭り"], ["start", `${d.getFullYear()}-${pad(d.getMonth() + 1)}-20`]] });
  const page = await open(me);
  await page.goto(`${BASE}/events`);
  await page.getByRole("tab", { name: "月の表示" }).click({ timeout: 15_000 });
  await until(async () => (await page.getByLabel("15 日：予定 1 件").count()) > 0, "予定のある日（15 日）に印が出ない", 15_000);
  await until(async () => (await page.getByLabel("20 日：予定 1 件").count()) > 0, "日付の予定（20 日）に印が出ない", 15_000);
  await page.getByLabel("15 日：予定 1 件").click();
  await until(() => visible(page, "月なかの勉強会"), "日を押しても、その日の予定が出ない");
  if (await visible(page, "まる一日の祭り")) throw new Error("ほかの日の予定まで出ている");
  await page.getByLabel("次の月").click();
  await until(async () => (await page.getByLabel("15 日：予定 1 件").count()) === 0, "次の月にも、この月の予定の印が出ている");
  await page.getByLabel("前の月").click();
  await until(async () => (await page.getByLabel("15 日：予定 1 件").count()) > 0, "前の月に戻っても印が出ない");
  return page;
});

test("ライブ（NIP-53）：始まる時刻を 1 日以上過ぎたまま更新のない「予定」の配信は、一覧に残さない", async () => {
  const me = user("e2e-g9-live-me");
  const host = user("e2e-g9-live-host");
  await profile(host);
  await contacts(me, [host]);
  const old = now() - 3 * 86400;
  await publish(host, { kind: 30311, created_at: old, content: "", tags: [["d", "g9old"], ["title", "昔のまま残った予定"], ["status", "planned"], ["starts", String(old + 3600)]] });
  await publish(host, { kind: 30311, content: "", tags: [["d", "g9next"], ["title", "明日の配信の予定"], ["status", "planned"], ["starts", String(now() + 86400)]] });
  const page = await open(me);
  await page.goto(`${BASE}/live`);
  await until(() => visible(page, "明日の配信の予定"), "これからの予定の配信が出ない", 15_000);
  await sleep(800);
  if (await visible(page, "昔のまま残った予定")) throw new Error("昔の予定の配信が、一覧に残っている");
  return page;
});

// ── みんなで遊ぶ（まとまり live8）：焚き火部屋・乾杯・絵しりとり・リレー小説・じゃんけん・深夜タイムライン・一斉投稿・会場チェックイン

/** テスト用リレーを別の接続で購読し、届いたもの（一時イベントも）を集める */
async function live8Watch(filter) {
  const ws = new WebSocket(RELAY);
  const events = [];
  await new Promise((r) => ws.on("open", r));
  ws.on("message", (d) => {
    const m = JSON.parse(String(d));
    if (m[0] === "EVENT") events.push(m[2]);
  });
  ws.send(JSON.stringify(["REQ", `lw${Math.random().toString(36).slice(2)}`, filter]));
  return { events, close: () => ws.close() };
}
const live8Room = (name) => [["t", "noroshi-campfire"], ["noroshi-room", name]];
const live8Seats = (page) => page.getByTestId("campfire-seat").filter({ visible: true }).count();
/** 返信のタグ（NIP-10） */
const live8Reply = (root, parent, extra = []) => [["e", root.id, "", "root"], ...(parent && parent.id !== root.id ? [["e", parent.id, "", "reply"]] : []), ["p", (parent ?? root).pubkey], ...extra];

test("焚き火部屋：入ると「いる」を公開の一時イベントで出し、同じ部屋のフォローの人の顔が焚き火のまわりに並ぶ。知らない人・別の部屋の人は出さない。オフなら画面は案内だけ", async () => {
  const me = user("e2e-fire-me");
  const friend = user("e2e-fire-friend");
  const stranger = user("e2e-fire-stranger");
  const other = user("e2e-fire-other");
  await Promise.all([profile(me), profile(friend), profile(stranger), profile(other)]);
  await contacts(me, [friend, other]);
  // オフのとき：中身を読み込まずに案内だけ
  const off = await open(me);
  await goInApp(off, "/campfire");
  await until(() => visible(off, "焚き火部屋はいまは使えません"), "オフのとき、案内が出ない");
  await off.context().close();

  const heard = await live8Watch({ kinds: [20771, 20772], "#t": ["noroshi-campfire"] });
  const page = await open(me, { play: { campfireRoom: true } });
  await goInApp(page, "/campfire");
  await until(() => page.getByText(/だれでも読めます/).count().then((n) => n > 0), "公開の一時イベントの注意が出ない");
  await page.getByLabel("部屋の名前").fill("e2e-ひろば");
  await page.getByText("部屋に入る", { exact: true }).click();
  let mine;
  await until(() => !!(mine = heard.events.find((e) => e.pubkey === me.pk && e.kind === 20771)), "部屋に入っても、「いる」の一時イベント（kind 20771）を出さない", 15_000);
  if (mine.content !== "" || !mine.tags.some((t) => t[0] === "t" && t[1] === "noroshi-campfire") || !mine.tags.some((t) => t[0] === "noroshi-room" && t[1] === "e2e-ひろば")) throw new Error(`「いる」の形が違う：${JSON.stringify(mine)}`);
  // フォローの人・知らない人が同じ部屋に、フォローの人が別の部屋にいる（一時イベントは保存されないので、出しなおしながら待つ）
  await until(
    async () => {
      await publish(friend, { kind: 20771, tags: live8Room("e2e-ひろば") });
      await publish(stranger, { kind: 20771, tags: live8Room("e2e-ひろば") });
      await publish(other, { kind: 20771, tags: live8Room("e2e-ちがう部屋") });
      return (await live8Seats(page)) === 2 && (await visible(page, "e2e-fire-friend"));
    },
    "同じ部屋のフォローの人が、焚き火のまわりに並ばない",
    20_000,
  );
  if (await visible(page, "e2e-fire-stranger")) throw new Error("フォローしていない人を、はじめから出している");
  if (await visible(page, "e2e-fire-other")) throw new Error("別の部屋の人を出している");
  await until(() => page.getByText(/フォローしていない 1 人は出していません/).count().then((n) => n > 0), "知らない人の数を知らせない");
  // 「フォローしている人だけ表示」を切ると、知らない人も出る
  await page.getByRole("switch", { name: "フォローしている人だけ表示" }).click();
  await until(async () => (await live8Seats(page)) === 3, "切り替えても、知らない人が出ない");
  await shotIf(page, "live8-campfire");
  // 出ていくと止まる
  await page.getByText("出ていく", { exact: true }).click();
  await until(() => visible(page, "部屋に入る"), "出ていっても、部屋の名前の画面に戻らない");
  heard.close();
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("乾杯ボタン：同じ 10 秒のあいだに押した人どうしで「〇〇さんと乾杯！」と紙吹雪。押したことは一時イベント（kind 20772）で出す", async () => {
  const me = user("e2e-kanpai-me");
  const friend = user("e2e-kanpai-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const heard = await live8Watch({ kinds: [20772], "#t": ["noroshi-campfire"] });
  const page = await open(me, { play: { campfireRoom: true, kanpai: true } });
  await goInApp(page, "/campfire");
  await page.getByLabel("部屋の名前").fill("e2e-乾杯");
  await page.getByText("部屋に入る", { exact: true }).click();
  await until(
    async () => {
      await publish(friend, { kind: 20771, tags: live8Room("e2e-乾杯") });
      return (await live8Seats(page)) === 2;
    },
    "フォローの人が部屋に出ない",
    20_000,
  );
  await page.evaluate(() => (window.__noroshiFx = []));
  await page.getByText("乾杯！", { exact: true }).click();
  await until(() => heard.events.some((e) => e.pubkey === me.pk && e.kind === 20772 && e.tags.some((t) => t[0] === "noroshi-room" && t[1] === "e2e-乾杯")), "乾杯を押しても、一時イベント（kind 20772）を出さない", 15_000);
  if (await visible(page, "🍻 e2e-kanpai-friend さんと乾杯！")) throw new Error("相手が押す前に乾杯になっている");
  await publish(friend, { kind: 20772, tags: live8Room("e2e-乾杯") });
  await until(() => visible(page, "🍻 e2e-kanpai-friend さんと乾杯！"), "同じ 10 秒に押しても、乾杯にならない", 10_000);
  await until(async () => (await page.evaluate(() => window.__noroshiFx.join())).includes("confetti"), "乾杯で紙吹雪が出ない", 5_000);
  heard.close();
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("絵しりとり：落書きの返信のつながりを、いちばん長い 1 本の絵の列として読む（投稿の「⋯」→「そのほか…」と、落書きの返信の札から）", async () => {
  const me = user("e2e-shiri-me");
  const a = user("e2e-shiri-a");
  const b = user("e2e-shiri-b");
  const c = user("e2e-shiri-c");
  await Promise.all([profile(me), profile(a), profile(b), profile(c)]);
  const img = (n) => `${BASE}/e2e/icon-${n}.png`;
  const pic = (n) => ["imeta", `url ${img(n)}`, "m image/png", "dim 192x192"];
  const doodle = ["noroshi-doodle", "a".repeat(64), "", "b".repeat(64)];
  const root = await publish(a, { kind: 1, created_at: now() - 400, content: `絵しりとり：りんご\n${img(192)}`, tags: [pic(192)] });
  const r1 = await publish(b, { kind: 1, created_at: now() - 300, content: `ごりら\n${img(512)}`, tags: live8Reply(root, root, [pic(512), doodle]) });
  const r2 = await publish(a, { kind: 1, created_at: now() - 200, content: `らっぱ\n${img(192)}`, tags: live8Reply(root, r1, [pic(192), doodle]) });
  await publish(c, { kind: 1, created_at: now() - 250, content: `りす（分かれた続き）\n${img(512)}`, tags: live8Reply(root, root, [pic(512), doodle]) });
  const page = await open(me, { play: { drawShiritori: true } });
  await goInApp(page, `/thread/${r2.id}`);
  await until(() => visible(page, "らっぱ"), "スレッドが開かない", 15_000);
  // 落書きの返信には札が出る
  await until(() => page.getByLabel("絵しりとりで読む").filter({ visible: true }).count().then((n) => n > 0), "落書きの返信に「絵しりとりで読む」の札が出ない");
  // メニューの項目（投稿の下の札と同じ文なので、あとから出たメニューのほうを押す）
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: /^絵しりとりで読む/ }).filter({ visible: true }).first().click();
  await until(() => page.url().includes(`/shiritori/${r2.id}`), "メニューから絵しりとりの画面が開かない");
  const steps = page.getByTestId("shiritori-step").filter({ visible: true });
  await until(async () => (await steps.count()) === 3, "根から 3 枚の本筋が並ばない", 15_000);
  const texts = await steps.allInnerTexts();
  if (!/りんご/.test(texts[0]) || !/ごりら/.test(texts[1]) || !/らっぱ/.test(texts[2])) throw new Error(`並びが違う：${JSON.stringify(texts)}`);
  if ((await page.getByTestId("shiritori-image").filter({ visible: true }).count()) !== 3) throw new Error("絵が 3 枚出ない");
  if (texts.join().includes("http")) throw new Error("絵の URL を文として出している");
  await until(() => page.getByText(/1 枚目から分かれた/).count().then((n) => n > 0), "分かれた続きが「ほかの続き」に出ない");
  await shotIf(page, "live8-shiritori");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("リレー小説：返信のつながりのいちばん長い 1 本を、本のように続けて読む。分かれた続きは「ほかの続き」に出て、押すとそこから読む", async () => {
  const me = user("e2e-novel-me");
  const a = user("e2e-novel-a");
  const b = user("e2e-novel-b");
  const c = user("e2e-novel-c");
  await Promise.all([profile(me), profile(a), profile(b), profile(c)]);
  const root = await publish(a, { kind: 1, created_at: now() - 500, content: "むかしむかし、丘の上に" });
  const p1 = await publish(b, { kind: 1, created_at: now() - 400, content: "のろし台がひとつありました", tags: live8Reply(root, root) });
  const p2 = await publish(a, { kind: 1, created_at: now() - 300, content: "ある夜、けむりが上がりました", tags: live8Reply(root, p1) });
  const p3 = await publish(b, { kind: 1, created_at: now() - 200, content: "となりの丘にも届きました。おしまい", tags: live8Reply(root, p2) });
  await publish(c, { kind: 1, created_at: now() - 250, content: "べつの話：村は眠っていました", tags: live8Reply(root, p1) });
  const page = await open(me, { play: { relayNovel: true } });
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "むかしむかし、丘の上に"), "スレッドが開かない", 15_000);
  await noteMenuItem(page, "本のように読む", true);
  await until(() => page.url().includes(`/novel/${root.id}`), "メニューからリレー小説の画面が開かない");
  const passages = page.getByTestId("novel-passage").filter({ visible: true });
  await until(async () => (await passages.count()) === 4, "本筋の 4 段が並ばない", 15_000);
  const texts = await passages.allInnerTexts();
  const want = ["むかしむかし", "のろし台がひとつ", "けむりが上がり", "おしまい"];
  want.forEach((w, i) => {
    if (!texts[i]?.includes(w)) throw new Error(`${i} 段目が違う：${JSON.stringify(texts)}`);
  });
  const branches = page.getByTestId("novel-branches");
  await until(async () => (await branches.innerText().catch(() => "")).includes("べつの話"), "分かれた続きが「ほかの続き」に出ない");
  await shotIf(page, "live8-novel");
  await page.getByTestId("novel-branches").getByText("べつの話：村は眠っていました").click();
  await until(async () => {
    const t = await page.getByTestId("novel-passage").filter({ visible: true }).allInnerTexts();
    return t.length === 3 && t[2].includes("べつの話") && t[1].includes("のろし台がひとつ");
  }, "分かれた続きを押しても、そこから読み直さない");
  void p3;
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("じゃんけん：投稿画面で手を選ぶと、手は出さずにハッシュを付けて上げる。相手が返信で手を出し、出した本人が投稿を開くと手と乱数を明かし、ハッシュが合えば勝ち負けを出す", async () => {
  const me = user("e2e-janken-me");
  const friend = user("e2e-janken-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const page = await open(me, { play: { janken: true } });
  await post1Compose(page, "じゃんけん勝負");
  await post1Chip(page, "じゃんけんを出す");
  await page.getByRole("radio", { name: "出す手：✊ グー" }).click();
  await post1Send(page);
  const ev = await post1Sent(me, "じゃんけん勝負", "じゃんけんの投稿がリレーに届かない");
  const tag = ev.tags.find((t) => t[0] === "noroshi-janken");
  if (!tag || tag[1] !== "v1" || !/^[0-9a-f]{64}$/.test(tag[2] ?? "")) throw new Error(`コミットのタグが違う：${JSON.stringify(ev.tags)}`);
  if (/rock|グー|✊/.test(JSON.stringify(ev))) throw new Error("手そのものを出している");
  // 相手が返信で手を出す
  await publish(friend, { kind: 1, content: "✌️ チョキ！", tags: live8Reply(ev, ev, [["noroshi-janken-move", "scissors"]]) });
  await goInApp(page, `/thread/${ev.id}`);
  let reveal;
  await until(
    async () => !!(reveal = (await query({ kinds: [1], authors: [me.pk], "#e": [ev.id] })).find((e) => e.tags.some((t) => t[0] === "noroshi-janken-reveal"))),
    "出した本人が開いても、手を明かさない",
    20_000,
  );
  const [, hand, salt] = reveal.tags.find((t) => t[0] === "noroshi-janken-reveal");
  if (hand !== "rock") throw new Error(`明かした手が違う：${hand}`);
  if (bytesToHex(sha256(new TextEncoder().encode(`noroshi-janken:v1:${hand}:${salt}`))) !== tag[2]) throw new Error("明かした手と乱数が、はじめのハッシュに合わない");
  await until(() => visible(page, "出した手：✊ グー"), "勝ち負けが出ない", 15_000);
  const result = await page.getByTestId("janken-result").first().innerText();
  if (!/e2e-janken-friend/.test(result) || !/負け/.test(result)) throw new Error(`勝ち負けが違う：${result}`);
  await shotIf(page, "live8-janken");
  // 2 回は明かさない
  await sleep(1500);
  const reveals = (await query({ kinds: [1], authors: [me.pk], "#e": [ev.id] })).filter((e) => e.tags.some((t) => t[0] === "noroshi-janken-reveal"));
  if (reveals.length !== 1) throw new Error(`明かした返信が ${reveals.length} つある`);
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("深夜タイムライン：ホームの「深夜」は 0〜4 時（端末の時刻）だけ開き、その日の 0 時からのフォローの投稿を出す。札「朝までで消す」で朝 5 時の期限を付ける", async () => {
  const me = user("e2e-midnight-me");
  const friend = user("e2e-midnight-friend");
  // いちばん近い過去の 1:30（端末の時刻）
  const fake = new Date();
  fake.setHours(1, 30, 0, 0);
  if (fake.getTime() > Date.now()) fake.setDate(fake.getDate() - 1);
  const fakeSec = Math.floor(fake.getTime() / 1000);
  // プロフィール・フォロー一覧は、時計を戻したページから見て未来にならないよう、その前の時刻で出す（未来の一覧は信じない）
  for (const u of [me, friend]) await publish(u, { kind: 0, created_at: fakeSec - 7200, content: JSON.stringify({ name: u.name }) });
  await publish(me, { kind: 3, created_at: fakeSec - 3600, tags: [["p", friend.pk]] });
  const start = new Date(fake);
  start.setHours(0, 0, 0, 0);
  const morning = new Date(fake);
  morning.setHours(5, 0, 0, 0);
  await publish(friend, { kind: 1, created_at: fakeSec - 600, content: "深夜の投稿 e2e" });
  await publish(friend, { kind: 1, created_at: Math.floor(start.getTime() / 1000) - 3600, content: "前の夜の投稿 e2e" });
  // 深夜でないとき（いまの時刻が 5 時より後なら）：開かずに、開くまでの時間を出す
  if (new Date().getHours() >= 5) {
    const day = await open(me, { play: { midnightTL: true } });
    await day.getByRole("tab", { name: "深夜" }).click();
    await until(() => visible(day, "深夜タイムラインは 0 時から 5 時まで開きます"), "深夜でないのに、深夜のフィードが開いている");
    await day.context().close();
  }
  const page = await open(me, { clock: fake, play: { midnightTL: true } });
  await page.getByRole("tab", { name: "深夜" }).click();
  await until(() => visible(page, "深夜の投稿 e2e"), "深夜に、その夜のフォローの投稿が出ない", 30_000);
  if (await visible(page, "前の夜の投稿 e2e")) throw new Error("その日の 0 時より前の投稿を出している");
  await shotIf(page, "live8-midnight");
  // 朝 5 時に消える札
  await post1Compose(page, "夜ふかし e2e");
  await post1Chip(page, "朝までで消す");
  await post1Send(page);
  const ev = await post1Sent(me, "夜ふかし e2e", "深夜の投稿がリレーに届かない");
  const exp = ev.tags.find((t) => t[0] === "expiration")?.[1];
  if (Number(exp) !== Math.floor(morning.getTime() / 1000)) throw new Error(`期限が朝 5 時でない：${exp}（${Math.floor(morning.getTime() / 1000)}）`);
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("一斉投稿モード：日付から決まる時刻の前後 5 分だけ札「一斉に上げる」が出て t タグを付け、一斉投稿の画面にその時間の投稿だけが集まる", async () => {
  const me = user("e2e-bigbang-me");
  const friend = user("e2e-bigbang-friend");
  await Promise.all([profile(me), profile(friend)]);
  // アプリとは別に、決め方（docs/custom-events.md）をなぞる
  const jstDay = (sec) => new Date((sec + 9 * 3600) * 1000).toISOString().slice(0, 10);
  const bangOf = (day) => {
    const h = sha256(new TextEncoder().encode(`noroshi-bigbang:${day}`));
    const n = ((h[0] << 24) >>> 0) + (h[1] << 16) + (h[2] << 8) + h[3];
    return Date.parse(`${day}T00:00:00Z`) / 1000 - 9 * 3600 + (9 * 60 + (n % 780)) * 60;
  };
  let bang = bangOf(jstDay(now()));
  if (bang > now() - 120) bang = bangOf(jstDay(now() - 86400));
  await publish(friend, { kind: 1, created_at: bang - 30, content: "一斉の投稿 e2e", tags: [["t", "noroshi-bigbang"]] });
  await publish(friend, { kind: 1, created_at: bang - 1000, content: "時間外の一斉 e2e", tags: [["t", "noroshi-bigbang"]] });
  const page = await open(me, { clock: true, play: { bigBang: true } });
  // 時間外：札は出ない
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("まだ e2e");
  await openComposeMore(page);
  if ((await page.getByRole("button", { name: "一斉に上げる", exact: true }).count()) > 0) throw new Error("一斉投稿の時間でないのに、札が出ている");
  await page.goBack();
  await page.clock.setSystemTime(new Date((bang + 60) * 1000));
  await post1Compose(page, "いっせいに e2e");
  await openComposeMore(page);
  await until(() => page.getByRole("button", { name: "一斉に上げる", exact: true }).count().then((n) => n > 0), "一斉投稿の時間なのに、札が出ない");
  await post1Chip(page, "一斉に上げる");
  await post1Send(page);
  const ev = await post1Sent(me, "いっせいに e2e", "一斉投稿がリレーに届かない");
  if (!ev.tags.some((t) => t[0] === "t" && t[1] === "noroshi-bigbang")) throw new Error(`t タグが付いていない：${JSON.stringify(ev.tags)}`);
  await goInApp(page, "/bigbang");
  await until(() => visible(page, "いまが一斉投稿の時間です！"), "一斉投稿の時間なのに、画面がそう出ない", 15_000);
  await until(() => visible(page, "一斉の投稿 e2e"), "その時間の一斉投稿が集まらない", 20_000);
  await until(() => visible(page, "いっせいに e2e"), "自分の一斉投稿が集まらない", 20_000);
  if (await visible(page, "時間外の一斉 e2e")) throw new Error("時間外の投稿まで集めている");
  await shotIf(page, "live8-bigbang");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("会場チェックイン：参加者は会場の QR のリンクを開き、押したときだけ主催者に DM で知らせる。主催者は届いた一覧から確かめてバッジ（kind 8）を贈る", async () => {
  const host = user("e2e-checkin-host");
  const guest = user("e2e-checkin-guest");
  await Promise.all([profile(host), profile(guest)]);
  await dmRelays(host, [RELAY]);
  await dmRelays(guest, [RELAY]);
  await publish(host, { kind: 30009, tags: [["d", "e2e-venue"], ["name", "e2e 会場"]] });
  const coord = `30009:${host.pk}:e2e-venue`;
  const naddr = nip19.naddrEncode({ kind: 30009, pubkey: host.pk, identifier: "e2e-venue" });

  // 参加者：開いただけでは何も送らない
  const g = await open(guest, { play: { checkin: true } });
  await goInApp(g, `/checkin/${naddr}`);
  await until(() => visible(g, "e2e 会場"), "チェックインの画面にバッジの名前が出ない", 15_000);
  await sleep(1000);
  if ((await rumorsFor(host, (r) => r.tags.some((t) => t[0] === "noroshi-checkin"))).length > 0) throw new Error("開いただけで、主催者に送っている");
  await g.getByText("チェックインする", { exact: true }).click();
  await until(() => visible(g, "チェックインを主催者に知らせました"), "押しても、知らせたと出ない", 20_000);
  let rumor;
  await until(async () => !!(rumor = (await rumorsFor(host, (r) => r.tags.some((t) => t[0] === "noroshi-checkin" && t[1] === coord)))[0]), "主催者に DM（NIP-17）が届かない", 20_000);
  if (!rumor.content.includes(`nostr:${naddr}`)) throw new Error(`DM の本文にバッジの naddr がない：${rumor.content}`);
  if (g.errors.length > 0) throw new Error(`エラー：${g.errors[0]}`);
  await g.context().close();

  // 主催者：届いた一覧から贈る（自動では贈らない）
  const page = await open(host, { play: { checkin: true } });
  await goInApp(page, "/checkin");
  await page.getByLabel("「e2e 会場」で会場の QR を出す").click();
  await page.getByTestId("checkin-qr").waitFor({ timeout: 10_000 });
  await until(async () => (await page.getByTestId("checkin-row").filter({ visible: true }).count()) === 1, "チェックインした人が一覧に出ない", 30_000);
  if ((await query({ kinds: [8], authors: [host.pk] })).length > 0) throw new Error("押す前にバッジを贈っている");
  await shotIf(page, "live8-checkin");
  await page.getByLabel("e2e-checkin-guest にバッジを贈る").click();
  await until(
    async () => (await query({ kinds: [8], authors: [host.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord) && e.tags.some((t) => t[0] === "p" && t[1] === guest.pk)),
    "「贈る」を押しても、バッジ（kind 8）が出ない",
    20_000,
  );
  await until(() => visible(page, "贈りました"), "贈ったあと、一覧が「贈りました」にならない", 15_000);
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("共同投稿：いっしょに書いた人を選ぶと p と noroshi-collab が付き、相手が承認する（リポスト＋accept）まで名前は並ばず、承認すると「A と B」になる", async () => {
  const me = user("e2e-collab-author");
  const friend = user("e2e-collab-friend");
  const stranger = user("e2e-collab-stranger");
  await Promise.all([profile(me), profile(friend), profile(stranger)]);
  await contacts(me, [friend, stranger]);
  const page = await open(me);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("ふたりで書いた投稿");
  await composeTool(page, "いっしょに書いた人");
  await until(() => visible(page, "いっしょに書いた人を選ぶ"), "いっしょに書いた人を選ぶ画面が出ない");
  await page.getByRole("checkbox", { name: friend.name }).click();
  await page.getByText("1 人と共同投稿にする").click();
  await page.getByTestId("collab-panel").filter({ visible: true }).first().waitFor({ timeout: 5000 });
  await until(() => visible(page, `${friend.name} と共同投稿`), "決めた札に、いっしょに書いた人の名前が出ない");
  await shotIf(page, "collab-compose");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "ふたりで書いた投稿"), "投稿がリレーに届かない", 20_000);
  const post = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === "ふたりで書いた投稿");
  const has = (name, value) => post.tags.some((t) => t[0] === name && t[1] === value);
  if (!has("p", friend.pk) || !has("noroshi-collab", friend.pk) || post.tags.filter((t) => t[0] === "noroshi-collab").length !== 1)
    throw new Error(`共同投稿のタグがおかしい：${JSON.stringify(post.tags)}`);

  // 承認するまでは名前を並べず、自分の画面にだけ「承認待ち」
  await goInApp(page, "/");
  await until(() => visible(page, `${friend.name} の承認待ち`), "自分の共同投稿に「承認待ち」が出ない", 15_000);
  if ((await page.getByTestId("collab-names").filter({ visible: true }).count()) > 0) throw new Error("承認する前に名前を並べた");
  // 署名の壊れた「承認」と、書かれていない人の「承認」では並べない
  const acceptTags = [["e", post.id, RELAY], ["p", me.pk], ["noroshi-collab", "accept"]];
  await sendRaw(forge(friend, { kind: 6, created_at: now(), content: JSON.stringify(post), tags: acceptTags }));
  await publish(stranger, { kind: 6, created_at: now(), content: JSON.stringify(post), tags: acceptTags });
  await sleep(4000);
  if ((await page.getByTestId("collab-names").filter({ visible: true }).count()) > 0) throw new Error("偽の承認・書かれていない人の承認で名前を並べた");
  // 本物の承認（いっしょに書いた人のリポスト＋accept）
  await publish(friend, { kind: 6, created_at: now() + 1, content: JSON.stringify(post), tags: acceptTags });
  await until(async () => (await page.getByTestId("collab-names").filter({ visible: true }).count()) > 0, "承認が届いても「A と B」にならない", 20_000);
  const names = await page.getByTestId("collab-names").filter({ visible: true }).first().getAttribute("aria-label");
  if (!names?.includes(me.name) || !names.includes(friend.name)) throw new Error(`名前の行に 2 人が並ばない：${names}`);
  if (names.includes(stranger.name)) throw new Error("書かれていない人の名前まで並べた");
  await until(async () => !(await visible(page, `${friend.name} の承認待ち`)), "承認したのに「承認待ち」が残る");
  // 承認のリポストは「〜がリポスト」の見出しでなく、共同投稿として 1 行だけ（同じ投稿を 2 回並べない）
  if ((await page.getByText("ふたりで書いた投稿").filter({ visible: true }).count()) !== 1) throw new Error("共同投稿が 2 回並んだ");
  await shotIf(page, "collab-home");
  // スレッドの主役にも、いっしょに書いた人
  await goInApp(page, `/thread/${post.id}`);
  await page.getByTestId("collab-focus").filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await shotIf(page, "collab-thread");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("共同投稿：お願いは通知に出て、「承認する」でリポスト（kind 6・accept）を出し、「断る」は端末の中だけで通知から消える", async () => {
  const me = user("e2e-collab-invitee");
  const author = user("e2e-collab-inviter");
  await Promise.all([profile(me), profile(author)]);
  await contacts(me, [author]);
  const collabT = [["p", me.pk], ["noroshi-collab", me.pk]];
  const first = await publish(author, { kind: 1, created_at: now() - 120, content: "いっしょに書いた投稿その一", tags: collabT });
  await publish(author, { kind: 1, created_at: now() - 60, content: "いっしょに書いた投稿その二", tags: collabT });
  const page = await open(me);
  await goInApp(page, "/alerts");
  await until(async () => (await visible(page, "いっしょに書いた投稿その一")) && (await visible(page, "いっしょに書いた投稿その二")), "共同投稿のお願いが通知に出ない", 15_000);
  if (!(await visible(page, /あなたを共同投稿に誘っています/))) throw new Error("通知が「共同投稿のお願い」の形になっていない");
  await shotIf(page, "collab-alerts");
  const row = (text) => page.getByRole("button", { name: new RegExp(text) }).filter({ visible: true }).first();
  await row("いっしょに書いた投稿その一").getByRole("button", { name: "承認する" }).click();
  await until(
    async () => (await query({ kinds: [6], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === first.id) && e.tags.some((t) => t[0] === "noroshi-collab" && t[1] === "accept")),
    "「承認する」を押しても、承認のリポストが出ない",
    20_000,
  );
  const accepted = (await query({ kinds: [6], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "e" && t[1] === first.id));
  if (!accepted.tags.some((t) => t[0] === "p" && t[1] === author.pk)) throw new Error("承認のリポストに投稿の作者の p タグがない");
  await until(() => visible(page, "承認しました。あなたのリポストとして出ています"), "承認したあとの表示にならない");
  // 断る：確かめ（ダイアログ）のあと、通知から消える。リレーには何も出さない
  const before = (await query({ authors: [me.pk] })).length;
  await row("いっしょに書いた投稿その二").getByRole("button", { name: "断る" }).click();
  await until(async () => !(await visible(page, "いっしょに書いた投稿その二")), "断っても通知から消えない");
  if (!page.dialogs.some((d) => d.includes("共同投稿を断りますか"))) throw new Error("断る前に確かめない");
  await sleep(1500);
  if ((await query({ authors: [me.pk] })).length !== before) throw new Error("断ったのに、リレーに何か出した");
  // 開き直しても断ったまま
  await page.reload();
  await until(() => visible(page, "いっしょに書いた投稿その一"), "開き直すと承認した通知が出ない", 15_000);
  if (await visible(page, "いっしょに書いた投稿その二")) throw new Error("開き直すと、断った共同投稿の通知が戻った");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

// ─── 音声ルーム（Nostr Nests と同じ形の kind 30312。声はまね） ───
const NESTS_AUTH = "https://moq-auth.nostrnests.com/auth";
const nestsRoom = (host, d, title, extra = []) => ({
  kind: 30312,
  content: "",
  tags: [
    ["d", d],
    ["title", title],
    ["status", "live"],
    ["starts", String(now())],
    ["color", "gradient-1"],
    ["streaming", "https://moq.nostrnests.com:4443"],
    ["auth", "https://moq-auth.nostrnests.com"],
    ["relays", "wss://nos.lol"],
    ...extra,
  ],
});
/** 声を運ぶ部品のまね（window.__noroshiAudioTransport）。つないで 0.3 秒で、speaking の人が話しはじめる */
async function mockAudioTransport(page, speaking) {
  await page.context().addInitScript((pk) => {
    window.__audioLog = [];
    window.__noroshiAudioTransport = {
      name: "e2e",
      async connect(o) {
        window.__audioLog.push(["connect", o.server, o.namespace, o.token, o.publish, o.identity]);
        let cbs = [];
        setTimeout(() => cbs.forEach((cb) => cb([pk])), 300);
        return {
          async setMicOn(on) {
            window.__audioLog.push(["mic", on]);
          },
          onSpeaking(cb) {
            cbs.push(cb);
            return () => (cbs = cbs.filter((x) => x !== cb));
          },
          close() {
            window.__audioLog.push(["close"]);
          },
        };
      },
    };
  }, speaking);
}
/** WebCodecs のないブラウザのまね（声を運ぶ部品が使えない形。読み込み直したあとのページに効く） */
async function noWebCodecs(page) {
  await page.context().addInitScript(() => {
    delete window.AudioEncoder;
    delete window.AudioDecoder;
  });
}
/** moq-auth のまね。受け取った要求を reqs に残す */
async function mockNestsAuth(page, reqs) {
  await page.context().route(NESTS_AUTH, async (route) => {
    const req = route.request();
    const auth = req.headers()["authorization"] ?? "";
    const event = auth.startsWith("Nostr ") ? JSON.parse(Buffer.from(auth.slice(6), "base64").toString("utf8")) : null;
    reqs.push({ method: req.method(), event, body: JSON.parse(req.postData() ?? "null") });
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ token: "e2e.token.abc" }) });
  });
}

test("音声ルーム：Nests の形の部屋が一覧に並び、開いただけでは入らず、入ると札（NIP-98）をもらって聞き、手を挙げ・話す人になってマイク・チャット・出るができる", async () => {
  const host = user("e2e-audio-host");
  const me = user("e2e-audio-me");
  await Promise.all([profile(host), profile(me)]);
  const d = "0f0e0d0c-0b0a-4908-8706-050403020100";
  const coord = `30312:${host.pk}:${d}`;
  const room = await publish(host, nestsRoom(host, d, "朝のビットコイン談話室"));
  // LiveKit の部屋（Nests も捨てている）・終わった部屋は並べない
  await publish(host, { kind: 30312, tags: [["d", "lk"], ["title", "古い LiveKit の部屋"], ["status", "live"], ["streaming", "wss+livekit://nostrnests.com"]] });
  const endedRoom = nestsRoom(host, "ended-room", "終わった部屋");
  await publish(host, { ...endedRoom, tags: endedRoom.tags.map((t) => (t[0] === "status" ? ["status", "ended"] : t)) });
  // ホストはいる（10312）
  await publish(host, { kind: 10312, tags: [["a", coord], ["hand", "0"], ["publishing", "1"], ["muted", "0"], ["onstage", "1"]] });

  const page = await open(me, { width: 375, height: 760 });
  const reqs = [];
  await mockNestsAuth(page, reqs);
  await mockAudioTransport(page, host.pk);
  // まねは読み込み直したあとのページに入る
  await page.goto(`${BASE}/audio-rooms`);
  await until(() => visible(page, "朝のビットコイン談話室"), "音声ルームの一覧に部屋が出ない", 15_000);
  await sleep(800);
  if (await visible(page, "古い LiveKit の部屋")) throw new Error("LiveKit の部屋を並べた");
  if (await visible(page, "終わった部屋")) throw new Error("終わった部屋を並べた");
  await shotIf(page, "audio-rooms-list");
  await page.getByLabel(/^音声ルーム：朝のビットコイン談話室/).filter({ visible: true }).first().click();
  const naddr = nip19.naddrEncode({ kind: 30312, pubkey: host.pk, identifier: d });
  await until(() => page.url().includes(`/audio-room/${naddr}`), "部屋の画面が開かない");
  await until(() => visible(page, "入って聞く"), "「入って聞く」が出ない", 15_000);
  // 開いただけでは入らない：札をもらわない・声のサーバーにつながない・いるを出さない
  await sleep(1500);
  if (reqs.length > 0) throw new Error("開いただけで、声のサーバーに札をもらいにいった");
  if ((await page.evaluate(() => window.__audioLog.length)) > 0) throw new Error("開いただけで、声のサーバーにつないだ");
  if ((await query({ kinds: [10312], authors: [me.pk] })).length > 0) throw new Error("開いただけで、いる（10312）を出した");
  await shotIf(page, "audio-room-before");

  await page.getByText("入って聞く", { exact: true }).click();
  await until(() => reqs.length === 1, "入っても、札（moq-auth）をもらいにいかない", 15_000);
  const req = reqs[0];
  if (req.method !== "POST" || req.event?.kind !== 27235) throw new Error(`札の求めが NIP-98 でない：${JSON.stringify(req)}`);
  if (req.event.pubkey !== me.pk || !req.event.tags.some((t) => t[0] === "u" && t[1] === NESTS_AUTH) || !req.event.tags.some((t) => t[0] === "method" && t[1] === "POST"))
    throw new Error(`NIP-98 の u・method が違う：${JSON.stringify(req.event.tags)}`);
  if (req.body?.namespace !== `nests/${coord}` || req.body?.publish !== false) throw new Error(`札の本文が違う：${JSON.stringify(req.body)}`);
  await until(async () => (await page.evaluate(() => window.__audioLog))[0]?.[0] === "connect", "声のサーバーにつながない");
  const conn = (await page.evaluate(() => window.__audioLog))[0];
  if (conn[1] !== "https://moq.nostrnests.com:4443" || conn[2] !== `nests/${coord}` || conn[3] !== "e2e.token.abc" || conn[4] !== false) throw new Error(`つなぎ方が違う：${JSON.stringify(conn)}`);
  // 話している人の輪が光る
  await until(async () => (await page.getByTestId("audio-speaking").filter({ visible: true }).count()) > 0, "話している人が光らない");
  // いる（10312）を出す
  await until(async () => (await query({ kinds: [10312], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord)), "入っても、いる（10312）を出さない", 15_000);
  await shotIf(page, "audio-room-joined");

  // 手を挙げる
  await page.getByText("手を挙げる", { exact: true }).click();
  await until(
    async () => (await query({ kinds: [10312], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "hand" && t[1] === "1")),
    "手を挙げても、いるの hand が 1 にならない",
    15_000,
  );

  // ホストが話す人にする → マイクのボタンが出て、押すと話す人の札（publish）でつなぎ直す
  await publish(host, { ...nestsRoom(host, d, "朝のビットコイン談話室", [["p", me.pk, "", "speaker"]]), created_at: (room.created_at ?? now()) + 1 });
  await until(() => visible(page, "マイクを入れる"), "話す人にされても、マイクのボタンが出ない", 15_000);
  await page.getByText("マイクを入れる", { exact: true }).click();
  await until(() => reqs.length === 2, "マイクを入れても、話す人の札をもらいにいかない", 15_000);
  if (reqs[1].body?.publish !== true) throw new Error(`話す人の札に publish がない：${JSON.stringify(reqs[1].body)}`);
  await until(async () => (await page.evaluate(() => window.__audioLog)).some((l) => l[0] === "mic" && l[1] === true), "マイクを入れていない");
  await until(() => visible(page, "マイクを切る"), "マイクのボタンが「切る」にならない");

  // 部屋のチャット（kind 1311）
  await page.getByLabel("部屋のチャットに書く").fill("おはようございます");
  await page.getByLabel("チャットに送る").click();
  await until(async () => (await query({ kinds: [1311], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord)), "チャット（1311）が部屋を指して上がらない", 15_000);
  await until(() => visible(page, "おはようございます"), "書いたチャットが出ない");

  // 出る
  await page.getByText("出る", { exact: true }).click();
  await until(async () => (await page.evaluate(() => window.__audioLog)).some((l) => l[0] === "close"), "出ても、声のサーバーから切らない");
  await until(() => visible(page, "入って聞く"), "出たあと「入って聞く」に戻らない");
  return page;
});

test("音声ルーム：部屋を作るとホストになり、手を挙げた人を話す人にでき、部屋を終えられる。声を扱えないブラウザ（WebCodecs なし）では、わけと「Nests で開く」を出して入らない", async () => {
  const me = user("e2e-audio-maker");
  const guest = user("e2e-audio-guest");
  await Promise.all([profile(me), profile(guest)]);
  const page = await open(me, { width: 375, height: 760 });
  await noWebCodecs(page);
  await page.goto(`${BASE}/audio-rooms`);
  await page.getByRole("button", { name: "部屋を作る" }).first().click();
  await until(() => page.url().includes("/audio-room-new"), "部屋を作る画面が開かない");
  await page.getByLabel("部屋の名前").fill("夜のノード雑談");
  await page.getByLabel("部屋の説明").fill("のんびり");
  await shotIf(page, "audio-room-new");
  await page.getByText("部屋を作る", { exact: true }).last().click();
  let room;
  await until(async () => !!(room = (await query({ kinds: [30312], authors: [me.pk] }))[0]), "部屋（30312）が上がらない", 15_000);
  const tag = (k) => room.tags.find((t) => t[0] === k)?.[1];
  if (tag("title") !== "夜のノード雑談" || tag("summary") !== "のんびり" || tag("status") !== "live" || tag("streaming") !== "https://moq.nostrnests.com:4443" || tag("auth") !== "https://moq-auth.nostrnests.com")
    throw new Error(`部屋のタグが違う：${JSON.stringify(room.tags)}`);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(tag("d"))) throw new Error(`部屋の d が UUID の形でない：${tag("d")}`);
  if (!room.tags.some((t) => t[0] === "p" && t[1] === me.pk && t[3] === "host")) throw new Error("作った人がホストの p タグにない");
  await until(() => page.url().includes("/audio-room/"), "作ったあと、部屋の画面が開かない");
  // 声を扱えないブラウザ：わけと Nests で開く、入れない
  await until(async () => (await page.getByTestId("audio-no-voice").filter({ visible: true }).count()) > 0, "声を運ぶ部品がないときのわけが出ない", 15_000);
  await until(() => visible(page, "Nests で開く"), "「Nests で開く」が出ない");

  // 手を挙げた人がいる
  const coord = `30312:${me.pk}:${tag("d")}`;
  await publish(guest, { kind: 10312, tags: [["a", coord], ["hand", "1"], ["publishing", "0"], ["muted", "1"], ["onstage", "0"]] });
  const tile = page.getByLabel(/^e2e-audio-guest（聞いている人・手を挙げています）/).filter({ visible: true });
  await until(async () => (await tile.count()) > 0, "手を挙げた人が出ない", 15_000);
  await shotIf(page, "audio-room-host");
  await tile.first().click();
  await page.getByText("話す人にする", { exact: true }).click();
  await until(
    async () => (await query({ kinds: [30312], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === guest.pk && t[3] === "speaker")),
    "話す人にしても、部屋の p タグに speaker が足されない",
    15_000,
  );
  // 部屋を終える（確かめのダイアログは e2e が受ける）
  await page.getByLabel("部屋を終える").click();
  await until(
    async () => (await query({ kinds: [30312], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "status" && t[1] === "ended")),
    "部屋を終えても、status が ended にならない",
    15_000,
  );
  return page;
});

test("音声ルーム：英語の画面・いつもの着せ替え（もちもち）でも、一覧と部屋の画面が崩れずに英語で出る", async () => {
  const host = user("e2e-audio-en-host");
  const me = user("e2e-audio-en");
  await Promise.all([profile(host), profile(me)]);
  const d = "1f0e0d0c-0b0a-4908-8706-050403020100";
  await publish(host, nestsRoom(host, d, "Morning sats talk"));
  const page = await open(me, { locale: "en-US", width: 375, height: 760, prefs: { skin: "classic" } });
  await noWebCodecs(page);
  await page.goto(`${BASE}/audio-rooms`);
  await until(() => visible(page, "Audio rooms"), "英語の画面で、音声ルームの見出しが英語でない", 15_000);
  await until(async () => (await page.getByRole("button", { name: "Create a room" }).count()) > 0, "英語の画面で「部屋を作る」が英語でない");
  await until(() => visible(page, "Morning sats talk"), "もちもちの着せ替えで、部屋が一覧に出ない", 15_000);
  await shotIf(page, "audio-rooms-classic-en");
  await page.getByLabel(/^Audio room: Morning sats talk/).filter({ visible: true }).first().click();
  await until(() => visible(page, "Open in Nests"), "英語の画面で、声が使えないわけが英語でない", 15_000);
  await shotIf(page, "audio-room-classic-en");
  return page;
});

test("音声ルーム：Web 版は MoQ の部品（Nests と同じ）で声のサーバーにつなぐ。部品は入るときにはじめて読み込み、CSP に止められず、入っただけではマイクを使わない。つながらないときはわけを出して入らない", async () => {
  const host = user("e2e-audio-moq-host");
  const me = user("e2e-audio-moq");
  await Promise.all([profile(host), profile(me)]);
  const d = "2f0e0d0c-0b0a-4908-8706-050403020100";
  await publish(host, nestsRoom(host, d, "MoQ の部屋"));
  const page = await open(me, { width: 375, height: 760 });
  const reqs = [];
  await mockNestsAuth(page, reqs);
  // 声のサーバーはまねない（作業環境からは moq.nostrnests.com に届かない）。マイクを求めたかを数える
  await page.context().addInitScript(() => {
    window.__micAsked = 0;
    const md = navigator.mediaDevices;
    if (md?.getUserMedia) {
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = (c) => (window.__micAsked++, orig(c));
    }
  });
  const chunks = [];
  page.on("request", (r) => /\/moqLib-[0-9a-f]+\.js/.test(r.url()) && chunks.push(r.url()));
  const naddr = nip19.naddrEncode({ kind: 30312, pubkey: host.pk, identifier: d });
  await page.goto(`${BASE}/audio-room/${naddr}`);
  await until(() => visible(page, "入って聞く"), "Web 版（WebCodecs あり）で「入って聞く」が出ない", 15_000);
  if ((await page.getByTestId("audio-no-voice").filter({ visible: true }).count()) > 0) throw new Error("Web 版なのに「声を聞けません」を出した");
  await sleep(800);
  if (chunks.length > 0) throw new Error("部屋を開いただけで MoQ の部品を読み込んだ");
  await page.getByText("入って聞く", { exact: true }).click();
  await until(() => reqs.length === 1, "入っても、札（moq-auth）をもらいにいかない", 15_000);
  await until(() => chunks.length > 0, "入っても、MoQ の部品（moqLib）を読み込まない", 15_000);
  await until(() => visible(page, "声のサーバーにつながりませんでした"), "声のサーバーにつながらないとき、わけを出さない", 30_000);
  await until(() => visible(page, "入って聞く"), "つながらなかったのに、入ったことになった");
  if ((await page.evaluate(() => window.__micAsked)) > 0) throw new Error("入っただけでマイクを求めた");
  if ((await query({ kinds: [10312], authors: [me.pk] })).length > 0) throw new Error("つながらなかったのに、いる（10312）を出した");
  if (page.errors.length > 0) throw new Error(`画面のエラー・CSP：${page.errors[0]}`);
  return page;
});

test("おすすめ：いいねした人の投稿が知らない人の新しい投稿より上に来て、フォローのフォローの投稿は札つきで出る。ミュートした人・自分の投稿は出ず、あとから見つけたものは「新しいのろし」で上に足す", async () => {
  const me = user("e2e-fy-me");
  const friend = user("e2e-fy-friend");
  const fof = user("e2e-fy-fof");
  const liked = user("e2e-fy-liked");
  const stranger = user("e2e-fy-stranger");
  const muted = user("e2e-fy-muted");
  for (const u of [friend, fof, liked, stranger, muted]) await profile(u);
  await contacts(me, [friend]);
  // フォローしている人が、fof をフォローしている（自分も入っているが、自分は数えない）
  await contacts(friend, [fof, me]);
  // 前に liked の投稿にいいねした（フォローはしていない）
  const old = await note(liked, "おすすめ：前にいいねした投稿", 7200);
  await publish(me, { kind: 7, content: "+", created_at: now() - 7000, tags: [["e", old.id], ["p", liked.pk]] });
  await publish(me, { kind: 10000, created_at: now() - 100, tags: [["p", muted.pk]] });
  await note(liked, "おすすめ：いいねした人の新しい投稿", 600);
  await note(stranger, "おすすめ：知らない人のもっと新しい投稿", 60);
  await note(fof, "おすすめ：フォローのフォローの投稿", 300);
  await note(muted, "おすすめ：ミュートした人の投稿", 30);
  await note(me, "おすすめ：自分の投稿", 20);
  const page = await open(me);
  // 初めから「フォロー」のすぐあとにある
  const tabs = await page.getByRole("tab").allInnerTexts();
  const at = tabs.findIndex((x) => x.includes("おすすめ"));
  if (at !== 1) throw new Error(`「おすすめ」のタブが「フォロー」のすぐあとにない（${tabs.join(" / ")}）`);
  await page.getByRole("tab", { name: "おすすめ", exact: true }).click();
  await until(() => visible(page, "おすすめ：フォローのフォローの投稿"), "フォローのフォローの投稿が出ない", 20_000);
  await until(() => visible(page, "おすすめ：知らない人のもっと新しい投稿"), "世界のリレーの投稿が出ない", 15_000);
  await until(async () => (await page.getByLabel("おすすめの理由：フォローの 1 人がフォロー").count()) > 0, "フォローのフォローの札が出ない", 15_000);
  await until(async () => (await page.getByLabel("おすすめの理由：よくいいねする人").count()) > 0, "いいねした人の札が出ない", 15_000);
  // 一覧の行は使い回すので、DOM の順でなく画面の上からの位置で比べる
  const yOf = async (text) => (await page.getByText(text).filter({ visible: true }).first().boundingBox())?.y ?? Infinity;
  const likedY = await yOf("おすすめ：いいねした人の新しい投稿");
  const strangerY = await yOf("おすすめ：知らない人のもっと新しい投稿");
  if (!(likedY < strangerY)) throw new Error(`いいねした人の投稿が、知らない人のもっと新しい投稿より上にない（${likedY} / ${strangerY}）`);
  if (await visible(page, "おすすめ：ミュートした人の投稿")) throw new Error("ミュートした人の投稿が出ている");
  if (await visible(page, "おすすめ：自分の投稿")) throw new Error("自分の投稿が出ている");
  // 並びを決めたあとに届いたもの：勝手に入れず、「新しいのろし」で知らせ、押したら上に足す
  await sleep(1500);
  await note(liked, "おすすめ：あとから届いた投稿", 0);
  await until(() => visible(page, /新しいのろし/), "あとから見つけたものが「新しいのろし」に溜まらない", 15_000);
  if (await visible(page, "おすすめ：あとから届いた投稿")) throw new Error("あとから届いた投稿を、押す前に一覧へ入れている");
  await page.getByText(/新しいのろし/).first().click();
  await until(() => visible(page, "おすすめ：あとから届いた投稿"), "「新しいのろし」を押しても入らない");
  await sleep(800);
  if (!((await yOf("おすすめ：あとから届いた投稿")) < (await yOf("おすすめ：フォローのフォローの投稿")))) throw new Error("「新しいのろし」で入れたものが上に来ていない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "foryou.png") });
  return page;
});

test("おすすめ（英語・小さな iPhone の幅）：タブは For you、札も英語で、375 の幅で崩れない。前の版の並びの人にも「フォロー」のすぐあとに 1 回だけ足す", async () => {
  const me = user("e2e-fy-en");
  const friend = user("e2e-fy-en-friend");
  const fof = user("e2e-fy-en-fof");
  for (const u of [friend, fof]) await profile(u);
  await contacts(me, [friend]);
  await contacts(friend, [fof]);
  await note(fof, "For you: a post from someone your friend follows, about bitcoin and coffee", 120);
  // 前の版（版 1）で、自分で並べていた人
  const page = await open(me, { width: 375, height: 667, locale: "en-US", prefs: { homeFeeds: ["english", "relay"] } });
  const tabs = await page.getByRole("tab").allInnerTexts();
  if (tabs.findIndex((x) => x.includes("For you")) !== 1) throw new Error(`For you のタブが Following のすぐあとにない（${tabs.join(" / ")}）`);
  await page.getByRole("tab", { name: "For you", exact: true }).click();
  await until(() => visible(page, "For you: a post from someone"), "英語の画面で、おすすめの投稿が出ない", 20_000);
  await until(async () => (await page.getByLabel("Why you see this: Followed by 1 person you follow").count()) > 0, "英語の札が出ない", 15_000);
  // 横にはみ出さない
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  if (wide > 375) throw new Error(`375 の幅で横にはみ出している（${wide}）`);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "foryou-en-375.png") });
  return page;
});

test("今ひま・オンライン：DM の上に今ひまの列は出さない。オンラインは設定でオンにしたときだけ、10 分で消える合図を出す", async () => {
  const me = user("e2e-presence-me");
  const chatty = user("e2e-presence-chatty");
  for (const u of [me, chatty]) await profile(u);
  await contacts(me, [chatty]);
  await publish(chatty, { kind: 30315, content: "だれか雑談しよ", tags: [["d", "noroshi-chat"], ["expiration", String(now() + 1800)]] });
  const page = await openFresh();
  await loginWithNsec(page, me);
  await goInApp(page, "/dm");
  await sleep(2500);
  if ((await page.getByTestId("presence-bar").count()) > 0) throw new Error("DM の上に今ひまの列が出ている（2026-11-26 に外した）");
  if (await visible(page, "だれか雑談しよ")) throw new Error("DM の上に今ひまのひとことが出ている");
  // オンラインは、はじめは出さない
  if ((await query({ kinds: [30315], authors: [me.pk], "#d": ["noroshi-online"] })).length > 0) throw new Error("設定がオフなのにオンラインを出している");
  await goInApp(page, "/settings?section=dm");
  await page.getByRole("switch", { name: "オンラインを出す" }).click();
  let on;
  await until(async () => (on = (await query({ kinds: [30315], authors: [me.pk], "#d": ["noroshi-online"] }))[0])?.content === "online", "オンラインにしてもリレーに届かない", 15_000);
  const onExp = Number(on.tags.find((x) => x[0] === "expiration")?.[1]);
  if (!(onExp > now() + 500 && onExp <= now() + 605)) throw new Error(`オンラインの期限が 10 分でない（あと ${onExp - now()} 秒）`);
  await page.getByRole("switch", { name: "オンラインを出す" }).click();
  await until(async () => (await query({ kinds: [30315], authors: [me.pk], "#d": ["noroshi-online"] }))[0]?.content === "", "オンラインを下ろせない", 15_000);
  return page;
});

test("グループチャット（Marmot）を作る：フォローの人のうち Marmot を使っている人が並び、押して足せる。ひとりでも作れる。いちばん新しい鍵パッケージが壊れていても、使える鍵パッケージで招待して作れる。はじめていないときは、作る画面ではじめられる", async () => {
  const me = user("e2e-mnew-me");
  const friend = user("e2e-mnew-friend");
  const other = user("e2e-mnew-other");
  await publish(me, { kind: 0, content: JSON.stringify({ name: me.name }) });
  await publish(friend, { kind: 0, content: JSON.stringify({ name: "まーもさん" }) });
  await publish(other, { kind: 0, content: JSON.stringify({ name: "未対応さん" }) });
  await publish(me, { kind: 3, tags: [["p", friend.pk], ["p", other.pk]] });
  const peer = await marmotPeer(friend);
  try {
    await peer.publishKeyPackage();
    // 壊れた鍵パッケージを、いちばん新しいものとして出す（全員を 1 度に入れて作るのは失敗し、1 人ずつの招待に切り替わる）
    await publish(friend, {
      kind: 30443,
      created_at: now() + 5,
      content: "dGhpcyBpcyBub3QgYSBrZXkgcGFja2FnZQ==",
      tags: [["d", "f".repeat(64)], ["mls_protocol_version", "1.0"], ["encoding", "base64"]],
    });
    const page = await open(me);
    // はじめていないときに作る画面を開くと、読み込み中のまま止まらず、その場ではじめられる
    await goInApp(page, "/marmot/new");
    await page.getByRole("button", { name: "グループチャットをはじめる" }).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "グループチャットをはじめる" }).click();
    await page.getByLabel("グループの名前").waitFor({ timeout: 30_000 });

    // ひとりでも作れる
    await page.getByLabel("グループの名前").fill("ひとりの部屋");
    await page.getByRole("button", { name: "ひとりではじめる（あとで招待できます）" }).click();
    await page.getByLabel("グループに書く").waitFor({ timeout: 30_000 });

    // フォローの人のうち Marmot を使っている人だけが並ぶ。押すと足せる
    await goInApp(page, "/marmot/new");
    const chip = page.getByTestId("marmot-suggestions").getByRole("button", { name: "まーもさん を足す" });
    await chip.waitFor({ timeout: 20_000 });
    if ((await page.getByTestId("marmot-suggestions").getByRole("button", { name: "未対応さん を足す" }).count()) > 0) throw new Error("Marmot を使っていない人を、使っている人として並べた");
    if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "marmot-new-suggest.png") });
    await chip.click();
    await until(() => visible(page, "招待できます"), "並んだ人を足しても、招待できると出ない", 20_000);
    await page.getByLabel("グループの名前").fill("ふたりの部屋");
    await page.getByRole("button", { name: "2 人ではじめる" }).click();
    await page.getByLabel("グループに書く").waitFor({ timeout: 40_000 });
    if (await visible(page, "人を招待できませんでした")) throw new Error("使える鍵パッケージがあるのに、招待できなかったと出た");
    // 相手に招待が届いて参加でき、話せる
    const theirs = await peer.join();
    if (theirs.snapshot.groupData?.name !== "ふたりの部屋") throw new Error(`相手に見えるグループの名前が違う：${theirs.snapshot.groupData?.name}`);
    await peer.say(theirs.idStr, "とどいたよ");
    await until(() => visible(page, "とどいたよ"), "相手のひとことが、アプリに出ない", 20_000);
    return page;
  } finally {
    peer.close();
  }
});

test("落書き：紙の外へはみ出してなぞっても、紙の端に沿って線が引かれない（外へ出たら線を終え、戻ったら新しい線）", async () => {
  const me = user("e2e-draw-edge");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("はみ出し");
  await composeTool(page, "落書き");
  const box = await doodlePaper(page);
  const P = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  // 紙の中 → 下へはみ出す → 紙の外を右へ → 紙の中へ戻る
  const path = [];
  for (let i = 0; i <= 10; i++) path.push(P(0.3, 0.5 + 0.9 * (i / 10)));
  for (let i = 1; i <= 10; i++) path.push(P(0.3 + 0.45 * (i / 10), 1.4));
  for (let i = 1; i <= 10; i++) path.push(P(0.75, 1.4 - 0.9 * (i / 10)));
  await page.mouse.move(...path[0]);
  await page.mouse.down();
  for (const pt of path.slice(1)) await page.mouse.move(...pt);
  await page.mouse.up();
  await page.getByRole("button", { name: "この絵を添付する" }).click();
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0 && (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "描いた絵が添付に並ばない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("はみ出し"));
      return !!ev;
    },
    "落書きの投稿が上がらない",
    15_000,
  );
  const dark = { min: [0, 0, 0, 200], max: [90, 90, 90, 255] };
  const px = await countPixels(page, imetaOf(ev).url, {
    left: { ...dark, box: [0.26, 0.55, 0.34, 0.95] },
    right: { ...dark, box: [0.71, 0.55, 0.79, 0.95] },
    edge: { ...dark, box: [0.4, 0.95, 0.65, 1] },
  }, { frame: "last" });
  if (px.left < 50 || px.right < 50) throw new Error(`紙の中の線が描かれていない（${JSON.stringify(px)}）`);
  if (px.edge > 0) throw new Error(`紙の外をなぞったぶん、下の端に沿って線が引かれた（${px.edge} 点）`);
  return page;
});

/** マウスで、点 from から点 to まで少しずつ引く（はらう動き） */
async function dragBy(page, from, to, steps = 16) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
  await page.mouse.up();
}

test("なめらかな手ざわり：通知・プロフィールの一覧を横にはらうと、となりのタブへ移る", async () => {
  const me = user("e2e-tabswipe-me");
  await profile(me);
  const page = await open(me, { touch: true });
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "通知はまだありません"), "通知の画面が出ない");
  // 左へはらうと「すべて」→「返信・メンション」
  await dragBy(page, [300, 520], [90, 526]);
  await until(() => visible(page, "この種類の通知はまだありません"), "通知の一覧を左へはらっても、となりの種類へ移らない");
  // 右へはらうと戻る
  await dragBy(page, [90, 520], [300, 526]);
  await until(() => visible(page, "通知はまだありません"), "右へはらっても「すべて」に戻らない");
  // プロフィール：左へはらうと「投稿」→「返信」
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "投稿はまだありません"), "プロフィールが出ない");
  await dragBy(page, [300, 700], [90, 706]);
  await until(() => visible(page, "返信はまだありません"), "プロフィールの一覧を左へはらっても、となりのタブへ移らない");
  if ((await page.getByRole("tab", { name: "返信", selected: true }).count()) === 0) throw new Error("はらって移ったのに、タブの「返信」が選ばれていない");
  return page;
});

test("なめらかな手ざわり：下から出るメニューは、項目の一覧を下へ引いても閉じ、引いた指で項目を押したことにならない", async () => {
  const me = user("e2e-sheetdrag-me");
  const other = user("e2e-sheetdrag-other");
  await profile(other);
  await note(other, "引いて閉じる投稿", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, "引いて閉じる投稿"), "投稿が出ない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("ミュート", { exact: true }).filter({ visible: true }).first().click();
  // 「ずっと」はいちばん下で、そこから引くと画面の外に出るので、いちばん上の「24 時間」から引く
  await page.getByText("ずっと", { exact: true }).filter({ visible: true }).first().waitFor();
  const item = page.getByText("24 時間", { exact: true }).filter({ visible: true }).first();
  const box = await item.boundingBox();
  await dragBy(page, [box.x + 20, box.y + box.height / 2], [box.x + 24, box.y + box.height / 2 + 150]);
  await until(async () => (await page.getByLabel("メニューを閉じる").filter({ visible: true }).count()) === 0, "項目の一覧を下へ引いても、メニューが閉じない");
  await sleep(600);
  if (await visible(page, "ミュートしました")) throw new Error("下へ引いて閉じた指で、「24 時間」を押したことになった");
  if (!(await visible(page, "引いて閉じる投稿"))) throw new Error("下へ引いて閉じたのに、ミュートされて投稿が消えた");
  return page;
});

test("なめらかな手ざわり：ボタンのある知らせは横にはらうと閉じ、はらった指でボタンを押したことにならない", async () => {
  const me = user("e2e-toastswipe-me");
  const page = await open(me, { prefs: { undoSend: true } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("はらって閉じる知らせ");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  const undo = page.getByRole("button", { name: "取り消す" });
  await until(() => undo.isVisible(), "「取り消す」の知らせが出ない");
  const box = await undo.boundingBox();
  // 知らせの文のところ（ボタンの左）から左へはらう
  await dragBy(page, [box.x - 30, box.y + box.height / 2], [box.x - 260, box.y + box.height / 2 + 4]);
  await until(async () => !(await undo.isVisible()), "横にはらっても、知らせが閉じない", 3000);
  if (await visible(page, "取り消しました。下書きに残しています")) throw new Error("はらって閉じた指で「取り消す」を押したことになった");
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "はらって閉じる知らせ"), "知らせをはらって閉じたら、投稿が上がらなくなった", 15_000);
  return page;
});

test("設定：リレーが切れてつながり直しても、設定の画面（一覧・まとまり）を描き直さない（押すのが遅れない）", async () => {
  // 2026-11-25 本人の「設定の画面にいると、たまにタッチしても反応が悪い」。公開リレーでは NDK が一時的なリレーをつないでは外すので、
  // 接続の出入りのたびに設定の画面ごと（全部の行）を描き直して、JS のスレッドが埋まり、押したのが遅れていた
  const me = user("e2e-settings-churn-me");
  await profile(me);
  const page = await open(me);
  for (const path of ["/settings?section=display", "/settings?section=play", "/settings?section=safety", "/settings?section=alerts", "/settings"]) {
    await goInApp(page, path);
    const ready = path === "/settings" ? page.getByLabel("設定をさがす") : page.getByRole("switch").filter({ visible: true }).first();
    await until(() => ready.isVisible(), `${path} が開かない`, 15_000);
    await sleep(2500);
    await page.evaluate(() => (window.__noroshiRenderTally = {}));
    for (let i = 0; i < 3; i++) {
      await dropConnections();
      await sleep(3000);
    }
    const tally = await page.evaluate(() => window.__noroshiRenderTally ?? {});
    const rows = tally.SettingsRow ?? 0;
    if (process.env.E2E_TRACE) log(`      ${path}：行 ${rows} 回・画面 ${tally.SettingsScreen ?? 0} 回`);
    // 直す前は、切れる・つながるのたびに画面と行を全部描き直していた（3 回で 100 回を超える）
    if (rows > 4) throw new Error(`${path}：リレーの出入り 3 回で、設定の行を ${rows} 回描き直した（画面 ${tally.SettingsScreen ?? 0} 回）`);
  }
  return page;
});

test("Kemuri 2 の土台：置いた文字・ステッカー・動画の Kemuri を読み、封をして届いたリアクション・コメントは DM の一覧に出さない", async () => {
  const me = user("e2e-kemuri2-me");
  const friend = user("e2e-kemuri2-friend");
  const vid = user("e2e-kemuri2-video");
  await profile(friend);
  await profile(vid);
  await contacts(me, [friend, vid]);
  const base = (over) => ({ kind: 20, content: "", created_at: now() - 60, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]], ...over });
  // 写真のない Kemuri：グラデーションの地に、置いた文字と投票のステッカーだけ（本文なし）
  const story = await publish(
    friend,
    base({
      tags: [
        ["t", "noroshi-story"],
        ["expiration", String(now() + 86400)],
        ["noroshi-bg", "aurora"],
        ["noroshi-text", "Txt00001", "置いた文字です", "500", "250", "120", "#ffd23f", "serif", "center", "-8", "soft"],
        ["noroshi-sticker", "Pol00001", "poll", "500", "620", "100", "どっち派？", "きのこ", "たけのこ"],
        ["noroshi-sticker", "Bad00001", "music", "500", "800", "100", "知らない種類"],
      ],
    }),
  );
  // 動画の Kemuri（NIP-71 kind 22）と、60 秒をこえる動画（Kemuri として扱わない）
  await publish(vid, base({ kind: 22, content: "短い動画", tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)], ["imeta", "url https://example.com/v.mp4", "m video/mp4", "duration 12"]] }));
  await publish(vid, base({ kind: 22, content: "長い動画", created_at: now() - 30, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)], ["imeta", "url https://example.com/long.mp4", "m video/mp4", "duration 300"]] }));
  // friend から me へ：自分の Kemuri へのリアクション（k 20）とコメントを封をして（「自分にだけ」の形）
  const mine = "9".repeat(64);
  await sendRaw(nip59.wrapEvent({ kind: 7, created_at: now() - 5, content: "🔥", tags: [["e", mine, "", me.pk], ["p", me.pk], ["k", "20"]] }, friend.sk, me.pk));
  await sendRaw(
    nip59.wrapEvent(
      { kind: 1111, created_at: now() - 4, content: "封をしたコメント", tags: [["E", mine, "", me.pk], ["K", "20"], ["P", me.pk], ["e", mine, "", me.pk], ["k", "20"], ["p", me.pk]] },
      friend.sk,
      me.pk,
    ),
  );
  // ふつうの DM も 1 通（DM の一覧が読み込まれたことを確かめるため）
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "ふつうの DM です"));
  const page = await open(me);
  await until(async () => (await page.getByLabel(/^e2e-kemuri2-video の Kemuri 1 件/).count()) > 0, "動画の Kemuri が列に出ない（60 秒をこえるものまで数えている・読んでいない）", 15_000);
  await page.getByLabel(/^e2e-kemuri2-friend の Kemuri/).first().click({ timeout: 15_000 });
  await until(() => visible(page, "置いた文字です"), "置いた文字（noroshi-text）が描かれない");
  await until(async () => (await page.getByLabel("投票：どっち派？").count()) > 0, "投票のステッカーが描かれない");
  await until(() => visible(page, "たけのこ"), "投票の選択肢が出ない");
  if (await visible(page, "知らない種類")) throw new Error("知らない種類のステッカーを描いた");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "kemuri2-layers.png") });
  // 封をして届いたリアクション・コメントは DM ではない
  await goInApp(page, "/dm");
  await until(() => visible(page, "ふつうの DM です"), "DM の一覧が読み込まれない", 20_000);
  if (await visible(page, "封をしたコメント")) throw new Error("Kemuri への封をしたコメントが DM の一覧に出た");
  if (!story.id) throw new Error("Kemuri が上がっていない");
  return page;
});

test("Kemuri を見る：ステッカーに答え（投票・クイズ・質問）、コメントの一覧で返信し、ダブルタップでハート。上げた人はアクティビティで見た人・反応・答えを見る", async () => {
  const me = user("e2e-kview-me");
  const owner = user("e2e-kview-owner");
  const other = user("e2e-kview-other");
  await profile(owner);
  await profile(other);
  await profile(me);
  await contacts(me, [owner, other]);
  const story = await publish(owner, {
    kind: 20,
    content: "ステッカーのけむり",
    created_at: now() - 60,
    tags: [
      ["t", "noroshi-story"],
      ["expiration", String(now() + 86400)],
      ["noroshi-sticker", "Pol00001", "poll", "500", "250", "100", "どっち派？", "きのこ", "たけのこ"],
      ["noroshi-sticker", "Qui00001", "quiz", "500", "520", "100", "空の色は？", "0", "青", "赤"],
      ["noroshi-sticker", "Que00001", "question", "500", "800", "100", "好きな食べ物は？"],
    ],
  });
  // ほかの人の公開のコメント（先に届いている）
  const comment = await publish(other, {
    kind: 1111,
    content: "先に届いたコメント",
    created_at: now() - 30,
    tags: [["E", story.id, "", owner.pk], ["K", "20"], ["P", owner.pk], ["e", story.id, "", owner.pk], ["k", "20"], ["p", owner.pk]],
  });
  const mine = async (pred) => (await query({ kinds: [1111], authors: [me.pk], "#E": [story.id] })).some(pred);
  const answer = (e, id) => e.tags.find((t) => t[0] === "noroshi-answer" && t[1] === id);
  const page = await open(me);
  await page.getByLabel(/^e2e-kview-owner の Kemuri/).first().click({ timeout: 15_000 });
  await until(() => visible(page, "ステッカーのけむり"), "Kemuri が出ない", 15_000);
  // 届いているコメントは左下に流れる（開いたときは新しいものから）
  await until(async () => (await page.getByLabel("流れてくるコメント").count()) > 0, "コメントが流れてこない", 10_000);
  // 投票：押すと答えを送り、割合が出る
  await page.getByLabel("どっち派？ に「たけのこ」と答える").click();
  await until(() => mine((e) => answer(e, "Pol00001")?.[2] === "1"), "投票の答え（noroshi-answer）が上がらない", 15_000);
  await until(async () => (await page.getByLabel("たけのこ：100%").count()) > 0, "答えたあとに割合が出ない", 10_000);
  // クイズ：ちがう答えでも送り、割合が出る
  await page.getByLabel("空の色は？ に「赤」と答える").click();
  await until(() => mine((e) => answer(e, "Qui00001")?.[2] === "1"), "クイズの答えが上がらない", 15_000);
  // 質問：答えを打って送る
  await page.getByLabel("質問：好きな食べ物は？").click();
  await page.getByLabel("質問の答え").fill("カレー");
  await page.getByLabel("答えを送る").click();
  await until(() => mine((e) => e.content === "カレー" && !!answer(e, "Que00001")), "質問の答えが上がらない", 15_000);
  // コメントの一覧：答えは並べず、ほかの人のコメントに返信できる
  await page.getByLabel("コメント 1 件を見る").click();
  await until(() => visible(page, "先に届いたコメント"), "コメントの一覧にコメントが出ない");
  if ((await page.getByLabel(/のコメント：カレー$/).count()) > 0) throw new Error("ステッカーの答えをコメントの一覧に出した");
  await page.getByLabel("e2e-kview-other に返信").click();
  await page.getByLabel("コメントを追加").fill("返信です");
  await page.getByRole("button", { name: "コメントを送る" }).filter({ visible: true }).last().click();
  await until(() => mine((e) => e.content === "返信です" && e.tags.some((t) => t[0] === "e" && t[1] === comment.id)), "コメントへの返信（e タグで親）が上がらない", 15_000);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Escape");
  await until(async () => !(await visible(page, "e2e-kview-other に返信")), "Esc でコメントの一覧が閉じない", 5000);
  if (!(await visible(page, "ステッカーのけむり"))) throw new Error("Esc で Kemuri ごと閉じた");
  // ダブルタップ：大きなハートとリアクション（公開の kind 7）
  await page.getByLabel("次の Kemuri").dblclick({ position: { x: 200, y: 30 } });
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [story.id] })).some((e) => e.content === "❤️"), "ダブルタップでハートのリアクションが上がらない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "kemuri-view.png") });
  // 上げた人：アクティビティに反応・コメント・答え
  const ownerPage = await open(owner);
  await until(async () => (await ownerPage.getByLabel(/^あなた の Kemuri 1 件/).count()) > 0, "自分の Kemuri が列に出ない", 15_000);
  await ownerPage.getByLabel(/^あなた の Kemuri 1 件/).first().click();
  await until(async () => (await ownerPage.getByLabel(/^リアクション 1 件・コメント 2 件/).count()) > 0, "自分の Kemuri の下にリアクション・コメントの数が出ない", 20_000);
  await ownerPage.getByLabel(/^リアクション 1 件・コメント 2 件/).click();
  await until(() => visible(ownerPage, "この Kemuri のアクティビティ"), "アクティビティが開かない");
  await until(() => visible(ownerPage, "e2e-kview-me"), "リアクションした人が出ない");
  await ownerPage.getByRole("tab", { name: "答え" }).click();
  await until(async () => (await ownerPage.getByLabel("たけのこ：1 票（100%）").count()) > 0, "投票の内訳が出ない");
  await until(() => visible(ownerPage, "カレー"), "質問の答えが出ない");
  await ownerPage.close();
  return page;
});

test("Kemuri を見る：絵文字スライダーを引いて離すと答え、触っているあいだは止まる。メンションはプロフィールへ", async () => {
  const me = user("e2e-kslide-me");
  const owner = user("e2e-kslide-owner");
  const friend = user("e2e-kslide-friend");
  await profile(owner);
  await profile(friend);
  await contacts(me, [owner]);
  const story = await publish(owner, {
    kind: 20,
    content: "",
    created_at: now() - 60,
    tags: [
      ["t", "noroshi-story"],
      ["expiration", String(now() + 86400)],
      ["noroshi-bg", "aurora"],
      ["noroshi-sticker", "Sli00001", "slider", "500", "300", "100", "🔥", "どのくらい好き？"],
      ["noroshi-sticker", "Men00001", "mention", "500", "600", "100", friend.pk],
      ["p", friend.pk],
    ],
  });
  const page = await open(me);
  await page.getByLabel(/^e2e-kslide-owner の Kemuri/).first().click({ timeout: 15_000 });
  const track = page.getByLabel("🔥 のスライダー");
  await until(async () => (await track.count()) > 0, "絵文字スライダーが出ない", 15_000);
  const box = await track.boundingBox();
  const bar = () =>
    page.evaluate(() => {
      const row = document.querySelector('[aria-label^="Kemuri の進み"]');
      const fill = row?.querySelectorAll(":scope > div > div")[0];
      const m = fill && getComputedStyle(fill).transform.match(/matrix\(([-\d.e]+)/);
      return m ? Number(m[1]) : 0;
    });
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 6 });
  const a = await bar();
  await sleep(900);
  const b = await bar();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  if (Math.abs(b - a) > 0.02) throw new Error(`スライダーを触っているのに、上の棒が伸びた（${a} → ${b}）`);
  await until(
    async () => (await query({ kinds: [1111], authors: [me.pk], "#E": [story.id] })).some((e) => e.tags.some((t) => t[0] === "noroshi-answer" && t[1] === "Sli00001" && Number(t[2]) >= 60 && Number(t[2]) <= 100)),
    "スライダーの答え（60〜100）が上がらない",
    15_000,
  );
  if (!page.url().includes("/story/")) throw new Error("スライダーを引いたら、はらう動きになって Kemuri を閉じた・移った");
  await until(() => visible(page, /^みんなの平均 \d+$/), "答えたあとに、みんなの平均が出ない");
  // メンション：その人のプロフィール
  await page.getByLabel("メンション：プロフィールを開く").click();
  await until(() => page.url().includes(`/user/${friend.pk}`) || page.url().includes("/user/npub"), "メンションを押してもプロフィールが開かない", 10_000);
  return page;
});

test("Kemuri を作る：文字を置いて指で動かし、ゴミ箱へ運ぶと消え、ステッカー・ペン・コメントの見せ方も付いて上がる", async () => {
  const me = user("e2e-kemuri-make");
  await profile(me);
  const page = await open(me);
  await page.goto(`${BASE}/story-new`);
  // 文字を置く（書体・色・地を選ぶ）
  await page.getByLabel("文字を置く").click();
  await page.getByLabel("置く文字").fill("置いた文字のテスト");
  await page.getByLabel("書体：明朝").click();
  await page.getByLabel("文字の色 5").click();
  await page.getByLabel(/^文字の地：/).click();
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "kemuri-make-text.png") });
  await page.getByLabel("完了", { exact: true }).click();
  const placed = page.getByLabel("置いた文字：置いた文字のテスト");
  await until(async () => (await placed.count()) > 0, "置いた文字が見本に出ない");
  // 指で上へ動かす
  const box = await placed.boundingBox();
  await dragBy(page, [box.x + box.width / 2, box.y + box.height / 2], [box.x + box.width / 2, box.y + box.height / 2 - 120]);
  await sleep(300);
  const moved = await placed.boundingBox();
  if (!(moved.y < box.y - 60)) throw new Error(`置いた文字を動かしても、位置が変わらない（${box.y} → ${moved.y}）`);
  // もう 1 つ置いて、ゴミ箱へ運ぶと消える
  await page.getByLabel("文字を置く").click();
  await page.getByLabel("置く文字").fill("消す文字");
  await page.getByLabel("完了", { exact: true }).click();
  const gone = page.getByLabel("置いた文字：消す文字");
  await until(async () => (await gone.count()) > 0, "2 つめの文字が見本に出ない");
  // 文字を打つ幕を閉じた直後のひと押しは、Web 版の押す仕組みが受け取らないことがある（人の指ではすぐには押さない）
  await sleep(400);
  const pv = await page.getByLabel("Kemuri の見本").boundingBox();
  const g = await gone.boundingBox();
  const trashY = pv.y + pv.height - Math.max(48, pv.height * 0.08);
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 16; i++) await page.mouse.move(g.x + g.width / 2 + ((pv.x + pv.width / 2 - g.x - g.width / 2) * i) / 16, g.y + g.height / 2 + ((trashY - g.y - g.height / 2) * i) / 16);
  await until(async () => (await page.getByLabel("離すと消えます").count()) > 0, "ゴミ箱の上に運んでも、ゴミ箱が光らない");
  await page.mouse.up();
  await until(async () => (await gone.count()) === 0, "ゴミ箱へ運んでも、文字が消えない");
  // 投票のステッカー
  await page.getByLabel("ステッカーを置く").click();
  await page.getByLabel("投票のステッカー").click();
  await page.getByLabel("投票の質問").fill("どっちが好き？");
  await page.getByLabel("選択肢 1", { exact: true }).fill("いぬ");
  await page.getByLabel("選択肢 2", { exact: true }).fill("ねこ");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "kemuri-make-sticker.png") });
  await page.getByLabel("このステッカーを置く").click();
  await until(async () => (await page.getByLabel("置いたステッカー：投票：どっちが好き？").count()) > 0, "投票のステッカーが見本に出ない");
  // ペンで描く
  await page.getByLabel("ペンで描く").click();
  const pad = await page.getByLabel("ペンで描くところ").boundingBox();
  await dragBy(page, [pad.x + pad.width * 0.3, pad.y + pad.height * 0.3], [pad.x + pad.width * 0.6, pad.y + pad.height * 0.45]);
  await page.getByLabel("ペンを終える").click();
  // コメントは自分にだけ
  await page.getByLabel("コメント：みんなに見せる").click();
  await until(async () => (await page.getByLabel("コメント：自分にだけ").count()) > 0, "コメントの見せ方が切り替わらない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "kemuri-make.png") });
  await page.getByRole("button", { name: "Kemuri を上げる", exact: true }).click();
  const mine = async () => (await query({ kinds: [20], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "noroshi-text"));
  await until(async () => !!(await mine()), "置いた文字の Kemuri が上がらない", 15_000);
  const e = await mine();
  const texts = e.tags.filter((t) => t[0] === "noroshi-text");
  if (texts.length !== 1 || texts[0][2] !== "置いた文字のテスト") throw new Error(`置いた文字のタグが合わない（ゴミ箱へ運んだ文字が残っている？）：${JSON.stringify(texts)}`);
  const [, , , , y, , color, font, , , bg] = texts[0];
  if (font !== "serif" || bg !== "solid" || !/^#[0-9a-f]{6}$/.test(color)) throw new Error(`書体・地・色が付いていない：${JSON.stringify(texts[0])}`);
  if (!(Number(y) < 380)) throw new Error(`動かした位置が付いていない（y ${y}）`);
  const poll = e.tags.find((t) => t[0] === "noroshi-sticker" && t[2] === "poll");
  if (!poll || poll[6] !== "どっちが好き？" || poll[7] !== "いぬ" || poll[8] !== "ねこ") throw new Error(`投票のステッカーが付いていない：${JSON.stringify(e.tags)}`);
  if (!e.tags.some((t) => t[0] === "noroshi-ink" && t[1].length > 10)) throw new Error("ペンで描いた線（noroshi-ink）が付いていない");
  if (!e.tags.some((t) => t[0] === "noroshi-comments" && t[1] === "author")) throw new Error("コメントを自分にだけにしたのに、印が付いていない");
  return page;
});

test("Kemuri を作る：「あなたも」から開くとお題が上に出て、同じお題をつないで上がる。動画（60 秒まで）は kind 22 で上がる", async () => {
  const me = user("e2e-kemuri-addyours");
  const friend = user("e2e-kemuri-addyours-friend");
  await profile(me);
  await profile(friend);
  await contacts(me, [friend]);
  const origin = await publish(friend, {
    kind: 20,
    content: "",
    created_at: now() - 60,
    tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)], ["noroshi-sticker", "Add00001", "addyours", "500", "600", "100", "今日のお昼ごはん"]],
  });
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/story-new?addyours=${origin.id}&prompt=${encodeURIComponent("今日のお昼ごはん")}`);
  await until(() => visible(page, "あなたも：今日のお昼ごはん"), "「あなたも」のお題が上に出ない");
  await until(async () => (await page.getByLabel("置いたステッカー：あなたも：今日のお昼ごはん").count()) > 0, "同じお題の「あなたも」が置かれていない");
  await page.getByLabel("Kemuri のひとこと").fill("おにぎり");
  await page.getByRole("button", { name: "Kemuri を上げる", exact: true }).click();
  const got = async () => (await query({ kinds: [20], authors: [me.pk] })).find((e) => e.content === "おにぎり");
  await until(async () => !!(await got()), "「あなたも」の Kemuri が上がらない", 15_000);
  const e = await got();
  if (!e.tags.some((t) => t[0] === "noroshi-addyours" && t[1] === origin.id && t[2] === "今日のお昼ごはん")) throw new Error(`お題のつながり（noroshi-addyours）が付いていない：${JSON.stringify(e.tags)}`);
  if (!e.tags.some((t) => t[0] === "noroshi-sticker" && t[2] === "addyours" && t[6] === "今日のお昼ごはん")) throw new Error("「あなたも」のステッカーがつながっていない");
  if (e.tags.some((t) => t[0] === "q")) throw new Error("「あなたも」に q タグ（引用）が付いている");
  // 動画の Kemuri
  await page.goto(`${BASE}/story-new`);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真を選ぶ").click()]);
  await chooser.setFiles([path.join(ROOT, "scripts/e2e/fixtures/clip.webm")]);
  await until(async () => (await page.getByLabel("動画 1").count()) > 0, "選んだ動画が並ばない");
  await page.getByLabel("Kemuri のひとこと").fill("動画の Kemuri");
  await page.getByRole("button", { name: "Kemuri を上げる", exact: true }).click();
  const vid = async () => (await query({ kinds: [22], authors: [me.pk] })).find((x) => x.content === "動画の Kemuri");
  await until(async () => !!(await vid()), "動画の Kemuri（kind 22）が上がらない", 20_000);
  const v = await vid();
  const im = v.tags.find((t) => t[0] === "imeta");
  if (!im || !im.some((x) => x.startsWith("m video/"))) throw new Error(`動画の imeta が付いていない：${JSON.stringify(v.tags)}`);
  if (!v.tags.some((t) => t[0] === "t" && t[1] === "noroshi-story")) throw new Error("動画に Kemuri の印がない");
  return page;
});

test("Kemuri のハイライト：記録の Kemuri（写真・文字）を名前つきのまとまり（kind 30006）に入れ、プロフィールの丸い列から順に見る。上げ直した投稿はタイムラインに出さない", async () => {
  const me = user("e2e-s2-hl-me");
  await profile(me);
  const url = "https://example.com/e2e-highlight.jpg";
  const photo = await publish(me, {
    kind: 20,
    content: "夕焼けの丘のハイライト",
    created_at: now() - 120,
    tags: [["t", "noroshi-story"], ["expiration", String(now() + 3600)], ["imeta", `url ${url}`, "m image/jpeg", "dim 1080x1920"]],
  });
  const words = await publish(me, {
    kind: 20,
    content: "文字だけのハイライト",
    created_at: now() - 60,
    tags: [["t", "noroshi-story"], ["expiration", String(now() + 3600)], ["noroshi-bg", "aurora"]],
  });
  // 記録（端末の中）に、この 2 つがあることにする（ほかの端末で上げたものも、届けば記録に入る）
  const seedArchive = (p) =>
    p.evaluate(
      ([pk, list]) => localStorage.setItem(`noroshi.stories.archive.${pk}`, JSON.stringify(list)),
      [
        me.pk,
        [
          { id: words.id, pubkey: me.pk, createdAt: words.created_at, expires: words.created_at + 3600, text: words.content, bg: "aurora" },
          { id: photo.id, pubkey: me.pk, createdAt: photo.created_at, expires: photo.created_at + 3600, text: photo.content, image: { url, mime: "image/jpeg", dim: "1080x1920" } },
        ],
      ],
    );
  // 遊び機能のフラグなしで、いつも使える
  const page = await open(me);
  await seedArchive(page);
  await page.goto(`${BASE}/story-archive`);
  const tile = (re) => page.getByLabel(re).first();
  await until(async () => (await tile(/の Kemuri：夕焼けの丘のハイライト/).count()) > 0, "記録に写真の Kemuri がない", 20_000);
  await tile(/の Kemuri：夕焼けの丘のハイライト/).click();
  const add = page.getByTestId("story-highlight-add").filter({ visible: true }).first();
  await until(async () => (await add.count()) > 0, "記録に「ハイライトに入れる」が出ない（遊び機能のフラグを外していない）", 10_000);
  await add.click();
  await page.getByText("新しいハイライト…", { exact: true }).filter({ visible: true }).first().click();
  const name = page.getByLabel("ハイライトの名前").filter({ visible: true }).first();
  await until(() => name.isVisible(), "新しいハイライトの画面が開かない", 10_000);
  await name.fill("夏の思い出");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "highlight-new.png") });
  await page.getByTestId("highlight-save").filter({ visible: true }).first().click();
  let picture;
  await until(async () => {
    picture = (await query({ kinds: [20], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "noroshi-highlight" && t[1] === photo.id));
    return !!picture;
  }, "写真の Kemuri を、期限のない投稿として上げ直さない", 15_000);
  if (picture.tags.some((t) => t[0] === "expiration" || (t[0] === "t" && t[1] === "noroshi-story"))) throw new Error("上げ直した投稿に、期限か Kemuri の印が付いている");
  if (!picture.tags.some((t) => t[0] === "imeta" && t.includes(`url ${url}`))) throw new Error("上げ直した投稿に、写真（imeta）がない");
  let set;
  await until(async () => {
    set = (await query({ kinds: [30006], authors: [me.pk] })).find((e) => (e.tags.find((t) => t[0] === "d")?.[1] ?? "").startsWith("noroshi-highlight-"));
    return !!set;
  }, "名前つきのまとまり（d noroshi-highlight-<乱数>）が上がらない", 15_000);
  if (set.tags.find((t) => t[0] === "title")?.[1] !== "夏の思い出") throw new Error(`まとまりの名前が違う（${JSON.stringify(set.tags)}）`);
  if (set.tags.find((t) => t[0] === "image")?.[1] !== url) throw new Error("まとまりの表紙が、写真になっていない");
  if (!set.tags.some((t) => t[0] === "e" && t[1] === picture.id)) throw new Error("まとまりに、上げ直した投稿が入っていない");
  // 文字だけの Kemuri も、記録から同じまとまりに足せる
  await page.goto(`${BASE}/story-archive`);
  await until(async () => (await tile(/の Kemuri：文字だけのハイライト/).count()) > 0, "記録に文字の Kemuri がない", 20_000);
  await tile(/の Kemuri：文字だけのハイライト/).click();
  await page.getByTestId("story-highlight-add").filter({ visible: true }).first().click();
  await page.getByText("夏の思い出", { exact: true }).filter({ visible: true }).first().click();
  let text;
  await until(async () => {
    text = (await query({ kinds: [20], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "noroshi-highlight" && t[1] === words.id));
    return !!text;
  }, "文字だけの Kemuri を上げ直さない", 15_000);
  if (!text.tags.some((t) => t[0] === "noroshi-bg" && t[1] === "aurora")) throw new Error("文字だけの Kemuri の地を写していない");
  await until(async () => {
    const d = set.tags.find((t) => t[0] === "d")[1];
    const [s] = await query({ kinds: [30006], authors: [me.pk], "#d": [d] });
    return !!s && s.tags.filter((t) => t[0] === "e").map((t) => t[1]).join(",") === `${text.id},${picture.id}`;
  }, "足した Kemuri が、まとまりの先頭に入らない", 15_000);
  await until(() => visible(page, "「夏の思い出」に入れました"), "入れたことを知らせない", 8000);
  // プロフィールの名刺の下に、丸い表紙と名前で並ぶ（先頭に「＋ 新しく」）
  await page.goto(`${BASE}/profile`);
  const row = page.getByLabel(/^ハイライト：夏の思い出/).filter({ visible: true }).first();
  await until(async () => (await row.count()) > 0, "プロフィールにハイライトが並ばない", 20_000);
  if ((await page.getByLabel("新しいハイライトを作る").filter({ visible: true }).count()) === 0) throw new Error("自分のプロフィールに「＋ 新しく」がない");
  await shotIf(page, "highlight-profile");
  // 押すと、古いものから順に見る（写真 → 文字）
  await row.click();
  await until(() => visible(page, "夕焼けの丘のハイライト"), "ハイライトを見る画面に、1 つ目（古いほう）が出ない", 15_000);
  await until(async () => (await page.getByLabel("ハイライトの進み 1/2").count()) > 0, "上の棒が 2 本でない");
  await page.getByRole("button", { name: "次の Kemuri" }).first().click();
  await until(() => visible(page, "文字だけのハイライト"), "次へ進むと、2 つ目が出ない", 15_000);
  await shotIf(page, "highlight-viewer");
  // 上げ直した投稿は、タイムラインに出さない（Kemuri と同じ扱い）
  await page.goto(BASE);
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(2500);
  if (await visible(page, "夕焼けの丘のハイライト")) throw new Error("上げ直した写真の投稿が、タイムラインに出ている");
  // ほかの人のプロフィールにも並ぶ（「＋ 新しく」は出さない）
  const friend = user("e2e-s2-hl-friend");
  await profile(friend);
  const other = await open(friend);
  await other.goto(`${BASE}/user/${me.pk}`);
  await until(async () => (await other.getByLabel(/^ハイライト：夏の思い出（2 件）/).filter({ visible: true }).count()) > 0, "ほかの人のプロフィールにハイライトが並ばない", 20_000);
  if ((await other.getByLabel("新しいハイライトを作る").count()) > 0) throw new Error("人のプロフィールに「＋ 新しく」が出た");
  await other.context().close();
  return page;
});

test("Kemuri のハイライト：色と絵文字を選ぶと noroshi-color・noroshi-emoji が付き、表紙が色の地に絵文字・件数の札になる。長押しで先頭に移す。人のまとまりは開くまで NEW", async () => {
  const me = user("e2e-hl-color-me");
  await profile(me);
  const words = await publish(me, {
    kind: 20,
    content: "色つきのハイライト",
    created_at: now() - 60,
    tags: [["t", "noroshi-story"], ["expiration", String(now() + 3600)], ["noroshi-bg", "aurora"]],
  });
  // もう 1 つ、前からあるまとまり（並び順なし）。新しく作ったものより先に書き換えたことにする
  const oldItem = await publish(me, { kind: 20, content: "前からのハイライト", tags: [["noroshi-highlight", "b".repeat(64)], ["noroshi-bg", "aurora"]] });
  await publish(me, { kind: 30006, content: "", created_at: now() - 30, tags: [["d", "noroshi-highlight-oldone123456"], ["title", "前から"], ["e", oldItem.id]] });
  const page = await open(me);
  await page.evaluate(
    ([pk, list]) => localStorage.setItem(`noroshi.stories.archive.${pk}`, JSON.stringify(list)),
    [me.pk, [{ id: words.id, pubkey: me.pk, createdAt: words.created_at, expires: words.created_at + 3600, text: words.content, bg: "aurora" }]],
  );
  await page.goto(`${BASE}/highlight-edit?new=1`);
  const name = page.getByLabel("ハイライトの名前").filter({ visible: true }).first();
  await until(() => name.isVisible(), "新しいハイライトの画面が開かない", 15_000);
  await name.fill("ごはん");
  await page.getByRole("radio", { name: "ハイライトの色：ミント" }).first().click();
  await page.getByRole("radio", { name: "表紙の絵文字：🔥" }).first().click();
  await until(async () => (await page.getByRole("radio", { name: "表紙の絵文字：🔥" }).first().getAttribute("aria-checked")) === "true", "絵文字を選べない");
  await until(async () => (await page.getByLabel(/の Kemuri：色つきのハイライト/).count()) > 0, "記録の Kemuri が並ばない", 15_000);
  await page.getByLabel(/の Kemuri：色つきのハイライト/).first().click();
  await shotIf(page, "highlight-color-edit");
  await page.getByTestId("highlight-save").filter({ visible: true }).first().click();
  let set;
  await until(async () => {
    set = (await query({ kinds: [30006], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "title" && t[1] === "ごはん"));
    return !!set;
  }, "まとまりが上がらない", 15_000);
  if (set.tags.find((t) => t[0] === "noroshi-color")?.[1] !== "mint") throw new Error(`色のタグが違う（${JSON.stringify(set.tags)}）`);
  if (set.tags.find((t) => t[0] === "noroshi-emoji")?.[1] !== "🔥") throw new Error(`絵文字のタグが違う（${JSON.stringify(set.tags)}）`);
  // プロフィール：新しく作ったものが先、表紙は絵文字と件数の札
  await page.goto(`${BASE}/profile`);
  const mine = page.getByLabel(/^ハイライト：ごはん（1 件）/).filter({ visible: true }).first();
  await until(async () => (await mine.count()) > 0, "プロフィールに色つきのハイライトが並ばない", 20_000);
  await until(async () => ((await mine.textContent()) ?? "").includes("🔥"), "写真のない表紙に絵文字が出ない", 10_000);
  if ((await mine.getByTestId("highlight-count").count()) === 0) throw new Error("表紙に件数の札がない");
  const labels = async () => page.getByTestId("story-highlight").filter({ visible: true }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  await until(async () => (await labels()).length === 2, "まとまりが 2 つ並ばない", 15_000);
  if (!(await labels())[0].startsWith("ハイライト：ごはん")) throw new Error(`新しいまとまりが先頭にない（${(await labels()).join(" / ")}）`);
  await shotIf(page, "highlight-color-profile");
  // 長押し →「先頭に移す」：並び順（noroshi-pos）を付けて、いちばん前へ
  await page.getByLabel(/^ハイライト：前から/).filter({ visible: true }).first().click({ delay: 800 });
  await page.getByText("先頭に移す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => {
    const [s] = await query({ kinds: [30006], authors: [me.pk], "#d": ["noroshi-highlight-oldone123456"] });
    return !!s && s.tags.some((t) => t[0] === "noroshi-pos" && t[1] === "1");
  }, "先頭に移しても noroshi-pos が付かない", 15_000);
  await until(async () => (await labels())[0]?.startsWith("ハイライト：前から"), "先頭に移したまとまりが前に来ない", 15_000);
  // ほかの人：開くまで NEW、開くと消える。見る画面に位置（1/1）と「リンクをコピー」
  const friend = user("e2e-hl-color-friend");
  await profile(friend);
  const other = await open(friend);
  await other.goto(`${BASE}/user/${me.pk}`);
  const theirs = other.getByLabel(/^ハイライト：ごはん（1 件）/).filter({ visible: true }).first();
  await until(async () => (await theirs.count()) > 0, "人のプロフィールに並ばない", 20_000);
  await until(async () => (await theirs.getByTestId("highlight-new").count()) > 0, "3 日以内に書き換えたまとまりに NEW が出ない", 10_000);
  await theirs.click();
  await until(async () => ((await other.getByTestId("highlight-position").filter({ visible: true }).first().textContent().catch(() => "")) ?? "") === "1/1", "見る画面に位置（1/1）が出ない", 15_000);
  await other.getByRole("button", { name: "そのほかの操作" }).first().click();
  if ((await other.getByText("リンクをコピー", { exact: true }).filter({ visible: true }).count()) === 0) throw new Error("人のハイライトの「⋯」に「リンクをコピー」がない");
  if ((await other.getByText("ハイライトを編集", { exact: true }).filter({ visible: true }).count()) > 0) throw new Error("人のハイライトに「編集」が出た");
  await other.keyboard.press("Escape");
  await other.goto(`${BASE}/user/${me.pk}`);
  await until(async () => (await other.getByLabel(/^ハイライト：ごはん（1 件）/).filter({ visible: true }).count()) > 0, "戻ったプロフィールに並ばない", 20_000);
  await other.waitForTimeout(800);
  if ((await other.getByLabel(/^ハイライト：ごはん（1 件）/).filter({ visible: true }).first().getByTestId("highlight-new").count()) > 0) throw new Error("開いたあとも NEW が残る");
  await other.context().close();
  return page;
});

test("Kemuri のハイライト：前の版の 1 つだけの並びは「ハイライト」として出し、編集すると名前つきのまとまりへ移す。長押しで消せる", async () => {
  const me = user("e2e-hl-legacy-me");
  await profile(me);
  const url = "https://example.com/e2e-legacy-highlight.jpg";
  const item = await publish(me, {
    kind: 20,
    content: "前の版のハイライト",
    tags: [["imeta", `url ${url}`, "m image/jpeg"], ["noroshi-highlight", "a".repeat(64)], ["m", "image/jpeg"]],
  });
  await publish(me, { kind: 30006, content: "", tags: [["d", "noroshi-highlights"], ["title", "Kemuri のハイライト"], ["e", item.id]] });
  const page = await open(me);
  await page.goto(`${BASE}/profile`);
  const legacy = page.getByLabel("ハイライト：ハイライト（1 件）").filter({ visible: true }).first();
  await until(async () => (await legacy.count()) > 0, "前の版の並びが「ハイライト」として出ない", 20_000);
  // 長押し →「ハイライトを編集」で名前を変えると、新しい形へ移す
  await legacy.click({ delay: 800 });
  await page.getByText("ハイライトを編集", { exact: true }).filter({ visible: true }).first().click();
  const name = page.getByLabel("ハイライトの名前").filter({ visible: true }).first();
  await until(() => name.isVisible(), "編集の画面が開かない", 10_000);
  await name.fill("旅");
  await page.getByTestId("highlight-save").filter({ visible: true }).first().click();
  let moved;
  await until(async () => {
    moved = (await query({ kinds: [30006], authors: [me.pk] })).find((e) => (e.tags.find((t) => t[0] === "d")?.[1] ?? "").startsWith("noroshi-highlight-"));
    return !!moved;
  }, "前の版の並びを、名前つきのまとまりへ移さない", 15_000);
  if (moved.tags.find((t) => t[0] === "title")?.[1] !== "旅" || !moved.tags.some((t) => t[0] === "e" && t[1] === item.id)) throw new Error(`移したまとまりが違う（${JSON.stringify(moved.tags)}）`);
  await until(async () => {
    const [old] = await query({ kinds: [30006], authors: [me.pk], "#d": ["noroshi-highlights"] });
    return !!old && !old.tags.some((t) => t[0] === "e");
  }, "前の版の並びを空にしない", 15_000);
  // 長押し →「ハイライトを消す」：確かめてから、空にした版と削除（a タグ）を上げる
  await page.goto(`${BASE}/profile`);
  const shown = page.getByLabel("ハイライト：旅（1 件）").filter({ visible: true }).first();
  await until(async () => (await shown.count()) > 0, "移したまとまりがプロフィールに出ない", 20_000);
  await shown.click({ delay: 800 });
  await page.getByText("ハイライトを消す", { exact: true }).filter({ visible: true }).first().click();
  await until(() => page.dialogs.some((d) => /「旅」を消しますか/.test(d)), "消す前に確かめていない", 8000);
  const d = moved.tags.find((t) => t[0] === "d")[1];
  await until(async () => {
    const [s] = await query({ kinds: [30006], authors: [me.pk], "#d": [d] });
    const del = await query({ kinds: [5], authors: [me.pk] });
    return !!s && !s.tags.some((t) => t[0] === "e") && del.some((e) => e.tags.some((t) => t[0] === "a" && t[1] === `30006:${me.pk}:${d}`));
  }, "消しても、まとまりが空にならない・削除が上がらない", 15_000);
  await until(async () => (await page.getByLabel(/^ハイライト：旅/).count()) === 0, "消したハイライトがプロフィールに残る", 15_000);
  return page;
});

test("描き直しの量：リレーの出入り・新着・反応が続いても、主な画面のいちばん上を描き直し続けない（押すのが遅れない）", async () => {
  // 2026-11-25 本人の「全体的に動きやタッチの精度が悪くなってきている」。画面のいちばん上の部品が、変わり続ける置き場（リレーの接続など）を
  // 丸ごと読んでいると、出入り・新着のたびに画面ごと描き直して JS のスレッドが埋まる（10-113 章の設定と同じ形）
  const me = user("e2e-churn-me");
  const friend = user("e2e-churn-friend");
  await profile(me);
  await profile(friend);
  await contacts(me, [friend]);
  const notes = [];
  for (let i = 0; i < 6; i++) notes.push(await publish(friend, { kind: 1, content: `出入りの確かめ ${i}`, created_at: now() - 600 + i }));
  const root = notes[notes.length - 1];
  await publish(friend, { kind: 1, content: "スレッドの返信", tags: [["e", root.id, "", "root"], ["p", friend.pk]] });
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "出入りの DM"));
  const mine = await publish(me, { kind: 1, content: "自分の投稿", created_at: now() - 300 });
  await publish(friend, {
    kind: 20,
    content: "出入りの Kemuri",
    created_at: now() - 60,
    tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]],
  });
  const page = await open(me);
  const screens = [
    ["/", "FeedScreen", () => visible(page, "出入りの確かめ 5")],
    ["/alerts", "AlertsScreen", async () => true],
    ["/dm", "DmListScreen", () => visible(page, "出入りの DM")],
    [`/dm/${nip19.npubEncode(friend.pk)}`, "DmChatScreen", () => visible(page, "出入りの DM")],
    ["/me", "MenuHome", async () => true],
    [`/user/${nip19.npubEncode(friend.pk)}`, "ProfileView", () => visible(page, "のろしの記録")],
    [`/thread/${root.id}`, "ThreadScreen", () => visible(page, "スレッドの返信")],
    ["kemuri", "StoryScreen", () => visible(page, "出入りの Kemuri")],
  ];
  const report = [];
  let n = 0;
  for (const [to, name, ready] of screens) {
    if (to === "kemuri") {
      // Kemuri はホームの列から開く（URL を直に開くと、列を読み込む前で「消えました」になる）
      await goInApp(page, "/");
      const ring = page.getByLabel(new RegExp(`^${friend.name} の Kemuri`)).first();
      await until(async () => (await ring.count()) > 0, "ホームに Kemuri の輪が出ない", 20_000);
      await ring.click();
    } else {
      await goInApp(page, to);
    }
    await until(ready, `${to} が開かない`, 20_000);
    await sleep(3000);
    await page.evaluate(() => (window.__noroshiRenderTally = {}));
    for (let i = 0; i < 3; i++) {
      await dropConnections();
      await sleep(2500);
    }
    const drop = await page.evaluate(() => window.__noroshiRenderTally ?? {});
    await page.evaluate(() => (window.__noroshiRenderTally = {}));
    // 新着と反応が続く（フォローの人の投稿・自分の投稿へのいいね）
    for (let i = 0; i < 4; i++) {
      n += 1;
      await publish(friend, { kind: 1, content: `続く新着 ${n}` });
      await publish(friend, { kind: 7, content: "+", tags: [["e", root.id], ["p", friend.pk]] });
      await publish(user(`e2e-churn-liker${n}`), { kind: 7, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
      await sleep(900);
    }
    await sleep(1500);
    const flow = await page.evaluate(() => window.__noroshiRenderTally ?? {});
    report.push({ to, name, drop: drop[name] ?? 0, flow: flow[name] ?? 0, dropAll: drop, flowAll: flow });
  }
  for (const r of report) log(`      ${r.name}：出入り ${r.drop} 回・新着 ${r.flow} 回  ${process.env.E2E_TRACE ? JSON.stringify(r.dropAll) + " / " + JSON.stringify(r.flowAll) : ""}`);
  // 画面のいちばん上と、その画面の一覧・見出し（Kemuri の画面は、うしろに隠れたホームが動くので画面だけ）
  const watched = (r) => (r.name === "StoryScreen" ? [r.name] : [r.name, "NoteList", "HomeHeader", "StoriesBar"]);
  const bad = report.flatMap((r) => watched(r).filter((k) => (r.dropAll[k] ?? 0) > 3).map((k) => `${r.name} の ${k} ${r.dropAll[k]} 回`));
  if (bad.length) throw new Error(`リレーの出入り 3 回で、画面ごと描き直した：${bad.join("、")}`);
  return page;
});

test("スクロールの手ざわり：ずっと下から先頭へ戻るときは、近くまで一気に移ってからすべらせる（「先頭へ戻る」・タブの押し直し）", async () => {
  const me = user("e2e-glide-me");
  const friend = user("e2e-glide-friend");
  await profile(friend);
  await contacts(me, [friend]);
  for (let i = 0; i < 60; i++) await note(friend, `すべり ${i} ` + "長めの本文です。".repeat(2 + (i % 3)), 60 * (61 - i));
  const page = await open(me);
  await until(() => visible(page, /^すべり 59/), "投稿が出ない", 15_000);
  // いちばん大きくスクロールしている入れもの（一覧）の位置と、先頭へ戻るあいだの位置の記録
  const watch = () =>
    page.evaluate(() => {
      const box = [...document.querySelectorAll("div")].reduce((a, d) => (d.scrollTop > (a?.scrollTop ?? 0) ? d : a), null);
      const w = window;
      w.__glide = [];
      if (box) box.addEventListener("scroll", () => w.__glide.push(box.scrollTop), { passive: true });
      return box ? box.scrollTop : 0;
    });
  const goDown = async () => {
    await page.mouse.move(195, 500);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, 900);
      await sleep(150);
    }
    await sleep(900);
  };
  const H = await page.evaluate(() => window.innerHeight);
  const check = async (label) => {
    await until(async () => (await topVisible(page, /^すべり \d+/)) === "すべり 59", `${label}で先頭へ戻らない`, 10_000);
    // すべり終わるのを待つ
    await until(async () => (await page.evaluate(() => Math.min(Infinity, ...window.__glide))) <= 1, `${label}：先頭まで戻っていない`, 5_000);
    const seen = await page.evaluate(() => window.__glide);
    if (!seen.length) throw new Error(`${label}：一覧が動いていない`);
    // 最初に届く位置は、先頭から 1 画面ほど（遠くから全部をすべらせていない）
    if (seen[0] > H * 1.6) throw new Error(`${label}：遠くから全部をすべらせている（最初の位置 ${Math.round(seen[0])}・画面 ${H}）`);
  };
  await goDown();
  const far = await watch();
  if (far < H * 3) throw new Error(`下まで読めていない（${Math.round(far)}）`);
  await page.getByLabel("先頭へ戻る", { exact: true }).filter({ visible: true }).first().click();
  await check("「先頭へ戻る」");
  // ホームのタブをもう一度押したときも同じ
  await sleep(800);
  await goDown();
  if ((await watch()) < H * 3) throw new Error("2 回目に下まで読めていない");
  await page.getByRole("tab", { name: "ホーム", exact: true }).filter({ visible: true }).first().click();
  await check("ホームのタブの押し直し");
  return page;
});

test("はらう手ざわり：境目の上で指がふるえても「コトッ」は 1 回だけ・越えてから逆へはじき戻すと閉じない・越えて止めて離すと閉じる", async () => {
  const me = user("e2e-swipefeel-me");
  const author = user("e2e-swipefeel-photo");
  await profile(author);
  const target = await note(author, `写真です ${BASE}/e2e/icon-192.png ${BASE}/e2e/icon-512.png`, 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  const openViewer = async () => {
    await page.getByLabel(/^画像 1\/2/).filter({ visible: true }).first().click();
    await until(() => visible(page, "1/2"), "全画面にならない");
    await sleep(600);
  };
  const vp = page.viewportSize();
  const [x, y0] = [vp.width / 2, vp.height / 2];
  /** 指の道のり（y の差、または [y の差, 待つ ms]）を動かして離す。重いときに動きがまとめられないよう、大事なところは待つ */
  const path = async (ys) => {
    await page.mouse.move(x, y0);
    await page.mouse.down();
    for (const step of ys) {
      const [dy, wait] = Array.isArray(step) ? step : [step, 16];
      await page.mouse.move(x, y0 + dy);
      await sleep(wait);
    }
    await page.mouse.up();
    await sleep(800);
  };
  const steps = (from, to, n) => Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);
  const snaps = () => page.evaluate(() => window.__noroshiFeel.filter((f) => f === "snap").length);
  await openViewer();
  await page.evaluate(() => (window.__noroshiFeel = []));
  // 境目（120）の上で行ったり来たり → ゆっくり戻して離す：閉じない・コトッは 1 回だけ
  // （Web 版の PanResponder は、引き取った位置（最初の 1 歩 ≒ 13px）から数えるので、指はそのぶん先まで動かす）
  await path([...steps(0, 140, 10), [142, 200], [128, 150], [140, 150], [127, 150], [141, 150], ...steps(141, 30, 20), [30, 200]]);
  if (!(await visible(page, "1/2"))) throw new Error("境目より手前まで戻して離したのに閉じた");
  const n = await snaps();
  if (n !== 1) throw new Error(`境目の上でふるえたときの「コトッ」が ${n} 回（1 回だけのはず）`);
  // 境目を大きく越えてから、逆へ速くはじき戻して離す：閉じない（途中で止めて戻せる）
  await path([...steps(0, 200, 10), [200, 150], ...steps(200, 150, 3)]);
  if (!(await visible(page, "1/2"))) throw new Error("逆へはじき戻したのに閉じた");
  // 境目を越えて止めてから離す：閉じる（コトッは越えたときの 1 回だけで、離したときに鳴らし直さない）
  await page.evaluate(() => (window.__noroshiFeel.length = 0));
  await path([...steps(0, 170, 12), [170, 300]]);
  await until(async () => !(await visible(page, "1/2")), "境目を越えて離したのに閉じない", 3000);
  const m = await snaps();
  if (m !== 1) throw new Error(`越えて離したときの「コトッ」が ${m} 回（1 回だけのはず）`);
  return page;
});

test("ホームのタブ：戻ったフィードは前の投稿から描き、1 ページ目を始めから聞き直さない（#111 タブを切り替えると固まる）", async () => {
  // 前はタブを切り替えるたびに前のフィードの投稿を全部捨て、戻ると全員の書き込みリレーに 1 ページ目を聞き直し（ハイライトは 1 つのリレーから
  // 500 件を何日分でも）、届くたびに一覧を描き直していた。戻ったら覚えていた投稿から描き、離れていたあいだの分（since）だけを聞く
  const me = user("e2e-tabs");
  const a = user("e2e-tabs-a");
  await profile(a);
  for (let i = 0; i < 6; i++) await note(a, `タブ切り替え：投稿 ${i}`, 600 + i * 30);
  await contacts(me, [a]);
  const page = await open(me);
  await until(() => visible(page, "タブ切り替え：投稿 0"), "フォローのタイムラインが出ない", 15_000);
  const tab = async (name) => {
    await page.getByRole("tab", { name, exact: true }).click();
    await until(async () => (await page.getByRole("tab", { name, exact: true }).getAttribute("aria-selected")) === "true", `「${name}」のタブが選ばれない`, 5000);
  };
  /** t より後に、a さんの投稿を読みにきた REQ の条件（kinds で、フォロー（リポストも読む）とハイライト（投稿だけ）を分ける） */
  const reqsFor = async (t, kinds) =>
    ((await statsAt(RELAY)).recent ?? [])
      .filter((r) => r.at > t)
      .flatMap((r) => r.filters)
      .filter((f) => Array.isArray(f.authors) && f.authors.includes(a.pk) && Array.isArray(f.kinds) && kinds(f.kinds));
  const followKinds = (k) => k.includes(1) && k.includes(6);
  const highlightKinds = (k) => k.length === 1 && k[0] === 1;
  // ハイライトの読み込みは 1 回に 500 件（Kemuri の写真の読み込みなど、ほかの投稿だけの読み込みと分ける）
  const isHighlights = (f) => f.limit === 500;
  const hour = now() - 3600;

  // ハイライト（はじめて）：この 24 時間より前は聞かない
  let t = Date.now();
  await tab("ハイライト");
  await sleep(1500);
  const first = (await reqsFor(t, highlightKinds)).filter(isHighlights);
  if (first.length === 0) throw new Error("ハイライトを開いても、投稿を読みにこない");
  if (first.some((f) => typeof f.since !== "number" || f.since < now() - 25 * 3600)) throw new Error(`ハイライトが 24 時間より前まで聞いている：${JSON.stringify(first)}`);

  // フォローに戻る：覚えていた投稿がすぐ出て、離れていたあいだの分だけを聞く
  t = Date.now();
  await tab("フォロー");
  await until(() => visible(page, "タブ切り替え：投稿 0"), "フォローに戻ったら、前の投稿が出ない", 5000);
  await sleep(800);
  const back = await reqsFor(t, followKinds);
  if (back.some((f) => typeof f.since !== "number" || f.since < hour)) throw new Error(`フォローに戻ったら、1 ページ目を始めから聞き直した：${JSON.stringify(back)}`);

  // もう一度ハイライト：同じく、離れていたあいだの分だけ
  t = Date.now();
  await tab("ハイライト");
  await sleep(1500);
  const again = (await reqsFor(t, highlightKinds)).filter(isHighlights);
  if (again.some((f) => typeof f.since !== "number" || f.since < hour)) throw new Error(`ハイライトに戻ったら、始めから聞き直した：${JSON.stringify(again)}`);
  return page;
});

test("Tor：オンにしてつながるまでは、リレーに 1 つも REQ を送らず、ホームの札は「Tor を待っています」。つながったら札が青くなり、リレーごとに Tor 経由と出る", async () => {
  const me = user("e2e-tor");
  const before = await reqCount();
  const page = await open(me, { torStub: { status: { enabled: true, phase: "starting", progress: 20, routes: { websocket: true, fetch: true } } } });
  await page.getByTestId("relay-chip-waiting").first().waitFor({ timeout: 10_000 });
  await sleep(3000);
  const waiting = await reqCount();
  if (waiting !== before) throw new Error(`Tor につながる前に、リレーへ REQ を ${waiting - before} 回送った`);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "tor-waiting.png") });
  // 画面の fetch も止まる（外への通信）。同じ場所（このサーバー）は止めない
  const blocked = await page.evaluate(() =>
    fetch("https://example.com/x").then(
      () => "通った",
      (e) => e.name,
    ),
  );
  if (blocked !== "TorBlockedError") throw new Error(`Tor につながる前の fetch が止まらない：${blocked}`);
  const same = await page.evaluate(() => fetch("/").then((r) => r.status, (e) => e.name));
  if (same !== 200) throw new Error(`同じサーバーの読み込みまで止めた：${same}`);
  // つながった：リレーにつなぎ、札が青（Tor）になる
  await page.evaluate(() => window.__noroshiTorStubSet({ phase: "connected", progress: 100 }));
  await page.getByTestId("relay-chip-tor").first().waitFor({ timeout: 10_000 });
  await until(async () => (await reqCount()) > before, "Tor につながったのに、リレーにつながない", 20_000);
  await until(() => visible(page, /\d+\/\d+ リレー/), "札にリレーの数が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "tor-connected.png") });
  await page.getByTestId("relay-chip-tor").first().click();
  await until(() => visible(page, "Tor でつながっています"), "リレーの一覧に Tor のようすが出ない");
  await until(() => visible(page, /Tor 経由/), "リレーの一覧に「Tor 経由」が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "tor-sheet.png") });
  await page.keyboard.press("Escape");
  // Tor が切れた（つないでいる途中に戻った）：また札が待つ形になり、リレーへの接続は閉じて、REQ は増えない
  await page.evaluate(() => window.__noroshiTorStubSet({ phase: "starting", progress: 50 }));
  await page.getByTestId("relay-chip-waiting").first().waitFor({ timeout: 10_000 });
  await sleep(1500);
  const dropped = await reqCount();
  await sleep(3000);
  if ((await reqCount()) !== dropped) throw new Error("Tor が切れたあとも、リレーへ REQ を送り続けた");
  // 設定でオフにする：ふつうの道でつなぎ直す
  await page.goto(`${BASE}/settings?section=tor`);
  await until(() => visible(page, "Tor を使う"), "設定に Tor が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "tor-settings.png") });
  await page.getByRole("switch", { name: /Tor を使う/ }).first().click();
  await until(() => visible(page, "使っていません"), "オフにならない");
  // 読み込み直すと、まねの窓口がはじめの形（オン）に戻るので、アプリの中で移る
  await goInApp(page, "/");
  await page.getByTestId("relay-chip-off").first().waitFor({ timeout: 10_000 });
  await until(async () => (await reqCount()) > dropped, "Tor をオフにしたのに、リレーにつながない", 20_000);
  return page;
});

test("Tor：ブラウザの Web 版では使えないこと（Tor Browser で開くこと）を出し、札はいつもの形", async () => {
  const me = user("e2e-tor-web");
  const page = await open(me);
  await page.getByTestId("relay-chip-off").first().waitFor({ timeout: 10_000 });
  await page.goto(`${BASE}/settings?section=relays`);
  await until(() => visible(page, "Tor"), "リレーのくわしい設定に Tor が出ない");
  await page.goto(`${BASE}/settings?section=tor`);
  await until(() => visible(page, /Tor Browser で Noroshi を開く/), "Web 版で使えないわけが出ない");
  return page;
});

test("はじめての人：鍵を「あとで控える」で始めると、ホームに自己紹介のカード、マイページに控える札が出る。フォロー 0 人のあいだ、おすすめ・ハイライトのタブは出さない", async () => {
  const page = await openFresh();
  await page.getByText("はじめての方：アカウントを作る").filter({ visible: true }).first().click();
  await page.getByLabel("名前", { exact: true }).fill("あとで控える人");
  await page.getByText("鍵を作る").click();
  await page.getByLabel("鍵を暗号化するパスワード").fill("e2e-password-123");
  await page.getByLabel("パスワードをもう一度").fill("e2e-password-123");
  await page.getByRole("button", { name: /^あとで控える/ }).click();
  await until(() => visible(page, "自己紹介をしてみよう"), "作ったばかりのホームに、自己紹介のカードが出ない", 15_000);
  for (const tab of ["おすすめ", "ハイライト"]) {
    if ((await page.getByRole("tab", { name: tab, exact: true }).filter({ visible: true }).count()) > 0) throw new Error(`フォロー 0 人なのに「${tab}」のタブがある`);
  }
  // 自己紹介のカードは閉じられる
  await page.getByLabel("自己紹介のカードを閉じる").filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "自己紹介をしてみよう")), "自己紹介のカードが閉じない");
  await goInApp(page, "/profile");
  await until(() => visible(page, "鍵をまだ控えていません"), "マイページに、控えていない印が出ない", 10_000);
  await page.getByLabel("鍵をまだ控えていません。控える").filter({ visible: true }).first().click();
  await until(() => visible(page, /秘密鍵を控える/), "控える札を押しても、アカウントの設定が開かない");
  return page;
});

test("かんたん表示：オンのあいだ、メニューはよく使う機能だけ。さがすと奥の機能も出て、「すべて出す」で全部並ぶ。設定で切り替えられる", async () => {
  const me = user("e2e-simple-me");
  await profile(me);
  const page = await open(me, { prefs: { simpleMode: "on" } });
  await goInApp(page, "/me");
  await until(() => visible(page, "ブックマーク"), "メニューにブックマークが出ない", 10_000);
  if (await visible(page, "足あと")) throw new Error("かんたん表示なのに、メニューに足あとがある");
  await page.getByLabel("すべての機能を出す").filter({ visible: true }).first().click();
  await until(() => visible(page, "足あと"), "「すべて出す」を押しても、足あとが出ない");
  // 設定：かんたん表示を「いつも」に戻すと、また絞る
  await goInApp(page, "/settings?section=look");
  await until(() => visible(page, "かんたん表示"), "設定にかんたん表示が出ない");
  await page.getByRole("radio", { name: "かんたん表示：いつも" }).filter({ visible: true }).first().click();
  await goInApp(page, "/me");
  await until(async () => (await visible(page, "ブックマーク")) && !(await visible(page, "足あと")), "「いつも」にしても、メニューが絞られない");
  return page;
});

// ↑ ここより上に足す（遊び機能の確認）

async function main() {
  if (!process.argv.includes("--no-build") || !fs.existsSync(DIST)) await build();
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  relayProc = await startRelay();
  const authRelayProc = await startRelay(AUTH_RELAY_PORT, { AUTH: "1" });
  const slowAuthRelayProc = await startRelay(SLOW_AUTH_RELAY_PORT, { AUTH: "1", LATENCY: "400" });
  const membersRelayProc = await startRelay(MEMBERS_RELAY_PORT, { AUTH: "1", AUTH_REJECT: "1", AUTH_ON_REQ: "1" });
  // 何も返さないリレー
  const silentRelay = new WebSocketServer({ port: SILENT_RELAY_PORT });
  silentRelay.on("connection", (ws) => ws.on("message", () => {}));
  await openSocket();
  // 声の投稿の確認のため、作りもののマイクを使う（許可も自動で出す）
  // CHROMIUM_PATH：Playwright の入れたものとは別のブラウザで確かめるとき（作業環境に入っている Chromium など）
  browser = await chromium.launch({
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
  let failed = 0;
  let reached = !from;
  for (const t of tests) {
    if (!reached && from && t.name.includes(from)) reached = true;
    if (!reached) continue;
    if (only && !only.split("|").some((o) => t.name.includes(o))) continue;
    const started = Date.now();
    let page;
    try {
      page = await t.fn();
      const errors = page?.errors ?? [];
      if (errors.length > 0) throw new Error(`画面でエラー：${errors[0]}`);
      log(`  ✓ ${t.name}（${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
    } catch (e) {
      failed += 1;
      log(`  ✗ ${t.name}\n      ${e instanceof Error ? e.message : e}`);
    } finally {
      // 最後の画面を残しておく（失敗したときの手がかり）
      for (const ctx of browser.contexts()) {
        for (const p of ctx.pages()) await p.screenshot({ path: path.join(OUT, `${tests.indexOf(t) + 1}.png`) }).catch(() => {});
        await ctx.close();
      }
    }
  }
  await browser.close();
  socket.close();
  relayProc.kill();
  authRelayProc.kill();
  slowAuthRelayProc.kill();
  membersRelayProc.kill();
  silentRelay.close();
  server.close();
  log(failed === 0 ? "\nすべて通りました" : `\n${failed} 件が通りませんでした（画面は .e2e-out/ に）`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
