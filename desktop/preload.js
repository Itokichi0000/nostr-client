// 画面（Web 版）に渡す窓口。これ以外の Node.js・Electron の機能は画面から使えない。
// Web 版は window.noroshiDesktop があれば Mac 版として動く（src/lib/desktop.ts）
const { contextBridge, ipcRenderer } = require("electron");

/** Electron が付ける「Error invoking remote method 'keys:save': Error: 」を取り、こちらで書いた文だけを返す */
const call = (channel, ...args) =>
  ipcRenderer.invoke(channel, ...args).catch((e) => {
    const message = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
    throw new Error(message);
  });

contextBridge.exposeInMainWorld("noroshiDesktop", {
  platform: process.platform,
  keys: {
    /** 秘密鍵をキーチェーンで守って保存する */
    save: (pubkey, nsec) => call("keys:save", pubkey, nsec),
    /** 取り出す（Touch ID で確かめる）。export は画面に出すため（Touch ID の文を変える） */
    load: (pubkey, purpose) => call("keys:load", pubkey, purpose === "export" ? "export" : undefined),
    remove: (pubkey) => call("keys:remove", pubkey),
  },
  /** ログインの記録（NDK のセッション）を、キーチェーンで暗号化して置く。キーチェーンが使えなければ ok: false */
  session: {
    get: (key) => ipcRenderer.sendSync("session:op", "get", key),
    set: (key, value) => ipcRenderer.sendSync("session:op", "set", key, value),
    remove: (key) => ipcRenderer.sendSync("session:op", "remove", key),
  },
  /** 外のアプリ・ブラウザで開く（lightning:・mailto:・nostrconnect:// もここから。window.open は http(s) だけ） */
  openExternal: (url) => ipcRenderer.send("open-external", url),
  /** Dock のアイコンに出す数 */
  setBadge: (count) => ipcRenderer.send("badge", count),
  /** Mac の通知。押すと route の画面を開く */
  notify: (title, body, route) => ipcRenderer.send("notify", { title, body, route }),
  /** 予約送信の数。あるあいだは、ウインドウを閉じても隠すだけにして、時刻が来たら送れるようにする */
  setScheduled: (count) => ipcRenderer.send("scheduled", count),
  /** Blossom サーバーへの PUT /upload を、アプリ本体から送る（サーバーの CORS に左右されない） */
  blossomUpload: (req) => call("blossom:upload", req),
  siteHead: (url) => call("site:head", url),
  /** プライバシーロック：Touch ID を出せるか・Touch ID で確かめる（断られたら投げる） */
  auth: {
    available: () => call("auth:available"),
    prompt: (reason) => call("auth:prompt", reason),
  },
  /** 通知を押したときなど、開く画面を知らせてもらう */
  onNavigate: (fn) => {
    const listener = (_e, route) => fn(route);
    ipcRenderer.on("navigate", listener);
    return () => ipcRenderer.removeListener("navigate", listener);
  },
});
