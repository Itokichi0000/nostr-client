// Web 版を、テスト用のリレーとブラウザで自動で動かして確かめる（直したあとに壊れていないかを見る）。
//
//   npm run e2e              … Web 版を作り直してから確かめる
//   npm run e2e -- --no-build … 前に作ったもの（.e2e-dist）で確かめる
//
// はじめてのときだけ、ブラウザを入れる：npx playwright install chromium
// 公開リレーにはつながない（テスト用のリレーだけ）。ブラウザ拡張（NIP-07）は、テストの中で作った鍵で代わりをする
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, nip04, nip17, nip19, nip44, nip59 } from "nostr-tools";
import WebSocket from "ws";

import { fakeBolt11 } from "../fake-bolt11.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, ".e2e-dist");
const OUT = path.join(ROOT, ".e2e-out");
const RELAY_PORT = 7781;
const WEB_PORT = 8781;
const RELAY = `ws://localhost:${RELAY_PORT}`;
/** 認証（NIP-42）が要る DM 用リレーのまね（AUTH=1 のテスト用リレー） */
const AUTH_RELAY_PORT = 7782;
const AUTH_RELAY = `ws://localhost:${AUTH_RELAY_PORT}`;
/** だれも待っていないリレー（届かない DM 用リレーのまね） */
const DEAD_RELAY = "ws://localhost:7799";
const BASE = `http://localhost:${WEB_PORT}`;
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);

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

/** 1 秒の「ピー」の WAV（声ののろしの再生を確かめる） */
function beepWav(seconds = 1, rate = 8000) {
  const n = seconds * rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2);
  return buf;
}
const BEEP = beepWav();
/** テスト用の Blossom（PUT /upload で受け取り、/<sha256>.<拡張子> で配る） */
const blobs = new Map();

/** dist を配る（vercel.json と同じく、ファイルがない URL は index.html） */
function serve() {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ttf": "font/ttf", ".wav": "audio/wav", ".json": "application/json" };
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, BASE).pathname);
    if (pathname === "/e2e-audio/beep.wav") {
      res.writeHead(200, { "content-type": "audio/wav", "content-length": BEEP.length });
      res.end(BEEP);
      return;
    }
    if (req.method === "PUT" && pathname === "/upload") {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        const hash = crypto.createHash("sha256").update(body).digest("hex");
        blobs.set(hash, { body, type: req.headers["content-type"] ?? "application/octet-stream" });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ sha256: hash, size: body.length, type: req.headers["content-type"] }));
      });
      return;
    }
    const blob = blobs.get(pathname.slice(1).split(".")[0]);
    if (blob) {
      res.writeHead(200, { "content-type": blob.type, "content-length": blob.body.length });
      res.end(blob.body);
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
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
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
        await page.getByText("0/1 リレー").filter({ visible: true }).first().click();
        await page.getByText("切れているリレーをつなぎ直す").click();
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

// ─── ブラウザ ──────────────────────────────────────────────

let browser;

/** u の鍵をブラウザ拡張（NIP-07）として渡したブラウザで、ログインまで済ませる */
async function open(u, { width = 390, height = 844, prefs, beforeGoto } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.exposeFunction("__nip07", async (m, a) => {
    if (m === "getPublicKey") return u.pk;
    if (m === "signEvent") return finalizeEvent(a[0], u.sk);
    if (m === "nip04.encrypt") return nip04.encrypt(u.sk, a[0], a[1]);
    if (m === "nip04.decrypt") return nip04.decrypt(u.sk, a[0], a[1]);
    const ck = nip44.getConversationKey(u.sk, a[0]);
    return m === "nip44.encrypt" ? nip44.encrypt(a[1], ck) : nip44.decrypt(a[1], ck);
  });
  await ctx.addInitScript(
    ([p]) => {
      if (p && !localStorage.getItem("sats-os-nostr.prefs")) localStorage.setItem("sats-os-nostr.prefs", JSON.stringify({ state: p, version: 1 }));
      const c = (m) => (...a) => window.__nip07(m, a);
      window.nostr = { getPublicKey: c("getPublicKey"), signEvent: c("signEvent"), nip04: { encrypt: c("nip04.encrypt"), decrypt: c("nip04.decrypt") }, nip44: { encrypt: c("nip44.encrypt"), decrypt: c("nip44.decrypt") } };
    },
    [prefs ?? null],
  );
  const page = await ctx.newPage();
  page.errors = [];
  page.dialogs = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
  if (beforeGoto) await beforeGoto(page);
  await page.goto(BASE);
  await page.getByText("拡張機能でログイン").click();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  return page;
}

/** ブラウザ拡張なしで、ログイン画面を開く */
async function openFresh({ width = 390, height = 844 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  page.errors = [];
  page.dialogs = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
  await page.goto(BASE);
  return page;
}

/** ログイン画面（またはアカウントを追加）の「新しく作る」で作る。返すのは作った人の公開鍵 */
async function createAccount(page, name, password) {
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
/** 途中の画面を残す（.e2e-out/<名前>.png。見た目を確かめるとき用） */
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
/** 画面に見えているか（前の画面が裏に残っていても、見えているものだけを数える） */
const visible = async (page, text) => (await page.getByText(text).filter({ visible: true }).count().catch(() => 0)) > 0;

// ─── テスト ───────────────────────────────────────────────

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("ログインして、再読み込みしてもログインが残る", async () => {
  const me = user("e2e-login");
  const page = await open(me);
  await page.reload();
  await until(() => visible(page, "フォロー"), "ホームが出ない");
  if (await visible(page, "拡張機能でログイン")) throw new Error("再読み込みでログインが消えた");
  return page;
});

test("投稿して、メニューから削除できる（確認が出る）", async () => {
  const me = user("e2e-post");
  const page = await open(me);
  const text = `自動の確認 ${Date.now()}`;
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill(text);
  await page.getByText("のろしを上げる").last().click();
  await page.goto(`${BASE}/me`);
  await until(() => visible(page, text), "投稿がマイページに出ない");
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("この投稿を削除").click();
  await until(async () => !(await visible(page, text)), "削除しても消えない");
  if (!page.dialogs.some((d) => d.includes("投稿を削除しますか"))) throw new Error("削除の確認が出なかった");
  return page;
});

test("返信すると、返信の数が 1 になる（2 にならない）", async () => {
  const me = user("e2e-reply");
  const author = user("e2e-author");
  await profile(author);
  const target = await note(author, "返信してください", 60);
  const page = await open(me);
  await page.goto(`${BASE}/compose?reply=${target.id}`);
  await page.locator("textarea").first().fill("返信です");
  await page.getByText("返信する").last().click();
  await sleep(1500);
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
  await page.mouse.wheel(0, -5000);
  await until(() => visible(page, "これからフォローする人の投稿"), "新しくフォローした人の投稿が加わらない", 12_000);
  return page;
});

test("Zap を受け取ると、空に花火と札が出る", async () => {
  const me = user("e2e-zap");
  const fan = user("e2e-fan");
  await profile(fan);
  const mine = await note(me, "Zap してね", 120);
  const page = await open(me);
  await sleep(2500);
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "", tags: [["p", me.pk], ["e", mine.id], ["amount", "2100000"]] }, fan.sk);
  await publish(fan, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(2100)], ["description", JSON.stringify(request)]] });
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
  await page.goto(`${BASE}/me`);
  await until(() => visible(page, "共有してみる"), "投稿が出ない");
  await page.getByLabel("その他の操作").first().click();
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
  await page.getByText("のろしを上げる", { exact: true }).filter({ visible: true }).last().click();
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
  await page.getByText("のろしを上げる", { exact: true }).filter({ visible: true }).last().click();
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

test("ミュートした人のプロフィールでは投稿を隠し、「表示する」で見られる", async () => {
  const me = user("e2e-muter");
  const other = user("e2e-noisy");
  await profile(other);
  await note(other, "うるさい投稿", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, "うるさい投稿"), "投稿が出ない");
  await page.getByText("ミュート", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ミュート中なので投稿を隠しています"), "ミュートしても投稿が見えたまま");
  await page.getByText("表示する", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "うるさい投稿"), "「表示する」で投稿が出ない");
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

test("♥ を 1 回押すといいね、もう一度押すと取り消し（確認や絵文字の画面を出さない）", async () => {
  const me = user("e2e-liker");
  const author = user("e2e-liked");
  await profile(author);
  const target = await note(author, "いいねしてね", 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "いいねしてね"), "投稿が出ない");
  await page.getByLabel(/^いいね \d+件。押すといいね/).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).some((e) => e.content === "+"), "1 回でいいねが送られない");
  if (await visible(page, "リアクション")) throw new Error("いいねで絵文字の画面が開いた");
  await page.getByLabel(/いいね済み。押すと取り消し/).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).length > 0, "もう一度押しても取り消されない");
  return page;
});

/** 画面の (x, y) から dx だけ横に引く（指で引いたときのように、少しずつ動かす） */
async function drag(page, x, y, dx) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(x + (dx * i) / 12, y + i * 0.3);
    await sleep(16);
  }
  await page.mouse.up();
}

test("タイムライン：ダブルタップでいいね、左へスワイプでいいね、右へスワイプで返信", async () => {
  const me = user("e2e-gesture");
  const author = user("e2e-gesture-a");
  await profile(author);
  await contacts(me, [author]);
  const a = await note(author, "ダブルタップしてね", 120);
  const b = await note(author, "スワイプしてね", 60);
  const page = await open(me);
  await until(() => visible(page, "スワイプしてね"), "フォローの人の投稿が出ない");

  // ダブルタップ：狼煙が上がっていいねが送られ、スレッドは開かない
  await page.getByText("ダブルタップしてね").filter({ visible: true }).first().dblclick();
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [a.id] })).length > 0, "ダブルタップでいいねが送られない");
  await sleep(500);
  if (page.url().includes("/thread/")) throw new Error("ダブルタップでスレッドが開いた");
  // 1 回だけ押したら、少し待ってスレッドが開く
  await page.getByText("ダブルタップしてね").filter({ visible: true }).first().click();
  await until(() => page.url().includes(`/thread/${a.id}`), "1 回押してもスレッドが開かない");
  await page.goBack();
  await until(() => visible(page, "スワイプしてね"), "ホームに戻れない");

  // 左へスワイプ：いいね
  const box = await page.getByText("スワイプしてね").filter({ visible: true }).first().boundingBox();
  await drag(page, box.x + box.width / 2 + 60, box.y + box.height / 2, -150);
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [b.id] })).length > 0, "左へスワイプしてもいいねが送られない");
  if (page.url().includes("/thread/")) throw new Error("スワイプでスレッドが開いた");
  // 引いている途中の見た目
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width / 2 - 60 + i * 12, box.y + box.height / 2);
  await shot(page, "swipe-reply");
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2);
  await page.mouse.up();
  await sleep(500);
  // 右へスワイプ：返信の画面
  await drag(page, box.x + box.width / 2 - 60, box.y + box.height / 2, 150);
  await until(() => page.url().includes("/compose"), "右へスワイプしても返信の画面が開かない");
  return page;
});

test("スレッド：返信を開くと上に流れ（根・返信先）、下に返信。深い返信はたたみ、ほかの返信は数で出す", async () => {
  const me = user("e2e-thread");
  const a = user("e2e-thread-a");
  const b = user("e2e-thread-b");
  await profile(a);
  await profile(b);
  const reply = (u, content, root, parent, ago) =>
    publish(u, {
      kind: 1,
      created_at: now() - ago,
      content,
      tags: [["e", root.id, "", "root"], ...(parent ? [["e", parent.id, "", "reply"]] : []), ["p", a.pk]],
    });
  const root = await note(a, "スレッドの根っこ", 600);
  const r1 = await reply(b, "一段目の返信", root, null, 500);
  const focus = await reply(a, "開く返信", root, r1, 400);
  const d1 = await reply(b, "開いた返信への返信", root, focus, 300);
  const d2 = await reply(a, "さらに返信", root, d1, 200);
  await reply(b, "とても深い返信", root, d2, 100);
  await reply(b, "根への別の返信", root, null, 50);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${focus.id}`);
  await until(() => visible(page, "開く返信"), "開いた投稿が出ない");
  for (const t of ["スレッドの根っこ", "一段目の返信", "開いた返信への返信", "さらに返信"]) {
    await until(() => visible(page, t), `「${t}」が出ない`);
  }
  if (await visible(page, "とても深い返信")) throw new Error("深い返信がたたまれていない");
  await until(() => visible(page, "このスレッドのほかの返信 1 件"), "流れに入らない返信の数が出ない");
  if (await visible(page, "根への別の返信")) throw new Error("流れに入らない返信まで出ている");
  // 上下の順番：根 → 一段目 → 開いた投稿 → 返信
  const y = async (t) => (await page.getByText(t).filter({ visible: true }).first().boundingBox()).y;
  if (!((await y("スレッドの根っこ")) < (await y("一段目の返信")) && (await y("一段目の返信")) < (await y("開く返信")) && (await y("開く返信")) < (await y("開いた返信への返信")))) {
    throw new Error("流れの順番がちがう");
  }
  await page.getByText("返信 1 件を見る").click();
  await until(() => visible(page, "とても深い返信"), "たたんだ返信を開けない");
  return page;
});

test("投票（NIP-88）：作る・タイムラインで答える・結果が棒グラフで出る", async () => {
  const me = user("e2e-poll");
  const friend = user("e2e-poll-friend");
  const voter = user("e2e-poll-voter");
  await profile(friend);
  await contacts(me, [friend]);
  // 友だちの投票（1 つ選ぶ）。ほかの人がすでに 1 票入れている
  const poll = await publish(friend, {
    kind: 1068,
    created_at: now() - 60,
    content: "週末どこ行く？",
    tags: [["option", "o1", "山"], ["option", "o2", "海"], ["polltype", "singlechoice"], ["endsAt", String(now() + 3600)], ["relay", RELAY]],
  });
  await publish(voter, { kind: 1018, tags: [["e", poll.id], ["response", "o2"]] });
  const page = await open(me);
  await until(() => visible(page, "週末どこ行く？"), "フォローの人の投票がタイムラインに出ない");
  await page.getByRole("button", { name: "山 に投票" }).first().click();
  await until(
    async () => (await query({ kinds: [1018], authors: [me.pk], "#e": [poll.id] })).some((e) => e.tags.some((t) => t[0] === "response" && t[1] === "o1")),
    "選択肢を押しても投票が送られない",
  );
  await until(() => visible(page, "2 人が投票"), "投票した人の数が出ない");
  await until(() => visible(page, "50%"), "結果の割合が出ない");
  await shot(page, "poll-results");

  // 自分で作る
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("お昼なに食べる？");
  await page.getByLabel("投票を付ける").click();
  await page.getByLabel("選択肢 1", { exact: true }).fill("ラーメン");
  await page.getByLabel("選択肢 2", { exact: true }).fill("カレー");
  await page.getByText("選択肢を足す").click();
  await page.getByLabel("選択肢 3", { exact: true }).fill("そば");
  await page.getByRole("switch", { name: "いくつでも選べるようにする" }).click();
  await page.getByText("投票を始める").last().click();
  await until(async () => (await query({ kinds: [1068], authors: [me.pk] })).length > 0, "投票の投稿が送られない");
  const [mine] = await query({ kinds: [1068], authors: [me.pk] });
  const labels = mine.tags.filter((t) => t[0] === "option").map((t) => t[2]);
  if (labels.join() !== "ラーメン,カレー,そば") throw new Error(`選択肢がちがう：${labels.join()}`);
  if (mine.tags.find((t) => t[0] === "polltype")?.[1] !== "multiplechoice") throw new Error("複数選べる投票になっていない");
  if (!mine.tags.some((t) => t[0] === "endsAt")) throw new Error("締め切りが付いていない");
  if (mine.content !== "お昼なに食べる？") throw new Error("問いがちがう");
  return page;
});

test("下書きをいくつも残して入れ替えられる・最近の検索が残る", async () => {
  const me = user("e2e-drafts");
  const page = await open(me);
  await page.goto(`${BASE}/compose`);
  const box = page.locator("textarea").first();
  await box.fill("下書きその1");
  await page.getByLabel(/^下書き（/).click();
  await page.getByText("いまの文を下書きに残して、新しく書く").click();
  await until(async () => (await box.inputValue()) === "", "下書きに残しても欄が空にならない");
  await box.fill("下書きその2");
  await page.getByLabel(/^下書き（1 件）/).click();
  await page.getByLabel("下書き「下書きその1」を開く").click();
  await until(async () => (await box.inputValue()) === "下書きその1", "下書きを開いても文が入らない");
  // 入れ替えたいまの文（その2）は一覧に残っている
  await page.getByLabel(/^下書き（2 件）/).click();
  await until(() => visible(page, "下書きその2"), "入れ替えた文が下書きに残っていない");
  await page.getByLabel("下書き「下書きその2」を消す").click();
  await until(async () => !(await visible(page, "下書きその2")), "下書きを消せない");
  await shot(page, "drafts");
  // 開き直しても、一覧から開いた下書きは一覧に残っている
  await page.reload();
  await page.locator("textarea").first().waitFor();
  await page.getByLabel(/^下書き（1 件）/).click();
  await until(() => visible(page, "下書きその1"), "開き直すと下書きが消えた");

  await page.goto(`${BASE}/search`);
  const field = page.getByLabel("検索する言葉");
  await field.fill("ラーメン");
  await field.press("Enter");
  await until(() => visible(page, "「ラーメン」を含む投稿"), "言葉で探せない");
  await page.goto(`${BASE}/search`);
  await until(() => visible(page, "最近の検索"), "最近の検索が出ない");
  await page.getByLabel("「ラーメン」でもう一度探す").click();
  await until(() => visible(page, "「ラーメン」を含む投稿"), "最近の検索から探し直せない");
  await page.getByLabel("検索する言葉").fill("");
  await page.getByLabel("「ラーメン」を最近の検索から消す").click();
  await until(async () => !(await visible(page, "最近の検索")), "最近の検索を消せない");
  return page;
});

test("人物リスト（NIP-51）：プロフィールから作って入れる・外す・足す・フィードで見る", async () => {
  const me = user("e2e-lists");
  const friend = user("e2e-list-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "リストの人の投稿", 30);
  const page = await open(me);
  const latest = async () => {
    const all = await query({ kinds: [30000], authors: [me.pk] });
    return all.sort((a, b) => b.created_at - a.created_at)[0];
  };
  await page.goto(`${BASE}/user/${friend.pk}`);
  await page.getByRole("button", { name: "リスト", exact: true }).first().click();
  await page.getByLabel("新しいリストの名前").fill("テスト班");
  await page.getByText("作って入れる").click();
  await until(async () => {
    const l = await latest();
    return !!l && l.tags.some((t) => t[0] === "title" && t[1] === "テスト班") && l.tags.some((t) => t[0] === "p" && t[1] === friend.pk);
  }, "リストを作って入れても、リレーに届かない");
  await page.goto(`${BASE}/lists`);
  await page.getByLabel(/^リスト「テスト班」、1人/).click();
  await page.getByLabel("リストから外す").first().click();
  await until(async () => !(await latest()).tags.some((t) => t[0] === "p" && t[1] === friend.pk), "リストから外せない");
  await page.getByLabel("リストに足す人を探す").fill("e2e-list-friend");
  await page.getByText("足す", { exact: true }).first().click();
  await until(async () => (await latest()).tags.some((t) => t[0] === "p" && t[1] === friend.pk), "探して足せない");
  await page.getByText("このリストのフィードを見る").click();
  await until(() => visible(page, "リストの人の投稿"), "リストのフィードに投稿が出ない");
  await shot(page, "list-feed");
  return page;
});

test("はじめての人へのおすすめ：日本語でよく話している人を、まとめてフォローできる", async () => {
  const me = user("e2e-newbie");
  const talkers = [user("e2e-talker-a"), user("e2e-talker-b")];
  for (const t of talkers) {
    await profile(t);
    await note(t, "こんにちは、今日もいい天気ですね", 300);
    await note(t, "のろしを上げよう", 200);
  }
  const page = await open(me);
  await until(() => visible(page, "はじめの狼煙仲間に"), "フォローがいないのに、おすすめが出ない");
  await until(() => visible(page, "e2e-talker-a"), "日本語で話している人がおすすめに出ない");
  await shot(page, "suggestions");
  await page.getByText(/^まとめてフォロー（\d+ 人）$/).click();
  await until(async () => {
    const [c] = (await query({ kinds: [3], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at);
    return !!c && talkers.every((t) => c.tags.some((x) => x[0] === "p" && x[1] === t.pk));
  }, "まとめてフォローしても、フォロー一覧に入らない");
  // フォローした人はおすすめから消える（ほかの人が残っていれば、× で閉じられる）
  await until(async () => !(await visible(page, "e2e-talker-a")) || !(await visible(page, "はじめの狼煙仲間に")), "フォローした人がおすすめに残る");
  if (await visible(page, "はじめの狼煙仲間に")) {
    await page.getByLabel("おすすめを閉じる").click();
    await until(async () => !(await visible(page, "はじめの狼煙仲間に")), "閉じても消えない");
  }
  return page;
});

test("のろし便：予約した時刻で署名して残し、時刻が来たら（開き直しても）上げる・今すぐ上げる", async () => {
  const me = user("e2e-schedule");
  const page = await open(me);
  const mine = async (content) => (await query({ kinds: [1], authors: [me.pk] })).filter((e) => e.content === content);

  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("夜に上げるのろし");
  await page.getByLabel("のろし便（予約して上げる）").click();
  await page.getByRole("button", { name: "30 分後" }).click();
  await until(() => visible(page, /^のろし便 · /), "予約の時刻が投稿画面に出ない");
  await page.getByText("予約する").last().click();
  await until(() => visible(page, /のろし便を予約しました/), "予約できない");
  await sleep(1500);
  if ((await mine("夜に上げるのろし")).length > 0) throw new Error("予約したのに、すぐ上がった");

  // 一覧に出て、今すぐ上げられる
  await page.goto(`${BASE}/scheduled`);
  await until(() => visible(page, "夜に上げるのろし"), "予約の一覧に出ない");
  await shot(page, "scheduled");
  await page.getByText("今すぐ上げる").click();
  await until(async () => (await mine("夜に上げるのろし")).length > 0, "「今すぐ上げる」で上がらない");
  // 先の時刻のままではリレーに断られるので、今すぐ上げるときは今の時刻で署名し直す
  const [ev] = await mine("夜に上げるのろし");
  if (Math.abs(ev.created_at - now()) > 120) throw new Error("今すぐ上げたのに、今の時刻になっていない");

  // 時刻が来たら上げる：保存してある時刻を過去にして開き直す（署名済みのものはそのまま送る）
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("時刻が来たら上がるのろし");
  await page.getByLabel("のろし便（予約して上げる）").click();
  await page.getByRole("button", { name: "1 時間後" }).click();
  await page.getByText("予約する").last().click();
  await until(() => visible(page, /のろし便を予約しました/), "2 つ目を予約できない");
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("sats-os-nostr.scheduled"));
    for (const p of raw.state.posts) if (p.status === "waiting") p.at = Math.floor(Date.now() / 1000) - 5;
    localStorage.setItem("sats-os-nostr.scheduled", JSON.stringify(raw));
  });
  await page.reload();
  await until(async () => (await mine("時刻が来たら上がるのろし")).length > 0, "時刻が来ても上がらない", 30_000);
  return page;
});

test("今日のふりかえり：夜のホームに今日の数が出て、画面で見て、投稿できる", async () => {
  const me = user("e2e-recap");
  const friend = user("e2e-recap-friend");
  await profile(friend);
  const a = await note(me, "今日のひとつめ", 120);
  await note(me, "今日のふたつめ", 60);
  await publish(friend, { kind: 7, content: "+", tags: [["e", a.id], ["p", me.pk]] });
  await publish(friend, { kind: 1, content: "いいね！", tags: [["e", a.id, "", "root"], ["p", me.pk]] });
  // 夜の時刻にする（時計は止めるだけで、タイマーは動く）
  const d = new Date();
  if (d.getHours() >= 5) d.setHours(23, 30, 0, 0);
  else d.setHours(4, 0, 0, 0);
  const page = await open(me, { beforeGoto: (p) => p.clock.setFixedTime(d) });
  await until(() => visible(page, /^今日ののろし · 2 本$/), "夜のホームに今日ののろしが出ない");
  await shot(page, "recap-card");
  await page.getByText(/^今日ののろし · 2 本$/).click();
  await until(() => visible(page, "2 本ののろし"), "ふりかえりの画面に数が出ない");
  await until(() => visible(page, "よく交わした人"), "交わした人が出ない");
  await until(() => visible(page, "いちばん燃えた投稿"), "いちばん燃えた投稿が出ない");
  await shot(page, "recap");
  await page.getByText("ふりかえりを投稿する").click();
  await until(async () => (await page.locator("textarea").first().inputValue()).includes("#のろし日報"), "ふりかえりの文が投稿画面に入らない");
  if (await visible(page, "本文はリンクから入ったものです")) throw new Error("アプリの中から入れた文に、リンクの注意が出た");
  return page;
});

test("夜の焚き火モード：深夜は温かい色になり、おやすみの合図を上げられる。設定で切れる", async () => {
  const me = user("e2e-night");
  const d = new Date();
  d.setHours(0, 30, 0, 0);
  const page = await open(me, { beforeGoto: (p) => p.clock.setFixedTime(d) });
  await until(() => visible(page, "もう 0 時すぎ"), "深夜に「そろそろ休みませんか」が出ない");
  // 焚き火の地の色（page #120b07）で塗られたところがあるか
  const campfire = () => page.evaluate(() => [...document.querySelectorAll("div")].some((d) => getComputedStyle(d).backgroundColor === "rgb(18, 11, 7)"));
  await until(campfire, "深夜なのに焚き火の色にならない");
  await shot(page, "night");
  await page.getByText(/おやすみの合図を上げる/).click();
  await until(
    async () => (await query({ kinds: [30315], authors: [me.pk] })).some((e) => e.content === "😴 おやすみ中" && e.tags.some((t) => t[0] === "expiration")),
    "おやすみの合図が上がらない",
  );
  if (await visible(page, "もう 0 時すぎ")) throw new Error("合図を上げても、声かけが残っている");
  await page.goto(`${BASE}/settings`);
  await page.getByRole("switch", { name: /夜の焚き火モード/ }).click();
  await until(async () => !(await campfire()), "焚き火モードを切っても色が戻らない");
  return page;
});

test("声ののろし（NIP-A0）：タイムラインで聞ける・録って上げられる", async () => {
  const me = user("e2e-voice");
  const friend = user("e2e-voice-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const url = `${BASE}/e2e-audio/beep.wav`;
  await publish(friend, {
    kind: 1222,
    created_at: now() - 30,
    content: url,
    tags: [["imeta", `url ${url}`, "m audio/wav", "duration 1", "waveform 10 40 80 60 30 70 90 50 20 10"]],
  });
  const page = await open(me, { prefs: { mediaServer: BASE } });
  await page.context().grantPermissions(["microphone"], { origin: BASE });
  await until(() => visible(page, "0:01"), "声ののろしがタイムラインに出ない");
  await page.getByLabel("声を聞く").first().click();
  await until(async () => (await page.getByLabel("声を止める").count()) > 0, "押しても声が鳴らない");
  await shot(page, "voice-play");

  await page.goto(`${BASE}/compose`);
  await page.getByLabel("声ののろし（音声で上げる）").click();
  await page.getByLabel("録音を始める").click();
  await until(async () => (await page.getByLabel("録音を止める").count()) > 0, "録音が始まらない");
  await sleep(1800);
  await page.getByLabel("録音を止める").click();
  await until(() => visible(page, /^声ののろし · 0:0[12]$/), "録った声が出ない");
  await shot(page, "voice-record");
  await page.getByText("声を上げる").last().click();
  await until(async () => (await query({ kinds: [1222], authors: [me.pk] })).length > 0, "声ののろしが上がらない", 15_000);
  const [ev] = await query({ kinds: [1222], authors: [me.pk] });
  if (!ev.content.startsWith(BASE)) throw new Error(`本文が声の URL になっていない：${ev.content}`);
  const imeta = ev.tags.find((t) => t[0] === "imeta");
  if (!imeta?.some((v) => v.startsWith("duration ")) || !imeta.some((v) => v.startsWith("waveform "))) throw new Error("長さ・波形が付いていない");
  const res = await fetch(ev.content);
  if (!res.ok || (await res.arrayBuffer()).byteLength < 100) throw new Error("上げた声のファイルが読めない");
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
  await page.getByText("のろしを上げる", { exact: true }).filter({ visible: true }).last().click();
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
  await page.getByLabel(/^いいね \d+件。押すといいね/).filter({ visible: true }).first().click();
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
  if (!(await visible(page, "2 人"))) throw new Error("焚き火の人数が出ない");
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
  await page.getByLabel("今日のハイライト").filter({ visible: true }).first().click();
  await until(() => visible(page, "ハイライト：少し反応"), "ハイライトが出ない", 15_000);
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

test("のろし日記：プロフィールの「日記」に、投稿した日と数が出る", async () => {
  const me = user("e2e-diary");
  await profile(me);
  await note(me, "今日の 1", 60);
  await note(me, "今日の 2", 30);
  await note(me, "おととい", 2 * 86400);
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await page.getByRole("tab", { name: "日記" }).click();
  await until(() => visible(page, "のろし日記"), "日記が開かない");
  await until(() => visible(page, "3 本"), "この 1 年の投稿数が出ない");
  if (!(await page.getByText("2 日").count())) throw new Error("投稿した日の数が出ない");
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

test("偽の Zap の受領（中のリクエストの署名が別人）は、通知に出ない", async () => {
  const me = user("e2e-fakezap-me");
  const fan = user("e2e-fakezap-fan");
  const liar = user("e2e-fakezap-liar");
  await Promise.all([profile(fan), profile(liar)]);
  const mine = await note(me, "Zap してね", 120);
  const page = await open(me);
  await sleep(2000);
  // fan からに見せかけた、署名の合わないリクエストを中に入れた受領
  const fake = forge(fan, { kind: 9734, tags: [["p", me.pk], ["e", mine.id], ["amount", "1000000000"]] });
  await publish(liar, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(1_000_000)], ["description", JSON.stringify(fake)]] });
  // 本物の小さな Zap（これは出る）
  const real = finalizeEvent({ kind: 9734, created_at: now(), content: "本物", tags: [["p", me.pk], ["e", mine.id], ["amount", "21000"]] }, fan.sk);
  await publish(liar, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(21)], ["description", JSON.stringify(real)]] });
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "21 sats"), "本物の Zap が通知に出ない", 15_000);
  if (await visible(page, "1,000,000 sats")) throw new Error("偽の Zap の受領が通知に出ている");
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
  await until(() => visible(page, /DM を受け取るリレー（kind 10050）を公開していません/), "一覧のない相手に注意が出ない", 15_000);
  // 公開している相手には出ない
  await page.goto(`${BASE}/dm/${listed.pk}`);
  await until(() => visible(page, "暗号化された会話（NIP-17）"), "会話が開かない");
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
  return page;
});

async function main() {
  if (!process.argv.includes("--no-build") || !fs.existsSync(DIST)) await build();
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  relayProc = await startRelay();
  const authRelayProc = await startRelay(AUTH_RELAY_PORT, { AUTH: "1" });
  await openSocket();
  // 声ののろしを確かめるため、マイクは作りものの音を使い、音は押さなくても鳴らせるようにする
  browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  let failed = 0;
  for (const t of tests) {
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
  server.close();
  log(failed === 0 ? "\nすべて通りました" : `\n${failed} 件が通りませんでした（画面は .e2e-out/ に）`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
