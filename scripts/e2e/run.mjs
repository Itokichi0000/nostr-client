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

import { chromium } from "playwright";
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, nip04, nip17, nip19, nip44, nip59 } from "nostr-tools";
import WebSocket, { WebSocketServer } from "ws";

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
/** つながるけれど何も返さないリレー（公開リレーによくある、返事の遅いリレーのまね） */
const SILENT_RELAY_PORT = 7786;
const SILENT_RELAY = `ws://localhost:${SILENT_RELAY_PORT}`;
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

/** dist を配る（vercel.json と同じく、ファイルがない URL は index.html。ヘッダーも同じものを付ける） */
function serve() {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ttf": "font/ttf", ".wav": "audio/wav", ".json": "application/json" };
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, BASE).pathname);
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
async function open(u, { width = 390, height = 844, prefs } = {}) {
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
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy/i.test(m.text()) && !/fonts\.g/.test(m.text())) page.errors.push(m.text());
  });
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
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
    if (await visible(page, /noroshi — error/)) throw new Error(`${route} でエラーの画面になった`);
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

test("フォローの人の写真つき投稿が自動でのろしに並び、見ると灰色の輪になる（写真なし・返信・ミュート・フォロー外は出ない）", async () => {
  const me = user("e2e-story-me");
  const friend = user("e2e-story-friend");
  const later = user("e2e-story-later");
  const plain = user("e2e-story-plain");
  const replier = user("e2e-story-reply");
  const muted = user("e2e-story-muted");
  const stranger = user("e2e-story-stranger");
  for (const u of [friend, later, plain, replier, muted, stranger]) await profile(u);
  await contacts(me, [friend, later, plain, replier, muted]);
  const img = (n) => `${BASE}/e2e/icon-${n}.png`;
  const first = await note(friend, `朝の空 ${img(192)} ${img(512)}`, 600);
  await note(friend, `夕方の空 ${img(192)}`, 300);
  await note(plain, "写真のない投稿", 200);
  await publish(replier, { kind: 1, created_at: now() - 200, content: `返信の写真 ${img(192)}`, tags: [["e", first.id, "", "root"], ["p", friend.pk]] });
  await note(muted, `ミュートした人の写真 ${img(192)}`, 200);
  await note(stranger, `フォロー外の写真 ${img(192)}`, 200);
  // 24 時間より前の写真は並ばない
  await note(later, `きのうの写真 ${img(192)}`, 90_000);

  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  const bubble = (u) => page.getByLabel(new RegExp(`^${u.name}ののろし`));
  await until(async () => (await bubble(friend).count()) > 0, "写真つきの投稿がのろしに並ばない", 15_000);
  const label = await bubble(friend).first().getAttribute("aria-label");
  if (!label?.includes("写真 3 枚、まだ見ていません")) throw new Error(`のろしの数・輪が違う：${label}`);
  await sleep(1500);
  for (const u of [plain, replier, muted, stranger, later]) {
    if ((await bubble(u).count()) > 0) throw new Error(`${u.name} がのろしに並んだ`);
  }

  // 押すと全画面で、古い写真から順に → でめくる。最後まで見ると閉じて、灰色の輪になる
  await bubble(friend).first().click();
  await until(() => visible(page, "朝の空"), "のろしを開いても本文が出ない");
  await until(async () => (await page.getByLabel(/^写真 1\/3/).count()) > 0, "1 枚目から始まらない");
  await page.keyboard.press("ArrowRight");
  await until(async () => (await page.getByLabel(/^写真 2\/3/).count()) > 0, "→ で次の写真にならない");
  await page.keyboard.press("ArrowRight");
  await until(() => visible(page, "夕方の空"), "次の投稿の写真にならない");
  await page.keyboard.press("ArrowRight");
  await until(async () => (await page.getByLabel(/^写真 \d\/3/).count()) === 0, "最後まで見ても閉じない");
  await until(
    async () => !(await bubble(friend).first().getAttribute("aria-label"))?.includes("まだ見ていません"),
    "見終わっても灰色の輪にならない",
  );

  // 開いているあいだに写真の投稿（NIP-68 の kind 20）が届いたら、そのまま列に加わる
  await publish(later, { kind: 20, content: "いまの写真", tags: [["imeta", `url ${img(512)}`, "m image/png"], ["title", "いま"]] });
  await until(async () => (await bubble(later).count()) > 0, "新しい写真の投稿が列に加わらない");
  if (!(await bubble(later).first().getAttribute("aria-label"))?.includes("まだ見ていません")) throw new Error("新しい写真が見ていない印にならない");

  // 開き直しても、見た印は残る
  await page.reload();
  await until(async () => (await bubble(friend).count()) > 0, "開き直すとのろしが出ない", 15_000);
  if ((await bubble(friend).first().getAttribute("aria-label"))?.includes("まだ見ていません")) throw new Error("開き直すと見た印が消えた");
  return page;
});

test("のろし：まだ誰も写真を上げていなくても列が出て、「写真を上げる」で投稿画面が開く", async () => {
  const me = user("e2e-story-empty");
  const friend = user("e2e-story-quiet");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "写真のない投稿", 60);
  const page = await open(me);
  await until(() => visible(page, "フォローの人が写真つきの投稿をすると、ここに並びます"), "写真がないとき、のろしの列が出ない");
  await page.getByLabel(/^写真を上げる/).first().click();
  await until(() => page.url().includes("/compose"), "「写真を上げる」で投稿画面が開かない");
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

test("DM：先にほかの用途でつないで認証を断ったリレーでも、相手の DM 用リレーなら認証し直して送れる", async () => {
  // 公開リレーでは、相手の DM 用リレーに、フィード・アウトボックスなどで先につないでいることがよくある。
  // そのときに届いた認証の求めは（DM 用だとまだわからないので）断る。NDK は断ったリレーを「認証中」のまま止め、
  // 二度と認証しないので、そこへ送った DM は「auth-required」で受け取られず、20 秒待って「届きませんでした」になっていた
  const me = user("e2e-dmdeclined-me");
  const peer = user("e2e-dmdeclined-peer");
  await profile(peer);
  await dmRelays(peer, [AUTH_RELAY]);
  const page = await open(me, { prefs: { globalRelay: AUTH_RELAY } });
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
  const before = await reqCount();
  await sendOne("2 通目（外したリレーにまたつなぐ）");
  await sleep(6000);
  const extra = (await reqCount()) - before;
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
  const mine = await note(me, "Zap してね", 120);
  // 花火の札にも額が出るので、通知の一覧だけで数えられるよう花火は止める
  const page = await open(me, { prefs: { zapFireworks: false } });
  await sleep(2000);
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "一度だけ", tags: [["p", me.pk], ["e", mine.id], ["amount", "777000"]] }, fan.sk);
  const receipt = (extra = []) => publish(fan, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ...extra, ["description", JSON.stringify(request)]] });
  await receipt([["bolt11", fakeBolt11(777)]]);
  await receipt([["bolt11", fakeBolt11(777)], ["x", "包み直し"]]);
  // 請求書のない受領（中のリクエストの amount だけで額を決めさせない）
  const big = finalizeEvent({ kind: 9734, created_at: now(), content: "", tags: [["p", me.pk], ["e", mine.id], ["amount", "999000000"]] }, fan.sk);
  await publish(fan, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["description", JSON.stringify(big)]] });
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
  // つなぎ直したあとも画面が固まっていない（作り直しが終わらずに固まったことがある）
  const alive = await Promise.race([page.evaluate(() => true), sleep(3000).then(() => false)]);
  if (!alive) throw new Error("つなぎ直したあと、画面が固まっている");
  return page;
});

async function main() {
  if (!process.argv.includes("--no-build") || !fs.existsSync(DIST)) await build();
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  relayProc = await startRelay();
  const authRelayProc = await startRelay(AUTH_RELAY_PORT, { AUTH: "1" });
  // 何も返さないリレー
  const silentRelay = new WebSocketServer({ port: SILENT_RELAY_PORT });
  silentRelay.on("connection", (ws) => ws.on("message", () => {}));
  await openSocket();
  browser = await chromium.launch();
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
  silentRelay.close();
  server.close();
  log(failed === 0 ? "\nすべて通りました" : `\n${failed} 件が通りませんでした（画面は .e2e-out/ に）`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
