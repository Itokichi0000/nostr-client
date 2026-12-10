// Mac 版（desktop/、Electron）を自動で動かして確かめる。テスト用リレーにだけつなぐ。
//
//   npm run e2e:desktop               … Mac 版に入れる Web 版を作り直してから確かめる
//   npm run e2e:desktop -- --no-build … 前に作ったもの（.e2e-desktop-app）で確かめる
//
// 先に cd desktop && npm install（Electron を入れる）。Mac 以外では画面のない仮の画面（xvfb-run）の上で動かす。
// Touch ID と Mac の通知センターは Mac の実機でしか確かめられない（ここでは、鍵をキーチェーン相当で暗号化して保存すること・
// Mac 版に通知を頼んだこと・Dock の数を確かめる）
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { _electron as electron } from "playwright";
import { finalizeEvent, generateSecretKey, getPublicKey, nip17, nip19 } from "nostr-tools";
import WebSocket from "ws";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DESKTOP = path.join(ROOT, "desktop");
const APP_DIR = path.join(ROOT, ".e2e-desktop-app");
/** E2E_PORT_OFFSET=100 などで、ポートをまとめてずらす（同じパソコンで、ほかの確認と同時に動かすとき） */
const PORT_OFFSET = Number(process.env.E2E_PORT_OFFSET ?? 0) || 0;
const RELAY_PORT = 7781 + PORT_OFFSET;
const RELAY = `ws://localhost:${RELAY_PORT}`;
const ORIGIN = "app://noroshi";
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"] });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} が失敗しました（${code}）`))));
  });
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

let socket;
function send(event) {
  return new Promise((resolve) => {
    const on = (d) => {
      const m = JSON.parse(String(d));
      if (m[0] === "OK" && m[1] === event.id) {
        socket.off("message", on);
        resolve();
      }
    };
    socket.on("message", on);
    socket.send(JSON.stringify(["EVENT", event]));
  });
}
const publish = (u, t) => send(finalizeEvent({ created_at: now(), content: "", tags: [], ...t }, u.sk));
function query(filter) {
  const id = `q${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve) => {
    const got = [];
    const on = (d) => {
      const m = JSON.parse(String(d));
      if (m[1] !== id) return;
      if (m[0] === "EVENT") got.push(m[2]);
      if (m[0] === "EOSE") {
        socket.off("message", on);
        resolve(got);
      }
    };
    socket.on("message", on);
    socket.send(JSON.stringify(["REQ", id, filter]));
  });
}
const user = (name) => {
  const sk = generateSecretKey();
  return { name, sk, pk: getPublicKey(sk) };
};

async function until(check, label, ms = 15_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(200);
  }
  throw new Error(`${label}（${ms / 1000} 秒待っても）`);
}
const visible = async (page, text) => (await page.getByText(text).filter({ visible: true }).count().catch(() => 0)) > 0;

/** Mac 版を起動する。userData を同じにすると、前の起動の続きになる */
async function launch(userData, extraEnv = {}) {
  const app = await electron.launch({
    executablePath: path.join(DESKTOP, "node_modules/electron/dist/electron"),
    // root で動かす作業環境では Chromium の sandbox が使えない。鍵の暗号化は、キーチェーンのない Linux では basic で代わりをする
    args: [DESKTOP, ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), "--password-store=basic", "--lang=ja-JP"],
    env: {
      ...process.env,
      NOROSHI_APP_DIR: APP_DIR,
      NOROSHI_USER_DATA: userData,
      ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
      NOROSHI_ALLOW_LOCAL_BLOSSOM: "1",
      ...(process.platform === "linux" ? { NOROSHI_TEST_BASIC_KEYS: "1" } : {}),
      ...extraEnv,
    },
  });
  const page = await app.firstWindow();
  page.errors = [];
  page.dialogs = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|EvalError|Mixed Content/i.test(m.text()) && !/fonts\.g/.test(m.text())) page.errors.push(m.text());
  });
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
  await page.waitForLoadState("domcontentloaded");
  // 利用規約には同意したことにする（lib/terms.ts の TERMS_VERSION。同意の画面は npm run e2e で見る）
  if (!(await page.evaluate(() => localStorage.getItem("noroshi.terms")))) {
    await page.evaluate(() => localStorage.setItem("noroshi.terms", "1"));
    await page.reload();
    await page.waitForLoadState("domcontentloaded");
  }
  return { app, page };
}

async function loginWithKey(page, u) {
  await page.getByText("Mac に保存").filter({ visible: true }).first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(u.sk));
  await page.getByText("キーチェーンに保存してログイン").filter({ visible: true }).first().click();
  try {
    await until(() => visible(page, "フォロー"), "ログインできない");
  } catch (e) {
    // 失敗したときの画面を残す（.e2e-out/desktop-login.png）
    fs.mkdirSync(path.join(ROOT, ".e2e-out"), { recursive: true });
    await page.screenshot({ path: path.join(ROOT, ".e2e-out/desktop-login.png") }).catch(() => {});
    throw e;
  }
}

async function post(page, text) {
  await page.goto(`${ORIGIN}/compose`);
  await page.locator("textarea").first().fill(text);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
}

// ─── テスト ───────────────────────────────────────────────

const tests = [];
const test = (name, fn, env) => tests.push({ name, fn, env });

test("Mac 版：ログイン画面にブラウザ拡張を出さず、キーチェーンに保存する方式を出す", async ({ page }) => {
  await until(() => visible(page, "Mac に保存"), "「Mac に保存」が出ない");
  if (await visible(page, "拡張機能でログイン")) throw new Error("Mac 版なのにブラウザ拡張のログインを出している");
  if (!page.url().startsWith(`${ORIGIN}/`)) throw new Error(`アプリの中の Web 版を開いていない：${page.url()}`);
});

test("Mac 版：秘密鍵をキーチェーンで守って保存し、開き直しても署名できる。ログアウトで消える", async ({ page, app, userData, relaunch }) => {
  const me = user("desktop-me");
  await publish(me, { kind: 0, created_at: now() - 60, content: JSON.stringify({ name: me.name }) });
  await loginWithKey(page, me);
  const file = path.join(userData, "keys", `${me.pk}.bin`);
  await until(() => fs.existsSync(file), "鍵の保存先にファイルがない");
  const raw = fs.readFileSync(file);
  if (raw.includes(Buffer.from("nsec1"))) throw new Error("鍵を暗号化せずに保存している");
  await post(page, "Mac 版からの投稿 1");
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "Mac 版からの投稿 1"), "投稿がリレーに届かない");
  await app.close();

  // 開き直す：ログインが残っていて、保存した鍵で署名できる
  const again = await relaunch();
  await until(() => visible(again.page, "フォロー"), "開き直すとログインが消える");
  await post(again.page, "Mac 版からの投稿 2");
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "Mac 版からの投稿 2"), "開き直したあと署名できない");

  // ログアウトすると、保存した鍵も消える
  await again.page.goto(`${ORIGIN}/settings?section=account`);
  await again.page.getByText("ログアウト", { exact: true }).filter({ visible: true }).last().click();
  await until(() => !fs.existsSync(file), "ログアウトしても、保存した鍵が残っている");
  return again;
});

test("Mac 版：リンクはアプリの中で開かない（Mac のブラウザに渡す）。window.open では nostrconnect:// などを開かない", async ({ page, app }) => {
  // 外で開いたものを数える（本当には開かない）
  await app.evaluate(({ shell }) => {
    global.__opened = [];
    shell.openExternal = async (url) => {
      global.__opened.push(url);
    };
  });
  await page.evaluate(() => window.open("https://example.com/"));
  // nsite の枠の中のサイトも window.open は使える。署名アプリ・財布を開かせない
  await page.evaluate(() => window.open("nostrconnect://" + "a".repeat(64) + "?relay=wss%3A%2F%2Fevil.example&name=Noroshi"));
  await page.evaluate(() => window.open("lightning:lnbc1"));
  // このアプリの画面からの頼み（ログイン画面の接続 URI）は開く
  await page.evaluate(() => window.noroshiDesktop.openExternal("nostrconnect://" + "b".repeat(64) + "?relay=wss%3A%2F%2Frelay.example"));
  await sleep(800);
  const opened = await app.evaluate(() => global.__opened);
  if (!opened.includes("https://example.com/")) throw new Error(`https のリンクを外で開かない：${JSON.stringify(opened)}`);
  if (opened.some((u) => u.startsWith("nostrconnect://" + "a") || u.startsWith("lightning:"))) throw new Error(`window.open で nostrconnect:// や lightning: を開いた：${JSON.stringify(opened)}`);
  if (!opened.some((u) => u.startsWith("nostrconnect://" + "b"))) throw new Error("アプリの画面から頼んだ接続 URI を開かない");
  await page.evaluate(() => {
    location.href = "https://example.com/elsewhere";
  });
  await sleep(1500);
  const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  if (windows !== 1) throw new Error(`アプリの中にウインドウが ${windows} 個開いた`);
  if (!page.url().startsWith(`${ORIGIN}/`)) throw new Error(`アプリの中でほかのサイトを開いた：${page.url()}`);
});

test("Mac 版：見ていないあいだに届いた DM を Mac の通知で知らせ、Dock に未読の数を出す（本文は出さない）", async ({ page, app }) => {
  const me = user("desktop-dm-me");
  const friend = user("desktop-dm-friend");
  await publish(friend, { kind: 0, created_at: now() - 60, content: JSON.stringify({ name: friend.name }) });
  await loginWithKey(page, me);
  await sleep(3000);
  // ほかのアプリを見ている状態にする（仮の画面ではウインドウを隠しても「見えている」と答えるので、フォーカスがないことにする）
  await page.evaluate(() => {
    document.hasFocus = () => false;
  });
  await send(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "こっそり届いた本文"));
  await until(async () => (await app.evaluate(() => global.__noroshi.badge)) >= 1, "Dock に未読の数が出ない");
  await until(async () => (await app.evaluate(() => global.__noroshi.notifications)).some((n) => n.title.includes("DM")), "Mac の通知を頼まない");
  const notes = await app.evaluate(() => global.__noroshi.notifications);
  if (notes.some((n) => n.body.includes("こっそり届いた本文"))) throw new Error("通知に DM の本文を出している");
});

/**
 * ブラウザ向けの許可（CORS）を出さず、暗号化したファイルの種類（application/octet-stream）を 415 で断る Blossom サーバーのまね
 * （2026-10-27 本人の報告：blossom.band は 415、blossom.primal.net は「つながりませんでした」）
 */
const BLOSSOM_PORT = 8790 + PORT_OFFSET;
const blossomFiles = new Map();
const blossomTypes = [];
function startBlossom() {
  const server = http.createServer((req, res) => {
    if (req.method === "PUT" && req.url === "/upload") {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const type = req.headers["content-type"];
        blossomTypes.push(type);
        if (type === "application/octet-stream") {
          res.writeHead(415, { "x-reason": "unsupported media type" });
          return res.end();
        }
        const body = Buffer.concat(chunks);
        const hash = createHash("sha256").update(body).digest("hex");
        blossomFiles.set(hash, body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ url: `http://localhost:${BLOSSOM_PORT}/${hash}`, sha256: hash, size: body.length, type }));
      });
      return;
    }
    const file = blossomFiles.get((req.url ?? "").slice(1).split(".")[0]);
    res.writeHead(file ? 200 : 404, { "access-control-allow-origin": "*" });
    res.end(file ?? "");
  });
  return new Promise((r) => server.listen(BLOSSOM_PORT, () => r(server)));
}

test("Mac 版：アプリの本体でページを読む窓口は、nsite のゲートウェイ以外を読まない", async ({ page }) => {
  const results = await page.evaluate(async () => {
    const d = window.noroshiDesktop;
    return Promise.all([
      d.siteHead("https://example.com/"),
      d.siteHead("http://abc.nsite.lol/"),
      d.siteHead("https://abc.nsite.lol.evil.example/"),
      d.siteHead("https://user:pw@abc.nsite.lol/"),
      d.siteHead("https://a.b.nsite.lol/"),
    ]);
  });
  if (results.some((r) => r !== null)) throw new Error(`ゲートウェイ以外のページを読んだ：${JSON.stringify(results)}`);
});

test("Mac 版：CORS を出さず、暗号化したファイルを 415 で断るサーバーにも、DM の写真を置いて送れる", async ({ page }) => {
  const me = user("desktop-dmimg-me");
  const peer = user("desktop-dmimg-peer");
  await publish(peer, { kind: 0, created_at: now() - 60, content: JSON.stringify({ name: peer.name }) });
  await publish(peer, { kind: 10050, tags: [["relay", RELAY]] });
  await page.evaluate((port) => localStorage.setItem("sats-os-nostr.prefs", JSON.stringify({ state: { mediaServer: `http://localhost:${port}` }, version: 1 })), BLOSSOM_PORT);
  await page.reload();
  await loginWithKey(page, me);
  await page.goto(`${ORIGIN}/dm/${peer.pk}`);
  await until(() => visible(page, "暗号化された会話（NIP-17）"), "会話が開かない");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真・動画を送る（暗号化）").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-192.png"));
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "選んだ写真が送る前の欄に置かれない");
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "送信済み"), "写真を送っても「送信済み」にならない", 30_000);
  if (await visible(page, /送れませんでした/)) throw new Error("送れなかった");
  if (!blossomTypes.includes("application/octet-stream") || !blossomTypes.includes("image/png")) throw new Error(`415 のあと、写真の種類で送り直していない：${JSON.stringify(blossomTypes)}`);
  if (blossomFiles.size === 0) throw new Error("サーバーに置かれていない");
  const wraps = await query({ kinds: [1059], "#p": [peer.pk] });
  if (wraps.length === 0) throw new Error("相手に DM が届いていない");
});

// ─── 実行 ─────────────────────────────────────────────────

test("Mac 版：Marmot（MLS のグループ）をはじめると、鍵パッケージがリレーに出て、置き場がアプリの中にできる（別のファイルの読み込み・保存ができる）", async ({ page }) => {
  const me = user("desktop-marmot");
  await publish(me, { kind: 0, created_at: now() - 60, content: JSON.stringify({ name: me.name }) });
  await loginWithKey(page, me);
  // アプリの中で開く（別のファイルになっている marmot-ts を、app:// から読み込めること）
  await page.goto(`${ORIGIN}/marmot`);
  await page.getByRole("button", { name: "グループチャットをはじめる" }).click();
  await until(() => visible(page, "まだグループがありません"), "はじめたあと、空の一覧が出ない", 30_000);
  await until(async () => (await query({ kinds: [30443], authors: [me.pk] })).length > 0, "鍵パッケージがリレーに出ない", 20_000);
  // 作る画面が開き、招待する人を選ぶまでは作れない（招待・会話のやりとりは、Web 版の確認＝npm run e2e -- --only=Marmot で見る）
  await page.getByRole("button", { name: "グループチャットを作る" }).click();
  await page.getByLabel("グループの名前").fill("ひとりの部屋");
  if (!(await visible(page, "招待する人を選んでください"))) throw new Error("招待する人がいないのに、作れるボタンになっている");
  const has = await page.evaluate(async (name) => (await indexedDB.databases()).some((d) => d.name === name), `noroshi-marmot-${me.pk}`);
  if (!has) throw new Error("Marmot のデータの置き場（IndexedDB）がない");
  return { page };
});

test("Mac 版：音声ルームのため、このアプリの画面からのマイクの音声だけは許し、カメラ・画面の録画は許さない。声を運ぶ部品（WebCodecs・WebTransport）がある", async ({ page }) => {
  const r = await page.evaluate(async () => {
    const state = async (name) => {
      try {
        return (await navigator.permissions.query({ name })).state;
      } catch (e) {
        return e?.name ?? String(e);
      }
    };
    return {
      mic: await state("microphone"),
      camera: await state("camera"),
      webcodecs: typeof AudioEncoder === "function" && typeof AudioDecoder === "function",
      webtransport: typeof WebTransport === "function",
      worklet: typeof AudioWorkletNode === "function",
    };
  });
  // 許可の判断（desktop/main.js の setPermissionCheckHandler）：マイクは許す、カメラは断る
  if (r.mic !== "granted") throw new Error(`マイクの音声を許していない：${r.mic}`);
  if (r.camera !== "denied") throw new Error(`カメラを断っていない：${r.camera}`);
  if (!r.webcodecs || !r.webtransport || !r.worklet) throw new Error(`声を運ぶ部品がない：${JSON.stringify(r)}`);
  return { page };
});

// ─── Tor（第 1 段。desktop/tor.js）：本物の tor の代わりに、tor のまね（scripts/e2e/fake-tor.mjs）を使う ─────

const FAKE_TOR = path.join(ROOT, "scripts/e2e/fake-tor.mjs");
const torLog = path.join(os.tmpdir(), `noroshi-fake-tor-${process.pid}.log`);
const ONION = "2gzyxa5ihm7nsggfxnu52rck2vv4rvmdlkiu3zzui5du4xyclen53wid.onion";
const torAsked = () => (fs.existsSync(torLog) ? fs.readFileSync(torLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const proxyOf = (app) => app.evaluate(({ session }) => session.defaultSession.resolveProxy("wss://relay.example/"));

async function turnOnTor(page) {
  await page.goto(`${ORIGIN}/settings?section=tor`);
  await until(() => visible(page, "Tor を使う"), "設定に Tor が出ない");
  // 確かめ（confirm）は page.on("dialog") が受ける
  await page.getByRole("switch", { name: /Tor を使う/ }).first().click();
}

test(
  "Mac 版：Tor をオンにすると、つながるまで行き止まりのプロキシで止め、つながったらリレーへの接続も名前のまま Tor（SOCKS5）を通る。.onion のリレーにもつながり、開き直しても Tor のまま",
  async ({ page, app, relaunch }) => {
    fs.rmSync(torLog, { force: true });
    const me = user("desktop-tor");
    await publish(me, { kind: 0, created_at: now() - 60, content: JSON.stringify({ name: me.name }) });
    await loginWithKey(page, me);
    await turnOnTor(page);
    // つないでいるあいだ：画面は待っていると出し、プロキシは Tor でない行き止まり（Tor の番号はまだない）
    await until(() => visible(page, /Tor につないでいます/), "「Tor につないでいます」が出ない");
    const waiting = await proxyOf(app);
    if (!/^SOCKS5 127\.0\.0\.1:\d+/.test(waiting)) throw new Error(`つながる前に、行き止まりのプロキシになっていない：${waiting}`);
    // つながった
    await until(() => visible(page, "Tor でつながっています"), "Tor につながらない", 20_000);
    const proxy = await proxyOf(app);
    if (proxy === waiting || !/^SOCKS5 127\.0\.0\.1:\d+/.test(proxy)) throw new Error(`つながったのに Tor のプロキシにならない：${proxy}`);
    // リレーへの接続が、名前のまま（このパソコンで引かずに）Tor を通る
    try {
      await until(() => torAsked().some((a) => a.host === "localhost" && a.port === RELAY_PORT && a.atyp === 3), "リレーへの接続が Tor を通らない", 20_000);
    } catch (e) {
      const chip = await page.locator("[data-testid^=relay-chip]").first().getAttribute("data-testid").catch(() => "?");
      throw new Error(`${e.message}。Tor に頼まれた行き先：${JSON.stringify(torAsked())}、札：${chip}`);
    }
    if (torAsked().some((a) => a.atyp !== 3)) throw new Error(`名前を引いてから Tor に渡したものがある：${JSON.stringify(torAsked())}`);
    await post(page, "Tor からの投稿");
    await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "Tor からの投稿"), "Tor を通した投稿がリレーに届かない");
    // .onion のリレー（ws://）に、Tor を通してつながる（CSP・Mixed Content・画面の関所で止まらない）。
    // 開発リレーの設定ではリレーを足す欄がないので、画面から直に WebSocket を開いて確かめる
    const opened = await page.evaluate(
      (u) =>
        new Promise((r) => {
          const ws = new WebSocket(u);
          ws.onopen = () => (ws.close(), r("open"));
          ws.onerror = () => r("error");
          setTimeout(() => r("timeout"), 8000);
        }),
      `ws://${ONION}`,
    );
    if (opened !== "open") throw new Error(`.onion のリレーにつながらない：${opened}`);
    if (!torAsked().some((a) => a.host === ONION && a.atyp === 3)) throw new Error(".onion のリレーへの接続が Tor を通らない");
    if (page.errors.length > 0) throw new Error(`.onion のリレーで画面のエラー：${page.errors[0]}`);
    // 開き直しても Tor のまま。開いたときから名前の問い合わせも止めている
    await app.close();
    const again = await relaunch();
    const rules = await again.app.evaluate(({ app: a }) => a.commandLine.getSwitchValue("host-resolver-rules"));
    if (!/MAP \* ~NOTFOUND/.test(rules)) throw new Error(`開き直したとき、名前の問い合わせを止めていない：${rules}`);
    await until(() => visible(again.page, "フォロー"), "開き直すとログインが消える");
    await again.page.goto(`${ORIGIN}/settings?section=tor`);
    await until(() => visible(again.page, "Tor でつながっています"), "開き直したあと Tor につながらない", 20_000);
    // オフにする：開いたときから名前の問い合わせを止めているので、開き直すまでは行き止まりのまま
    await again.page.getByRole("switch", { name: /Tor を使う/ }).first().click();
    await until(() => visible(again.page, /Mac アプリを開き直してください/), "オフにしたあと、開き直す案内が出ない");
    const after = await proxyOf(again.app);
    if (!/^SOCKS5 127\.0\.0\.1:\d+/.test(after)) throw new Error(`開き直すまでのあいだ、ふつうの接続に戻っている：${after}`);
    return again;
  },
  { NOROSHI_TOR_BIN: FAKE_TOR, FAKE_TOR_LOG: torLog, FAKE_TOR_DELAY_MS: "2500", FAKE_TOR_ONION: `${ONION}=127.0.0.1:${7781 + PORT_OFFSET}` },
);

test(
  "Mac 版：Tor の本体がないときは、つながらないわけを出し、行き止まりのプロキシのまま（ふつうの道に戻らない）。アプリの本体からの LNURL の問い合わせも送らない",
  async ({ page, app }) => {
    await loginWithKey(page, user("desktop-tor-missing"));
    await turnOnTor(page);
    await until(() => visible(page, /Tor の本体が見つかりません/), "Tor の本体がないわけが出ない");
    const proxy = await proxyOf(app);
    if (!/^SOCKS5 127\.0\.0\.1:\d+/.test(proxy)) throw new Error(`Tor につながらないのに、ふつうの接続になっている：${proxy}`);
    const r = await page.evaluate(() => window.noroshiDesktop.lnurlGet("https://example.com/.well-known/lnurlp/a"));
    if (r.status !== 0) throw new Error(`Tor につながらないのに LNURL を送った：${JSON.stringify(r)}`);
    // オフにすると、ふつうの接続に戻る（開いたときは Tor をオフだったので、開き直さなくてよい）
    await page.getByRole("switch", { name: /Tor を使う/ }).first().click();
    await until(() => visible(page, "使っていません"), "オフにならない");
    const direct = await proxyOf(app);
    if (direct !== "DIRECT") throw new Error(`オフにしたのに、ふつうの接続に戻らない：${direct}`);
    return { page };
  },
  { NOROSHI_TOR_BIN: "/nonexistent/tor" },
);

async function main() {
  if (!fs.existsSync(path.join(DESKTOP, "node_modules/electron/dist"))) {
    console.error("Electron がありません。先に cd desktop && npm install を実行してください");
    process.exit(1);
  }
  if (!process.argv.includes("--no-build")) {
    log("Mac 版に入れる Web 版を作っています（テスト用リレーにだけつなぐ設定）…");
    await run("node", [path.join(DESKTOP, "build-web.mjs")], {
      NOROSHI_APP_DIR: APP_DIR,
      EXPO_PUBLIC_RELAY_MODE: "dev",
      EXPO_PUBLIC_DEV_RELAY_URL: RELAY,
    });
  }
  const relayProc = await startRelay();
  const blossomServer = await startBlossom();
  socket = new WebSocket(RELAY);
  await new Promise((r) => socket.on("open", r));
  let failed = 0;
  for (const t of tests) {
    if (only && !only.split("|").some((o) => t.name.includes(o))) continue;
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "noroshi-desktop-"));
    const opened = [];
    const relaunch = async (extraEnv = t.env ?? {}) => {
      const r = await launch(userData, extraEnv);
      opened.push(r.app);
      return r;
    };
    const started = Date.now();
    try {
      const first = await relaunch();
      const last = (await t.fn({ ...first, userData, relaunch })) ?? first;
      if (last.page.errors.length > 0) throw new Error(`画面でエラー：${last.page.errors[0]}`);
      log(`  ✓ ${t.name}（${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
    } catch (e) {
      failed += 1;
      log(`  ✗ ${t.name}\n      ${e instanceof Error ? e.message : e}`);
    } finally {
      for (const a of opened) await a.close().catch(() => {});
      fs.rmSync(userData, { recursive: true, force: true });
    }
  }
  socket.close();
  relayProc.kill();
  blossomServer.close();
  log(failed === 0 ? "\nすべて通りました" : `\n${failed} 件が通りませんでした`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
