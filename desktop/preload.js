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
    /** 控えるために nsec を取り出す（毎回、Touch ID か Mac の確認の画面で確かめる）。署名には使わない */
    load: (pubkey) => call("keys:load", pubkey),
    remove: (pubkey) => call("keys:remove", pubkey),
    /** 鍵を開く（アプリを開いたあと 1 回、Touch ID で確かめる）。鍵はアプリ本体に置いたまま、画面には来ない */
    unlock: (pubkey) => call("keys:unlock", pubkey),
    /** 開いた鍵を手放す */
    lock: (pubkey) => call("keys:lock", pubkey),
    /** 署名・暗号化・復号はアプリ本体で行い、結果だけを受け取る */
    sign: (pubkey, event) => call("keys:sign", pubkey, event),
    encrypt: (pubkey, peer, text, scheme) => call("keys:encrypt", pubkey, peer, text, scheme),
    decrypt: (pubkey, peer, ciphertext, scheme) => call("keys:decrypt", pubkey, peer, ciphertext, scheme),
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
  /** LNURL（Lightning アドレス）の GET を、アプリ本体から送る（サーバーの CORS に左右されない。行き先は本体が確かめる） */
  lnurlGet: (url) => call("lnurl:get", url),
  /** プライバシーロック：Touch ID を出せるか・Touch ID で確かめる（断られたら投げる） */
  auth: {
    available: () => call("auth:available"),
    prompt: (reason) => call("auth:prompt", reason),
  },
  /**
   * Tor：アプリ本体が同梱の tor を動かし、画面の通信をまるごと Tor に通す（つながるまでは行き止まりのプロキシで止める）。
   * status は同期（起動のいちばん初めに読む）
   */
  tor: {
    status: () => ipcRenderer.sendSync("tor:status"),
    start: () => call("tor:start"),
    stop: () => call("tor:stop"),
    relaunch: () => ipcRenderer.send("tor:relaunch"),
    onStatus: (fn) => {
      const listener = (_e, status) => fn(status);
      ipcRenderer.on("tor:status", listener);
      return () => ipcRenderer.removeListener("tor:status", listener);
    },
  },
  /** 通知を押したときなど、開く画面を知らせてもらう */
  onNavigate: (fn) => {
    const listener = (_e, route) => fn(route);
    ipcRenderer.on("navigate", listener);
    return () => ipcRenderer.removeListener("navigate", listener);
  },
});
