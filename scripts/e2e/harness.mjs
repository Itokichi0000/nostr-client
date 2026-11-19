// e2e（npm run e2e）の共通の道具：Web 版を作って配る・テスト用リレーを立てる・テスト用の人と書き込み・ブラウザを開く・待つ。
// 確かめそのものは tests/*.mjs（test() で登録する）。流すのは run.mjs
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
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, nip04, nip19, nip44, nip59 } from "nostr-tools";
import WebSocket, { WebSocketServer } from "ws";

import { fakeBolt11 } from "../fake-bolt11.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DIST = path.join(ROOT, ".e2e-dist");
export const OUT = path.join(ROOT, ".e2e-out");
/** E2E_PORT_OFFSET=100 などで、ポートをまとめてずらす（同じパソコンで 2 つの確認を同時に動かすとき） */
export const PORT_OFFSET = Number(process.env.E2E_PORT_OFFSET ?? 0) || 0;
export const RELAY_PORT = 7781 + PORT_OFFSET;
export const WEB_PORT = 8781 + PORT_OFFSET;
export const RELAY = `ws://localhost:${RELAY_PORT}`;
/** 認証（NIP-42）が要る DM 用リレーのまね（AUTH=1 のテスト用リレー） */
export const AUTH_RELAY_PORT = 7782 + PORT_OFFSET;
export const AUTH_RELAY = `ws://localhost:${AUTH_RELAY_PORT}`;
/** 認証が要り、返事が遅いリレー（遠い公開リレーの DM 用リレーのまね。LATENCY=400） */
export const SLOW_AUTH_RELAY_PORT = 7787 + PORT_OFFSET;
export const SLOW_AUTH_RELAY = `ws://localhost:${SLOW_AUTH_RELAY_PORT}`;
/** 認証を必ず断り、断った REQ のたびに AUTH を送り直すリレー（会員だけの DM 用リレーのまね。AUTH_REJECT=1・AUTH_ON_REQ=1） */
export const MEMBERS_RELAY_PORT = 7788 + PORT_OFFSET;
export const MEMBERS_RELAY = `ws://localhost:${MEMBERS_RELAY_PORT}`;
/** だれも待っていないリレー（届かない DM 用リレーのまね） */
export const DEAD_RELAY = `ws://localhost:${7799 + PORT_OFFSET}`;
/** つながるけれど何も返さないリレー（公開リレーによくある、返事の遅いリレーのまね） */
export const SILENT_RELAY_PORT = 7786 + PORT_OFFSET;
export const SILENT_RELAY = `ws://localhost:${SILENT_RELAY_PORT}`;
export const BASE = `http://localhost:${WEB_PORT}`;
export const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
/** --from=名前の一部：その確認から後だけを流す（途中で止まった全体の確認の続きを流すとき） */
export const from = process.argv.find((a) => a.startsWith("--from="))?.slice(7);

/** ラジオたいそう皆勤賞の公式アカウント（自動の確認だけの決まった鍵。Web 版を作るときに渡す） */
export const TAISO_OFFICIAL = (() => {
  const sk = hexToBytes("7a".repeat(32));
  return { name: "公式", sk, pk: getPublicKey(sk) };
})();

export const log = (...a) => console.log(...a);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const now = () => Math.floor(Date.now() / 1000);

// ─── 準備：Web 版を作る・配る、テスト用リレーを立てる ────────────────

export function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"] });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} が失敗しました（${code}）`))));
  });
}

export async function build() {
  log("Web 版を作っています（テスト用リレーにだけつなぐ設定）…");
  await run("npx", ["expo", "export", "--platform", "web", "--output-dir", DIST, "--clear"], {
    EXPO_PUBLIC_RELAY_MODE: "dev",
    EXPO_PUBLIC_DEV_RELAY_URL: RELAY,
    // ラジオたいそう皆勤賞の公式アカウント（自動の確認だけの決まった鍵）
    EXPO_PUBLIC_TAISO_OFFICIAL: TAISO_OFFICIAL.pk,
  });
}

/**
 * 公開している Web 版と同じヘッダー（vercel.json の "/(.*)" の分：CSP など）。
 * 付けずに確かめていたので、CSP が eval を禁じて画面が止まるのに気づけなかった
 */
export const VERCEL_HEADERS = Object.fromEntries(
  JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"))
    .headers.filter((h) => h.source === "/(.*)")
    .flatMap((h) => h.headers.map((x) => [x.key, x.value]))
    // https のときだけ意味があるもの（localhost で付けると、ブラウザが http を https に読みかえることがある）
    .filter(([key]) => key !== "Strict-Transport-Security"),
);

/** Blossom のまねに置いたもの（sha256 → 中身） */
export const blobs = new Map();
/** Blossom のまねに届いた認可（kind 24242）を書いた人（置いた順） */
export const blobUploaders = [];
/** Blossom のまねに届いた認可（kind 24242）の id（置いた順。何枚かを 1 回の署名で置いたかを見る） */
export const blobAuthIds = [];
/** Blossom のまねが返事を遅らせる時間（置いている途中に投稿する確かめ） */
export let blossomDelayMs = 0;

/** dist を配る（vercel.json と同じく、ファイルがない URL は index.html。ヘッダーも同じものを付ける） */
export function serve() {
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

export async function startRelay(port = RELAY_PORT, env = {}) {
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

export let socket;
export let relayProc;
export async function openSocket() {
  socket = new WebSocket(RELAY);
  await new Promise((r) => socket.on("open", r));
}
/** テスト用リレーを止めて、少ししてから立て直す（中身は空に戻る） */
export async function restartRelay(downMs = 1500) {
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
export async function reconnected(page) {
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
export function user(name) {
  const sk = generateSecretKey();
  return { name, sk, pk: getPublicKey(sk) };
}
export async function publish(u, template) {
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
export async function query(filter) {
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
export async function blackhole() {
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
/** 認証の要るテスト用リレーが、認証がないので断った REQ の合計 */
export async function refusedReqsAt(url) {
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
export async function sendRaw(event) {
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
export async function withAuth(u, fn) {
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
export function forge(u, template) {
  const event = { created_at: now(), content: "", tags: [], ...template, pubkey: u.pk };
  event.id = getEventHash(event);
  event.sig = finalizeEvent({ kind: 1, created_at: now(), content: "x", tags: [] }, generateSecretKey()).sig;
  return event;
}
/** DM を受け取るリレー（kind 10050）を出す */
export const dmRelays = (u, urls) => publish(u, { kind: 10050, tags: urls.map((r) => ["relay", r]) });
export const profile = (u) => publish(u, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: u.name }) });
export const contacts = (u, people) => publish(u, { kind: 3, tags: people.map((p) => ["p", p.pk]) });
export const note = (u, content, ago = 0) => publish(u, { kind: 1, created_at: now() - ago, content });

// ─── ブラウザ ──────────────────────────────────────────────

export let browser;

/** u の鍵をブラウザ拡張（NIP-07）として渡したブラウザで、ログインまで済ませる */
/**
 * リモート署名（NIP-46）の署名アプリのまね。テスト用リレーで kind 24133 の頼みを受け、u の鍵で答える。
 * reconnect() でつなぎ直す（BLACKHOLE で黙らされたあと）。asks に届いた頼みを残す
 */
export function fakeBunker(u, { signWith } = {}) {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  // silent：受け取っても答えない頼み（署名アプリが黙っているまね）。authUrl：connect の前に承認のページ（auth_url）を求める
  // delay：その種類の頼みに返事をするまでの時間（署名アプリが遅いまね。Clave は通知で起きて署名するので数秒かかる）
  const b = { pk, asks: [], ws: null, secret: null, silent: new Set(), authUrl: null, delay: new Map() };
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
export function fakeWallet() {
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
export async function goInApp(page, to) {
  await page.evaluate((u) => {
    history.pushState({}, "", u);
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }, to);
}

/** 払える請求書（preimage を知っている）。返すのは [請求書, preimage の 16 進数] */
export function payableInvoice(sats) {
  const preimage = generateSecretKey();
  return [fakeBolt11(sats, now(), sha256(preimage)), bytesToHex(preimage)];
}

// locale：ブラウザの言葉（navigator.language）。画面の言葉は「端末に合わせる」が初期値なので、ふだんは日本語で確かめる。
// 英語の画面を確かめるときは locale: "en-US"（または prefs: { language: "en" }）
// reducedMotion: "reduce"：端末の「視差効果を減らす」がオンのブラウザにする
// play：はじめからオンにしておく遊び機能（{ 機能の id: true }。noroshi.play.v1 に入れる）。playOpts：機能ごとの細かい設定（noroshi.play.opts.v1）
export async function open(u, { width = 390, height = 844, prefs, clock = false, locale = "ja-JP", reducedMotion, play, playOpts } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale, ...(reducedMotion ? { reducedMotion } : {}) });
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
      // 画面ごとの見た目（theme/uiStyle.ts）：前からの確かめは、着せ替えの飾りのある形（デザインに合わせる）で動かす。
      // はじめの値（シンプル）の確かめは、prefs に uiStyle を渡す（「画面ごとの見た目：…」）
      const design = { homeTop: "design", tabBar: "design", post: "design", actions: "design", dm: "design", alerts: "design" };
      if (!localStorage.getItem("sats-os-nostr.prefs")) localStorage.setItem("sats-os-nostr.prefs", JSON.stringify({ state: { undoSend: false, uiStyle: design, ...(p ?? {}) }, version: 1 }));
      // E2E_MARMOT_LOG=2：アプリの中の marmot-ts の記録も出す（E2E_CONSOLE=kind-445 と一緒に使う）
      if (p?.__marmotDebug) localStorage.setItem("debug", "marmot-ts:group-crypto");
      // 利用規約には同意したことにする（lib/terms.ts の TERMS_VERSION。同意の画面は「はじめて開くと」の確認で見る）
      if (!localStorage.getItem("noroshi.terms")) localStorage.setItem("noroshi.terms", "1");
      const c = (m) => (...a) => window.__nip07(m, a);
      window.nostr = { getPublicKey: c("getPublicKey"), signEvent: c("signEvent"), nip04: { encrypt: c("nip04.encrypt"), decrypt: c("nip04.decrypt") }, nip44: { encrypt: c("nip44.encrypt"), decrypt: c("nip44.decrypt") } };
    },
    [process.env.E2E_MARMOT_LOG === "2" ? { ...(prefs ?? {}), __marmotDebug: true } : (prefs ?? null), play ?? null, playOpts ?? null],
  );
  const page = await ctx.newPage();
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
  return page;
}

/** ブラウザ拡張なしで、ログイン画面を開く。terms: false で、利用規約にまだ同意していない端末にする */
export async function openFresh({ width = 390, height = 844, terms = true, locale = "ja-JP", prefs } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale });
  // prefs：はじめから入れておく設定（足あと・「見ました」のように、はじめはオフのものを確かめるとき）
  if (prefs) await ctx.addInitScript((p) => localStorage.getItem("sats-os-nostr.prefs") || localStorage.setItem("sats-os-nostr.prefs", JSON.stringify({ state: p, version: 1 })), prefs);
  if (terms) await ctx.addInitScript(() => localStorage.getItem("noroshi.terms") || localStorage.setItem("noroshi.terms", "1"));
  const page = await ctx.newPage();
  page.errors = [];
  page.dialogs = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
  if (process.env.E2E_CONSOLE) page.on("console", (m) => m.text().includes(process.env.E2E_CONSOLE) && log(`      [console] ${m.text()}`));
  await page.goto(BASE);
  return page;
}

/** ログイン画面（またはアカウントを追加）の「新しく作る」で作る。返すのは作った人の公開鍵 */
export async function createAccount(page, name, password) {
  // 上の「はじめての方：アカウントを作る」から入る（押したら、下にある「新しく作る」まで送られて見える）
  await page.getByText("はじめての方：アカウントを作る").filter({ visible: true }).first().click();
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
  await page.getByRole("checkbox", { name: "nsec を安全な場所に控えました" }).click();
  await page.getByRole("button", { name: "このアカウントで始める" }).click();
  return nip19.decode(npub.trim()).data;
}

/** 投稿画面の道具を押す（スマホの幅では「そのほかの道具」の中にあるものは、それを開いてから） */
/** 投稿画面の「そのほか」（投稿の設定の一覧）を開く（もう開いていれば何もしない） */
export async function openComposeMore(page) {
  if (await visible(page, "投稿のそのほか")) return;
  await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
  await until(() => visible(page, "投稿のそのほか"), "投稿画面の「そのほか」が開かない", 5000);
}

export async function composeTool(page, label) {
  const direct = page.getByRole("button", { name: label, exact: true }).filter({ visible: true });
  if ((await direct.count()) === 0) await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
  await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).first().click();
}

/** 条件が満たされるまで待つ */
export async function until(check, label, ms = 10_000) {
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
export const visible = async (page, text) => (await page.getByText(text).filter({ visible: true }).count().catch(() => 0)) > 0;

// ─── テストの登録（tests/*.mjs が test() で足す。並びの順に流れる） ───────────

export const tests = [];
export const test = (name, fn) => tests.push({ name, fn });

/**
 * 時刻を決めた封筒（kind 1059）を作る。nostr-tools の wrapEvent は封筒の時刻をランダムにずらすので、
 * 「新しい 500 件より前」を確かめるときはこちらで時刻を決める
 */
export function wrapAt(sender, recipientPk, content, rumorAt, wrapCreatedAt) {
  const rumor = nip59.createRumor({ kind: 14, created_at: rumorAt, content, tags: [["p", recipientPk]] }, sender.sk);
  const seal = nip59.createSeal(rumor, sender.sk, recipientPk);
  const rk = generateSecretKey();
  const ck = nip44.getConversationKey(rk, recipientPk);
  return finalizeEvent({ kind: 1059, created_at: wrapCreatedAt, tags: [["p", recipientPk]], content: nip44.encrypt(JSON.stringify(seal), ck) }, rk);
}

/** 封筒を開いて中身（rumor）を読む（開けなければ null） */
export const unwrapOr = (w, sk) => {
  try {
    return nip59.unwrapEvent(w, sk);
  } catch {
    return null;
  }
};
/** u 宛ての封筒のうち、条件に合う中身 */
export async function rumorsFor(u, pred) {
  return (await query({ kinds: [1059], "#p": [u.pk] })).map((w) => unwrapOr(w, u.sk)).filter((r) => r && pred(r));
}

/** ほかのアプリ（Amethyst など）と同じ形の、暗号化したファイルの DM（kind 15）を作る。鍵 32 バイト・nonce 16 バイト */
export function fileWrap(sender, recipientPk, plain, mime, { badHash = false } = {}) {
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

/** SHOT=フォルダ のとき、画面を撮って残す（見た目を確かめるとき） */
export const shotIf = (page, name) => (process.env.SHOT ? page.screenshot({ path: path.join(process.env.SHOT, `${name}.png`) }) : null);


/** 自分のいちばん新しい置き換え型のイベント（テスト用リレーから） */
export async function latestOwn(u, kind) {
  return (await query({ kinds: [kind], authors: [u.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
}
/** 投稿の「⋯」→（必要なら「そのほか…」）→ 項目 */
export async function noteMenuItem(page, label, more = false) {
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  if (more) await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText(label, { exact: true }).filter({ visible: true }).first().click();
}


/** 落書きの紙の位置（下から出てくる動きが終わって、止まるまで待つ） */
export async function doodlePaper(page) {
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
export async function doodleStroke(page, box, from, to) {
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
export const countPixels = (page, src, picks) =>
  page.evaluate(
    async ({ src, picks }) => {
      const bmp = await createImageBitmap(await (await fetch(src)).blob());
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(bmp, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const out = { width: c.width, height: c.height, total: c.width * c.height };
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
    { src, picks },
  );

/** imeta タグの値を名前で引く */
export const imetaOf = (ev) => {
  const tag = ev.tags.find((t) => t[0] === "imeta") ?? [];
  return Object.fromEntries(tag.slice(1).map((v) => [v.slice(0, v.indexOf(" ")), v.slice(v.indexOf(" ") + 1)]));
};


/**
 * Lightning アドレス（LNURL）のサーバーのまね。https://<domain>/.well-known/lnurlp/<名前> と請求書の取り先を page.route で答える。
 * provider：受領に署名する鍵（nostrPubkey）。invoices に、出した請求書・preimage・受け取った Zap のリクエストを残す
 */
export async function lnurlMock(page, { domain, provider }) {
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
      const request = JSON.parse(url.searchParams.get("nostr") ?? "null");
      const [pr, preimage] = payableInvoice(msat / 1000);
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

/** lud16 を書いたプロフィール */
export const lnProfile = (u, lud16) => publish(u, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: u.name, lud16 }) });


/** ほかのポートのテスト用リレー（あとから立てる・止める） */
export const EXTRA_RELAY = (n) => `ws://localhost:${7790 + n + PORT_OFFSET}`;
export const portOf = (url) => Number(url.split(":").at(-1));
/** テスト用リレーに 1 つ送る・読む・数を聞く（このテストの接続から。CONFIG を送った接続ではない） */
export async function relayCall(url, msg, pick) {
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
export const statsAt = (url) => relayCall(url, ["STATS", { recent: true }], (m) => (m[0] === "STATS" ? m[1] : undefined));

/**
 * ふだんのリレー（RELAY）が t より後に受け取った REQ のうち、「購読の作り直し」に見えるものの数。
 * 自分の一覧（authors が自分だけ）・id での取り寄せ・プロフィール（kind 0）の取り寄せは、開いてから決まった間で読みにいく
 * ものなので数えない（つなぎ直しの確かめで、たまたま同じ時間に重なると数がぶれていた）
 */
export async function resubscribedSince(t, me) {
  const oneOff = (f) =>
    (Array.isArray(f.ids) && f.ids.length > 0) ||
    (Array.isArray(f.authors) && f.authors.length === 1 && f.authors[0] === me && !Object.keys(f).some((k) => k.startsWith("#"))) ||
    (Array.isArray(f.kinds) && f.kinds.length === 1 && f.kinds[0] === 0);
  const recent = (await statsAt(RELAY)).recent ?? [];
  const hits = recent.filter((r) => r.at > t && !r.filters.every(oneOff));
  if (process.env.E2E_TRACE) for (const r of hits) log(`      作り直しに見えた REQ：${JSON.stringify(r.filters).slice(0, 200)}`);
  return hits.length;
}
export const sendAt = (url, event) => relayCall(url, ["EVENT", event], (m) => (m[0] === "OK" && m[1] === event.id ? m[2] : undefined));
export const queryAt = (url, filter) => {
  const got = [];
  return relayCall(url, ["REQ", "q", filter], (m) => {
    if (m[0] === "EVENT") got.push(m[2]);
    return m[0] === "EOSE" ? got : undefined;
  });
};
/** いちばん上のテスト用リレーのふるまいを変える（null で戻す）。送ったこのテストの接続には効かない */
export async function configRelay(cfg) {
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


/** 投稿画面の本文の欄（返信・新しい投稿とも、いちばん上の textarea） */
export const composeBox = (page) => page.getByLabel(/^(返信|投稿)の本文$/).filter({ visible: true }).first();


/** 遊び機能をオンにして開き直す（設定は端末ごとの置き場 noroshi.play.v1） */
export async function turnOnPlay(page, on) {
  await page.evaluate((v) => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: v, fxOff: false, modes: {} }, version: 1 })), on);
  await page.goto(BASE);
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
}


/**
 * 始まった CSS のアニメーション（Flair.web.tsx・Enter.web.tsx）を記録する。短い動きも取りこぼさないよう、始まった瞬間に
 * キーフレームの中身・長さ・遅れ・中の文字を控える。開き直すと消えるので、画面は goInApp で移る
 */
export async function watchAnims(page) {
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
export const anims = (page) => page.evaluate(() => window.__anims ?? []);

// ブラウザの Translator API は、ある Chromium とない Chromium がある（作業環境の Chromium にはある）。
// どちらでも同じになるよう、テストの中でまねに差し替える（stub：訳す・null：ないことにする）
export async function stubTranslator(page, stub) {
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

// 札は投稿画面の「投稿の設定」の並び（components/compose/play）、表示は本文のまわり（components/note/play）

/** 投稿画面を開いて本文を入れる（開き直さない。window に置いた記録を残すため） */
export async function post1Compose(page, text) {
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill(text);
}
/** 投稿の設定の札を押す */
export const post1Chip = async (page, label) => (await openComposeMore(page), page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).first().click());
export const post1Send = (page) => page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
/** 自分の kind 1 のうち、本文がこれのもの（リレーに届くまで待つ） */
export async function post1Sent(me, content, label) {
  let ev;
  await until(async () => !!(ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === content)), label, 20_000);
  return ev;
}

/** ホームの上の、表示モードの札を押す */
export async function pickViewMode(page, name) {
  const radio = page.getByRole("radio", { name: `表示モード：${name}` }).filter({ visible: true }).first();
  await radio.waitFor({ timeout: 15_000 });
  await radio.click();
  await until(async () => (await radio.getAttribute("aria-checked")) === "true", `表示モードの札「${name}」を押しても選ばれない`);
}

// ↑ ここより上に足す（遊び機能の確認）

export async function main() {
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

/** 写真の置き場のまね（Blossom）が返事を遅らせる時間（テストから変える） */
export function setBlossomDelay(ms) {
  blossomDelayMs = ms;
}
