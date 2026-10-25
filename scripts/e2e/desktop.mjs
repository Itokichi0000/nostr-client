// Mac 版（desktop/、Electron）を自動で動かして確かめる。テスト用リレーにだけつなぐ。
//
//   npm run e2e:desktop               … Mac 版に入れる Web 版を作り直してから確かめる
//   npm run e2e:desktop -- --no-build … 前に作ったもの（.e2e-desktop-app）で確かめる
//
// 先に cd desktop && npm install（Electron を入れる）。Mac 以外では画面のない仮の画面（xvfb-run）の上で動かす。
// Touch ID と Mac の通知センターは Mac の実機でしか確かめられない（ここでは、鍵をキーチェーン相当で暗号化して保存すること・
// Mac 版に通知を頼んだこと・Dock の数を確かめる）
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { _electron as electron } from "playwright";
import { finalizeEvent, generateSecretKey, getPublicKey, nip17, nip19 } from "nostr-tools";
import WebSocket from "ws";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DESKTOP = path.join(ROOT, "desktop");
const APP_DIR = path.join(ROOT, ".e2e-desktop-app");
const RELAY_PORT = 7781;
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
const publish = async (u, t) => {
  const e = finalizeEvent({ created_at: now(), content: "", tags: [], ...t }, u.sk);
  await send(e);
  return e;
};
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
async function launch(userData) {
  const app = await electron.launch({
    executablePath: path.join(DESKTOP, "node_modules/electron/dist/electron"),
    // root で動かす作業環境では Chromium の sandbox が使えない。鍵の暗号化は、キーチェーンのない Linux では basic で代わりをする
    args: [DESKTOP, ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), "--password-store=basic"],
    env: {
      ...process.env,
      NOROSHI_APP_DIR: APP_DIR,
      NOROSHI_USER_DATA: userData,
      ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
      ...(process.platform === "linux" ? { NOROSHI_TEST_BASIC_KEYS: "1" } : {}),
    },
  });
  const page = await app.firstWindow();
  page.errors = [];
  page.dialogs = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|EvalError/i.test(m.text()) && !/fonts\.g/.test(m.text())) page.errors.push(m.text());
  });
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
  await page.waitForLoadState("domcontentloaded");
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
  await page.getByText("のろしを上げる").last().click();
}

// ─── テスト ───────────────────────────────────────────────

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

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
  await again.page.goto(`${ORIGIN}/settings`);
  await again.page.getByText("ログアウト", { exact: true }).filter({ visible: true }).last().click();
  await until(() => !fs.existsSync(file), "ログアウトしても、保存した鍵が残っている");
  return again;
});

test("Mac 版：リンクはアプリの中で開かない（Mac のブラウザに渡す）", async ({ page, app }) => {
  await page.evaluate(() => window.open("https://example.com/"));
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

// ─── レトロ表示（Mac 版だけ）─────────────────────────────────

/** テスト用の写真（https の URL を、色の付いた SVG で返す。作業環境から外へはつながないので） */
const PICTURE_HOST = "https://img.noroshi.test";
const picture = (name) => `${PICTURE_HOST}/${name}.png`;
async function servePictures(app) {
  await app.context().route(`${PICTURE_HOST}/**`, (route) => {
    const name = route.request().url().split("/").pop();
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},80%,70%)"/><stop offset="1" stop-color="hsl(${(h + 60) % 360},70%,45%)"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/><circle cx="560" cy="200" r="90" fill="rgba(255,255,255,0.55)"/><path d="M0 600 L220 330 L400 520 L560 380 L800 600Z" fill="rgba(0,0,0,0.28)"/></svg>`;
    return route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg });
  });
}

/** 自分（me）が friend をフォローし、friend が写真つきの投稿をした状態でログインする */
async function withFriendPhoto(page, app, { me, friend, text = "夕焼けがきれい" }) {
  await servePictures(app);
  await publish(friend, { kind: 0, created_at: now() - 120, content: JSON.stringify({ name: friend.name }) });
  await publish(me, { kind: 3, created_at: now() - 120, tags: [["p", friend.pk]] });
  const note = await publish(friend, { kind: 1, created_at: now() - 60, content: `${text}\n${picture(friend.name)}` });
  await loginWithKey(page, me);
  return note;
}

test("レトロ表示：投稿を窓で出し、ことばのスタンプをスタンプ帳から送れる", async ({ page, app }) => {
  const me = user("retro-me");
  const friend = user("retro-friend");
  const note = await withFriendPhoto(page, app, { me, friend });
  // 窓のタイトル（名前 — 写真のファイル名）と、＿（たたむ）のボタン
  await until(() => visible(page, `${friend.name} — ${friend.name}.png`), "投稿が窓で出ない");
  await page.getByLabel("スタンプ帳を開いてスタンプを送る").first().click();
  await until(() => visible(page, "スタンプ帳.exe"), "スタンプ帳が開かない");
  await page.getByRole("tab", { name: "ことば" }).click();
  await page.getByLabel("かわいい を送る").click();
  await until(
    async () => (await query({ kinds: [7], authors: [me.pk], "#e": [note.id] })).some((e) => e.content === "かわいい"),
    "スタンプ帳で選んだスタンプが送られない",
  );
  // 送ったスタンプは、投稿の下に絵（文字のスタンプ）で出て、自分が押したものとして示す
  await until(() => page.getByLabel(/かわいい 1件、自分も反応済み/).count().then((n) => n > 0), "送ったスタンプが投稿の下に出ない");
});

test("写真：写真のある投稿だけをタイルで並べ、押すと大きく見られる", async ({ page, app }) => {
  const me = user("photos-me");
  const friend = user("photos-friend");
  await withFriendPhoto(page, app, { me, friend });
  await publish(friend, { kind: 1, created_at: now() - 30, content: "文字だけの投稿" });
  await page.getByLabel("写真", { exact: true }).first().click();
  await until(() => page.getByLabel(`${friend.name}の写真。押すと大きく見る`).count().then((n) => n > 0), "写真のタイルが出ない");
  if (await visible(page, "文字だけの投稿")) throw new Error("写真のない投稿まで並べている");
  await page.getByLabel(`${friend.name}の写真。押すと大きく見る`).first().click();
  await until(() => page.getByLabel("ブラウザで開く").count().then((n) => n > 0), "押しても大きく見られない");
});

test("ストーリー：写真を上げた人がホームのストーリーの列に出て、開くと見られ、DM で返信できる", async ({ page, app }) => {
  const me = user("story-me");
  const friend = user("story-friend");
  await withFriendPhoto(page, app, { me, friend, text: "ストーリーの写真" });
  const tile = page.getByLabel(new RegExp(`${friend.name}のストーリー、1 枚、まだ見ていません`));
  await until(() => tile.count().then((n) => n > 0), "ストーリーの列に出ない");
  await tile.first().click();
  await until(() => visible(page, `ストーリー — ${friend.name}`), "ストーリーの窓が開かない");
  await page.getByLabel("ストーリーに DM で返信").fill("すてき！");
  await page.getByLabel("DM で返信を送る").click();
  await until(async () => (await query({ kinds: [1059], "#p": [friend.pk] })).length > 0, "ストーリーへの返信が DM で届かない");
  // 見たストーリーは「まだ見ていません」でなくなる
  await page.keyboard.press("Escape");
  await until(() => page.getByLabel(`${friend.name}のストーリー、1 枚`, { exact: true }).count().then((n) => n > 0), "見たのに、まだ見ていない印が残る");
});

test("ほかのアプリの広場：ブリッジで届いた Mastodon・Bluesky の投稿を分けて出す", async ({ page, app }) => {
  const me = user("plaza-me");
  const fedi = user("plaza-fedi");
  const bsky = user("plaza-bsky");
  const plain = user("plaza-plain");
  await publish(fedi, { kind: 1, content: "Mastodon からこんにちは", tags: [["proxy", "https://mastodon.social/users/alice/statuses/1", "activitypub"]] });
  await publish(bsky, { kind: 1, content: "Bluesky からこんにちは", tags: [["proxy", "https://bsky.brid.gy/convert/ap/at://did:plc:abc/app.bsky.feed.post/3k", "activitypub"]] });
  await publish(plain, { kind: 1, content: "ふつうの Nostr の投稿" });
  await loginWithKey(page, me);
  await page.getByLabel("ほかのアプリの広場", { exact: true }).first().click();
  await until(() => visible(page, "Mastodon からこんにちは"), "Fediverse の投稿が出ない");
  if (await visible(page, "ふつうの Nostr の投稿")) throw new Error("ブリッジを通っていない投稿まで出している");
  if (await visible(page, "Bluesky からこんにちは")) throw new Error("Bluesky の投稿が Fediverse に混ざっている");
  await page.getByRole("tab", { name: "Bluesky" }).click();
  await until(() => visible(page, "Bluesky からこんにちは"), "Bluesky の投稿が出ない");
});

test("投稿画面：Finder から落とした写真を Blossom に上げて添付する", async ({ page, app }) => {
  const me = user("drop-me");
  await loginWithKey(page, me);
  // Blossom サーバーのまね（受け取ったファイルのハッシュの URL を返す）
  let uploaded = 0;
  await app.context().route("https://blossom.band/**", (route) => {
    const req = route.request();
    if (req.method() !== "PUT") return route.fulfill({ status: 404, body: "" });
    uploaded += 1;
    const hash = req.headers()["x-sha-256"];
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ url: `https://blossom.band/${hash}.png`, sha256: hash, type: "image/png", size: 3 }) });
  });
  await page.goto(`${ORIGIN}/compose`);
  await page.locator("textarea").first().fill("落とした写真");
  await page.evaluate(() => {
    const file = new File([new Uint8Array([137, 80, 78])], "finder.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, cancelable: true }));
  });
  await until(async () => (await page.locator("textarea").first().inputValue()).includes("https://blossom.band/"), "落とした写真が添付されない");
  if (uploaded !== 1) throw new Error(`アップロードが ${uploaded} 回`);
  await page.getByText("のろしを上げる").last().click();
  await until(
    async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "imeta")),
    "添付した写真の imeta タグが投稿に付かない",
  );
});

// ─── 実行 ─────────────────────────────────────────────────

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
  socket = new WebSocket(RELAY);
  await new Promise((r) => socket.on("open", r));
  let failed = 0;
  for (const t of tests) {
    if (only && !only.split("|").some((o) => t.name.includes(o))) continue;
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "noroshi-desktop-"));
    const opened = [];
    const relaunch = async () => {
      const r = await launch(userData);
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
  log(failed === 0 ? "\nすべて通りました" : `\n${failed} 件が通りませんでした`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
