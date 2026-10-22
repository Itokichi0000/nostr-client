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
import { finalizeEvent, generateSecretKey, getPublicKey, nip04, nip17, nip19, nip44 } from "nostr-tools";
import WebSocket from "ws";

import { fakeBolt11 } from "../fake-bolt11.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, ".e2e-dist");
const OUT = path.join(ROOT, ".e2e-out");
const RELAY_PORT = 7781;
const WEB_PORT = 8781;
const RELAY = `ws://localhost:${RELAY_PORT}`;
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

/** dist を配る（vercel.json と同じく、ファイルがない URL は index.html） */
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
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(WEB_PORT, () => resolve(server)));
}

async function startRelay() {
  const p = spawn("node", [path.join(ROOT, "scripts/dev-relay.mjs")], { env: { ...process.env, PORT: String(RELAY_PORT) }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      await new Promise((resolve, reject) => {
        const ws = new WebSocket(RELAY);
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
  await until(() => visible(page, "0/1 リレー"), "リレーが止まったことが出ない");
  await page.getByText("0/1 リレー").filter({ visible: true }).first().click();
  await page.getByText("切れているリレーをつなぎ直す").click();
  await until(() => visible(page, "1/1 リレー"), "つなぎ直しても戻らない", 8000);
  return page;
});

// ─── 実行 ─────────────────────────────────────────────────

async function main() {
  if (!process.argv.includes("--no-build") || !fs.existsSync(DIST)) await build();
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  relayProc = await startRelay();
  await openSocket();
  browser = await chromium.launch();
  let failed = 0;
  for (const t of tests) {
    if (only && !t.name.includes(only)) continue;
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
  server.close();
  log(failed === 0 ? "\nすべて通りました" : `\n${failed} 件が通りませんでした（画面は .e2e-out/ に）`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
