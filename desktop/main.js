// Noroshi の Mac アプリ。Web 版（desktop/app に作ったもの）を Electron で開く。
//
// 守っていること：
// - 画面（Web 版）からは Node.js を使えない（contextIsolation・sandbox）。使えるのは preload.js の窓口だけ
// - 公開中の Web 版と同じ CSP を付ける（vercel.json から読む）。アプリの中にほかのサイトは開かない
// - 秘密鍵は safeStorage（暗号化の鍵は Mac のキーチェーンが持つ）で暗号化して保存し、取り出すときに Touch ID で確かめる。
//   暗号化できない環境では保存しない（平文では置かない）
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  powerSaveBlocker,
  protocol,
  safeStorage,
  session,
  shell,
  systemPreferences,
  ipcMain,
  net,
} = require("electron");

const SCHEME = "app";
const HOST = "noroshi";
const ORIGIN = `${SCHEME}://${HOST}`;
/**
 * 自動の確認のための差し替え（NOROSHI_APP_DIR・NOROSHI_USER_DATA・NOROSHI_TEST_BASIC_KEYS）は、作ったアプリ（.app）では読まない。
 * 読むと、環境変数を書ける人がほかの画面を読み込ませたり、鍵を暗号化せずに保存させたりできてしまう
 */
const testEnv = (name) => (app.isPackaged ? undefined : process.env[name]);
/** Web 版の置き場所。自動の確認では NOROSHI_APP_DIR で差し替える */
const APP_DIR = path.resolve(testEnv("NOROSHI_APP_DIR") || path.join(__dirname, "app"));
const KEYS_DIR = () => path.join(app.getPath("userData"), "keys");
const WINDOW_STATE = () => path.join(app.getPath("userData"), "window.json");

// 公開中の Web 版と同じ CSP（build-web.mjs が vercel.json から app/csp.txt に書き出す）。'self' は app://noroshi のこと。
// 読めなければ、いちばん厳しい形にする（画面は出ないが、守りは外さない）
const CSP = (() => {
  try {
    const text = fs.readFileSync(path.join(APP_DIR, "csp.txt"), "utf8").trim();
    if (text) return text;
  } catch {
    // ない
  }
  return "default-src 'none'";
})();

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".wav": "audio/wav",
  ".webmanifest": "application/manifest+json",
};

// 自動の確認（scripts/e2e/desktop.mjs）が、Dock の数と通知を読めるようにする。
// 通知の文を覚えるのは自動の確認のときだけ（作ったアプリでは、通知の文をメモリに溜め続けない）
const TESTING = !!testEnv("NOROSHI_USER_DATA");
global.__noroshi = { badge: 0, notifications: [] };
// 自動の確認では、毎回まっさらな保存先を使う
if (TESTING) app.setPath("userData", path.resolve(testEnv("NOROSHI_USER_DATA")));

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

/** app://noroshi/… を desktop/app のファイルで返す。ファイルがない URL は index.html（Vercel と同じ） */
function serveApp() {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== HOST) return new Response("not found", { status: 404 });
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response("bad request", { status: 400 });
    }
    let file = path.normalize(path.join(APP_DIR, pathname));
    if (!file.startsWith(APP_DIR + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(APP_DIR, "index.html");
    }
    const body = await fs.promises.readFile(file);
    return new Response(body, {
      headers: {
        "content-type": TYPES[path.extname(file)] || "application/octet-stream",
        "content-security-policy": CSP,
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cross-origin-opener-policy": "same-origin",
      },
    });
  });
}

/**
 * 外で開いてよい URL。このアプリの画面からの頼み（open-external）は Web 版の openUrl・openConnectUri と同じ。
 * window.open・移動（nsite の枠の中のサイトからも来る）は http(s) だけ。
 * 枠の中のサイトに、nostrconnect:// で署名アプリを開かせたり、lightning: で財布を開かせたりしない
 */
const SAFE_EXTERNAL = /^(https?:\/\/|lightning:|mailto:|nostrconnect:\/\/)/i;
const WEB_ONLY = /^https?:\/\//i;
// 画面からでない開く（nsite の枠の window.open・移動）は 1 秒に 1 回まで。Electron にはポップアップを止める仕組みがなく、
// 押していないのに既定のブラウザのタブを次々開かせることができた
const OUTSIDE_GAP_MS = 1000;
let lastOutside = 0;

function openOutside(url, fromAppScreen = false) {
  if (typeof url !== "string" || url.length > 8192 || !(fromAppScreen ? SAFE_EXTERNAL : WEB_ONLY).test(url)) return;
  if (!fromAppScreen) {
    const now = Date.now();
    if (now - lastOutside < OUTSIDE_GAP_MS) return;
    lastOutside = now;
  }
  // https?:// は URL として読めるものだけ（壊れた URL を Mac に渡さない）
  if (/^https?:/i.test(url)) {
    try {
      new URL(url);
    } catch {
      return;
    }
  }
  shell.openExternal(url).catch(() => {});
}

/** 返事の本文を先頭 max バイトまでだけ読む（残りは読まずに切る） */
async function readCapped(stream, max) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      size += value.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).subarray(0, max);
}

/** 画面からの頼みが、このアプリの画面（app://noroshi のいちばん上の枠）から来たものか */
function fromApp(event) {
  const frame = event.senderFrame;
  if (!frame || !win || event.sender !== win.webContents || frame.parent) return false;
  return typeof frame.url === "string" && frame.url.startsWith(ORIGIN + "/");
}

/** fromApp でない頼みは断る（ipcMain.handle 用） */
const guarded = (fn) => (event, ...args) => {
  if (!fromApp(event)) throw new Error("このアプリの画面からの頼みではありません");
  return fn(event, ...args);
};

// ─── ウィンドウ ─────────────────────────────────────────

let win = null;

function loadWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(WINDOW_STATE(), "utf8"));
    if (Number.isFinite(s.width) && Number.isFinite(s.height)) return s;
  } catch {
    // はじめて
  }
  return { width: 1280, height: 860 };
}

function saveWindowState() {
  if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
  try {
    fs.writeFileSync(WINDOW_STATE(), JSON.stringify(win.getBounds()));
  } catch {
    // 覚えられなくても動く
  }
}

function createWindow() {
  const state = loadWindowState();
  win = new BrowserWindow({
    ...state,
    minWidth: 380,
    minHeight: 560,
    title: "Noroshi",
    backgroundColor: "#0f0c1c",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  win.once("ready-to-show", () => win.show());
  for (const ev of ["resize", "move"]) win.on(ev, saveWindowState);
  win.on("close", (e) => {
    saveWindowState();
    // 予約送信があるあいだは、閉じても隠すだけ（画面が残っていないと、時刻が来ても送れない）。終了（⌘Q）のときは閉じる
    if (scheduledCount > 0 && !quitting && process.platform === "darwin") {
      e.preventDefault();
      win.hide();
    }
  });
  win.on("closed", () => {
    win = null;
  });

  // アプリの中にほかのサイトを開かない。リンクは Mac の既定のブラウザで開く
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(ORIGIN + "/")) return;
    event.preventDefault();
    openOutside(url);
  });

  win.loadURL(`${ORIGIN}/`);
}

function showWindow() {
  if (!win) createWindow();
  else {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}

// ─── Mac のメニュー（コピー・貼り付け・元に戻すのショートカットはここから効く） ───

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [
          {
            label: "Noroshi",
            submenu: [
              { role: "about", label: "Noroshi について" },
              { type: "separator" },
              { role: "hide", label: "Noroshi を隠す" },
              { role: "hideOthers", label: "ほかを隠す" },
              { role: "unhide", label: "すべてを表示" },
              { type: "separator" },
              { role: "quit", label: "Noroshi を終了" },
            ],
          },
        ]
      : []),
    {
      label: "編集",
      submenu: [
        { role: "undo", label: "取り消す" },
        { role: "redo", label: "やり直す" },
        { type: "separator" },
        { role: "cut", label: "切り取り" },
        { role: "copy", label: "コピー" },
        { role: "paste", label: "貼り付け" },
        { role: "selectAll", label: "すべてを選択" },
      ],
    },
    {
      label: "表示",
      submenu: [
        { role: "reload", label: "読み込み直す" },
        { type: "separator" },
        { role: "resetZoom", label: "実際のサイズ" },
        { role: "zoomIn", label: "拡大" },
        { role: "zoomOut", label: "縮小" },
        { type: "separator" },
        { role: "togglefullscreen", label: "フルスクリーン" },
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools", label: "開発者ツール" }]),
      ],
    },
    { role: "windowMenu", label: "ウインドウ" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ─── 鍵（秘密鍵をキーチェーンで守って保存する） ─────────────────

const HEX64 = /^[0-9a-f]{64}$/;
function keyFile(pubkey) {
  // 公開鍵は 64 桁の 16 進数だけ（ファイル名に使うので、それ以外は受け付けない）
  if (typeof pubkey !== "string" || !HEX64.test(pubkey)) throw new Error("公開鍵の形が正しくありません");
  return path.join(KEYS_DIR(), `${pubkey}.bin`);
}

// 自動の確認（Linux、キーチェーンなし）だけ：Chromium の basic の保存で代わりをする。Mac では使わない
if (process.platform === "linux" && testEnv("NOROSHI_TEST_BASIC_KEYS") === "1") {
  app.whenReady().then(() => safeStorage.setUsePlainTextEncryption?.(true));
}

function requireEncryption() {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("この Mac では鍵を安全に保存できません（キーチェーンが使えません）。リモート署名でログインしてください");
  }
}

// 一度でも Touch ID が使えたら印を置く。印があるのに Touch ID を出せないとき（指紋の失敗が続いてロックされた・
// ふたを閉じて外のモニターで使っているなど）は、確かめずに鍵を渡さない（前は、Touch ID を出せないと確かめずに渡していた）。
// 前は鍵を保存したときだけ印を置いていて、ふたを閉じたまま保存すると、そのあとずっと確かめずに渡していた
const TOUCH_ID_MARK = () => path.join(KEYS_DIR(), "touchid-required");
let markWritten = false;

function touchIdAvailable() {
  const ok = process.platform === "darwin" && systemPreferences.canPromptTouchID();
  if (ok && !markWritten) {
    try {
      fs.mkdirSync(KEYS_DIR(), { recursive: true, mode: 0o700 });
      fs.writeFileSync(TOUCH_ID_MARK(), "1", { mode: 0o600 });
      markWritten = true;
    } catch {
      // 書けなくても、次に Touch ID が使えたときにまた書く
    }
  }
  return ok;
}

/** 鍵を取り出す前に Touch ID で確かめる（Touch ID を一度も使えていない Mac では、キーチェーンの守りだけ） */
async function confirmUser(reason) {
  if (!touchIdAvailable()) {
    if (fs.existsSync(TOUCH_ID_MARK())) {
      throw new Error(
        "いま Touch ID を使えないので、鍵を開けません。指紋の確認に何度も失敗したときは、Mac をロックしてパスワードで解除してから。ふたを閉じて使っているときは、ふたを開けるか Touch ID のキーボードで",
      );
    }
    return;
  }
  await systemPreferences.promptTouchID(reason);
}

ipcMain.handle("keys:save", guarded(async (_e, pubkey, nsec) => {
  if (typeof nsec !== "string" || !/^nsec1[02-9ac-hj-np-z]{58}$/.test(nsec)) throw new Error("nsec の形が正しくありません");
  requireEncryption();
  const file = keyFile(pubkey);
  await fs.promises.mkdir(KEYS_DIR(), { recursive: true, mode: 0o700 });
  await fs.promises.writeFile(file, safeStorage.encryptString(nsec), { mode: 0o600 });
  // Touch ID が使えるなら印を置く（touchIdAvailable の中で書く）
  touchIdAvailable();
}));

ipcMain.handle("keys:load", guarded(async (_e, pubkey, purpose) => {
  const file = keyFile(pubkey);
  requireEncryption();
  let data;
  try {
    data = await fs.promises.readFile(file);
  } catch {
    throw new Error("この Mac に保存した鍵が見つかりません。もう一度ログインしてください");
  }
  await confirmUser(purpose === "export" ? "秘密鍵を表示する" : "Noroshi で署名する");
  return safeStorage.decryptString(data);
}));

ipcMain.handle("keys:remove", guarded(async (_e, pubkey) => {
  await fs.promises.rm(keyFile(pubkey), { force: true });
}));

// ─── プライバシーロック（アプリ・DM を開くときに Touch ID で確かめる） ─────
// 画面に出す文は、こちらで決めたものだけ（画面から好きな文を出させない）
const AUTH_REASONS = { app: "Noroshi を開く", dm: "DM を開く", setup: "プライバシーロックを使う" };

ipcMain.handle("auth:available", guarded(() => touchIdAvailable()));

ipcMain.handle("auth:prompt", guarded(async (_e, reason) => {
  if (!touchIdAvailable()) throw new Error("この Mac では、いま Touch ID を使えません");
  await systemPreferences.promptTouchID(Object.hasOwn(AUTH_REASONS, reason) ? AUTH_REASONS[reason] : AUTH_REASONS.app);
}));

// ─── ログインの記録（NDK のセッション） ─────────────────────
// 画面の localStorage に置くと、リモート署名（NIP-46）の「この端末の鍵」と接続の secret が、ディスクに暗号化されずに残る。
// ここでキーチェーン（safeStorage）で暗号化して userData/session.bin に置く。NDK の読み書きは同期なので sendSync で受ける。
// キーチェーンが使えないときは ok: false を返し、画面は前のとおり localStorage を使う

const SESSION_FILE = () => path.join(app.getPath("userData"), "session.bin");
const SESSION_KEY = /^[\w.:-]{1,64}$/;
let sessionCache = null;

function readSessions() {
  if (sessionCache) return sessionCache;
  try {
    const parsed = JSON.parse(safeStorage.decryptString(fs.readFileSync(SESSION_FILE())));
    sessionCache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    sessionCache = {};
  }
  return sessionCache;
}

function writeSessions() {
  fs.mkdirSync(app.getPath("userData"), { recursive: true, mode: 0o700 });
  fs.writeFileSync(SESSION_FILE(), safeStorage.encryptString(JSON.stringify(sessionCache ?? {})), { mode: 0o600 });
}

ipcMain.on("session:op", (event, op, key, value) => {
  try {
    if (!fromApp(event)) throw new Error("not from app");
    if (!safeStorage.isEncryptionAvailable()) throw new Error("no keychain");
    if (typeof key !== "string" || !SESSION_KEY.test(key)) throw new Error("bad key");
    const store = readSessions();
    if (op === "get") {
      event.returnValue = { ok: true, value: Object.hasOwn(store, key) ? store[key] : null };
      return;
    }
    if (op === "set") {
      if (typeof value !== "string" || value.length > 512 * 1024) throw new Error("bad value");
      store[key] = value;
    } else if (op === "remove") delete store[key];
    else throw new Error("bad op");
    writeSessions();
    event.returnValue = { ok: true, value: null };
  } catch {
    event.returnValue = { ok: false, value: null };
  }
});

// ─── 写真・動画のアップロード（Blossom） ─────────────────────
// 画面から送ると、サーバーがブラウザ向けの許可（CORS）を出していないときに失敗する（app://noroshi からの PUT）。
// ここ（アプリ本体）から送れば CORS に左右されない。送れるのは https の公開の場所の /upload への PUT だけ

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 120_000;
/** 家の中・このパソコンを指す名前（そこへは送らない） */
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|.*\.lan|127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i;

function blossomBase(base) {
  if (typeof base !== "string" || base.length > 512) return null;
  let url;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  // 自動の確認だけは、同じパソコンの http を許す（作ったアプリでは読まない）
  const local = testEnv("NOROSHI_ALLOW_LOCAL_BLOSSOM") === "1" && url.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(url.hostname);
  if (!local && (url.protocol !== "https:" || PRIVATE_HOST.test(url.hostname))) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

ipcMain.handle("blossom:upload", guarded(async (_e, req) => {
  const { base, auth, mime, hash, bytes } = req ?? {};
  const root = blossomBase(base);
  if (!root) throw new Error("アップロード先の URL が正しくありません（https の公開のサーバーだけ）");
  if (typeof auth !== "string" || auth.length > 16384 || !/^[A-Za-z0-9+/=]+$/.test(auth)) throw new Error("認可の形が正しくありません");
  if (typeof mime !== "string" || mime.length > 100 || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(mime)) throw new Error("ファイルの種類が正しくありません");
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) throw new Error("ファイルが大きすぎます");
  if (typeof hash !== "string" || !HEX64.test(hash) || crypto.createHash("sha256").update(bytes).digest("hex") !== hash) {
    throw new Error("ファイルのハッシュが合いません");
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), UPLOAD_TIMEOUT_MS);
  try {
    const res = await net.fetch(`${root}/upload`, {
      method: "PUT",
      headers: { Authorization: `Nostr ${auth}`, "Content-Type": mime, "X-SHA-256": hash },
      body: bytes,
      // 転送（redirect）は受けない（家の中の機械へ回されないように）
      redirect: "error",
      signal: abort.signal,
    });
    // 返事は先頭 64KB だけ読む（大きな返事を全部メモリに読まない）
    const body = res.body ? (await readCapped(res.body, 65536).catch(() => Buffer.alloc(0))).toString("utf8") : "";
    return { status: res.status, reason: (res.headers.get("x-reason") ?? "").slice(0, 300), body };
  } catch (e) {
    return { status: 0, reason: abort.signal.aborted ? "timeout" : String(e?.message ?? e).slice(0, 200), body: "" };
  } finally {
    clearTimeout(timer);
  }
}));

// ─── nsite の <head> を読む ─────────────────────────────────
// Web（nsite）の一覧で、サイトの題・説明・表紙（og:image）を出すため。画面（app://noroshi）から読むと
// ゲートウェイが CORS を許していないので読めない。読むのはゲートウェイ（src/nostr/nsite.ts の NSITE_GATEWAY と
// 同じ nsite.lol）のサイトだけで、HTML の先頭 256KB だけを返す（ほかのサイトはこの窓口では読まない）
const SITE_GATEWAY = "nsite.lol";
const MAX_HEAD_BYTES = 256 * 1024;
ipcMain.handle("site:head", guarded(async (_e, raw) => {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!host.endsWith(`.${SITE_GATEWAY}`) || !/^[a-z0-9-]+$/.test(host.slice(0, -SITE_GATEWAY.length - 1))) return null;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 8000);
  try {
    const res = await net.fetch(url.toString(), { headers: { Accept: "text/html" }, redirect: "error", signal: abort.signal });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.includes("html") || !res.body) return null;
    // 先頭だけを読む（大きなページを全部読まない）
    return (await readCapped(res.body, MAX_HEAD_BYTES)).toString("utf8");
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}));

// ─── Dock の数と通知 ─────────────────────────────────────

ipcMain.on("open-external", (e, url) => {
  if (!fromApp(e)) return;
  openOutside(url, true);
});

ipcMain.on("badge", (e, count) => {
  if (!fromApp(e)) return;
  const n = Math.max(0, Math.min(9999, Math.floor(Number(count) || 0)));
  global.__noroshi.badge = n;
  app.setBadgeCount(n);
});

// ─── 予約送信 ─────────────────────────────────────────

let scheduledCount = 0;
let quitting = false;
/** 予約があるあいだ、Mac がアプリを休ませない（App Nap でタイマーが止まると時刻どおりに送れない） */
let blockerId = null;

ipcMain.on("scheduled", (e, count) => {
  if (!fromApp(e)) return;
  scheduledCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (scheduledCount > 0 && blockerId === null) blockerId = powerSaveBlocker.start("prevent-app-suspension");
  if (scheduledCount === 0 && blockerId !== null) {
    powerSaveBlocker.stop(blockerId);
    blockerId = null;
  }
});

app.on("before-quit", () => {
  quitting = true;
});

ipcMain.on("notify", (e, payload) => {
  if (!fromApp(e)) return;
  const title = String(payload?.title ?? "").slice(0, 120);
  const body = String(payload?.body ?? "").slice(0, 240);
  // 開く画面はアプリの中の道だけ（"/" で始まる）
  const route = typeof payload?.route === "string" && /^\/[A-Za-z0-9/_-]*$/.test(payload.route) ? payload.route : "/";
  if (!title) return;
  if (TESTING) {
    global.__noroshi.notifications.push({ title, body, route });
    if (global.__noroshi.notifications.length > 100) global.__noroshi.notifications.shift();
  }
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on("click", () => {
    showWindow();
    win?.webContents.send("navigate", route);
  });
  n.show();
});

// ─── 起動 ─────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  // どの画面（あとから作られるものも）でも、webview を作らせず、ほかのサイトへ移らせず、新しいウィンドウを開かせない
  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on("will-navigate", (event, url) => {
      if (!url.startsWith(ORIGIN + "/")) event.preventDefault();
    });
    contents.on("will-redirect", (event, url) => {
      if (!url.startsWith(ORIGIN + "/")) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      openOutside(url);
      return { action: "deny" };
    });
  });
  app.whenReady().then(() => {
    serveApp();
    // Touch ID が使える Mac なら、いま印を置く（鍵を保存したあとに Touch ID を使えるようになった Mac も）
    touchIdAvailable();
    // 画面からの許可の求め：通知・クリップボードへの書き込みと、マイクの音声だけ（音声ルームで話すとき。10-107 章）を許す
    // （カメラ・画面の録画・位置などは使わない）。このアプリの画面（app://noroshi）からの求めだけ
    const audioOnly = (types) => Array.isArray(types) && types.length > 0 && types.every((m) => m === "audio");
    const allowed = (permission, origin, mediaTypes) => {
      if (typeof origin !== "string" || !origin.startsWith(ORIGIN)) return false;
      if (permission === "notifications" || permission === "clipboard-sanitized-write") return true;
      return permission === "media" && audioOnly(mediaTypes);
    };
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      callback(allowed(permission, details?.requestingUrl ?? wc.getURL(), details?.mediaTypes));
    });
    session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) =>
      allowed(permission, requestingOrigin, details?.mediaType ? [details.mediaType] : undefined),
    );
    buildMenu();
    createWindow();
    app.on("activate", showWindow);
  });
  // Mac では、ウインドウを閉じてもアプリは終わらない（Dock から開き直せる）
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
