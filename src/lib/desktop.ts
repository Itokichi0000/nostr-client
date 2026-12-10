// Mac 版（desktop/、Electron）のときだけある窓口（desktop/preload.js が用意する）。
// Web 版・iPhone 版では null。Mac 版でも Node.js の機能はこれ以外に使えない
export type DesktopBridge = {
  platform: string;
  keys: {
    /** 秘密鍵をキーチェーンで守って保存する */
    save: (pubkey: string, nsec: string) => Promise<void>;
    /** 控えるために nsec を取り出す（毎回、Touch ID か Mac の確認の画面で確かめる）。署名には使わない */
    load: (pubkey: string) => Promise<string>;
    remove: (pubkey: string) => Promise<void>;
    /** 鍵を開く（アプリを開いたあと 1 回、Touch ID で確かめる）。鍵はアプリ本体に置いたまま、画面には来ない */
    unlock: (pubkey: string) => Promise<void>;
    /** 開いた鍵を手放す */
    lock: (pubkey: string) => Promise<void>;
    /** 署名（sig だけを返す）。鍵が開いていなければ KEY_LOCKED で投げる */
    sign: (pubkey: string, event: { kind?: number; created_at?: number; tags?: string[][]; content?: string; pubkey?: string }) => Promise<string>;
    encrypt: (pubkey: string, peer: string, text: string, scheme: "nip04" | "nip44") => Promise<string>;
    decrypt: (pubkey: string, peer: string, ciphertext: string, scheme: "nip04" | "nip44") => Promise<string>;
  };
  /** ログインの記録を、キーチェーンで暗号化して置く（キーチェーンが使えなければ ok: false。古い版の Mac アプリにはない） */
  session?: {
    get: (key: string) => { ok: boolean; value: string | null };
    set: (key: string, value: string) => { ok: boolean };
    remove: (key: string) => { ok: boolean };
  };
  /** 外のアプリ・ブラウザで開く（古い版の Mac アプリにはない） */
  openExternal?: (url: string) => void;
  /** Dock のアイコンに出す数 */
  setBadge: (count: number) => void;
  /** Mac の通知。押すと route の画面を開く */
  notify: (title: string, body: string, route: string) => void;
  /** 開く画面を知らせてもらう（通知を押したとき）。返す関数で外す */
  onNavigate: (fn: (route: string) => void) => () => void;
  /** 予約送信の数。あるあいだは、ウインドウを閉じても裏で動き続け、Mac に休ませない（古い版の Mac アプリにはない） */
  setScheduled?: (count: number) => void;
  /**
   * Blossom サーバーへの PUT /upload を、アプリ本体（main プロセス）から送る（サーバーの CORS に左右されない。古い版の Mac アプリにはない）。
   * status は返事の番号（つながらなかったら 0）
   */
  blossomUpload?: (req: { base: string; auth: string; mime: string; hash: string; bytes: Uint8Array }) => Promise<{ status: number; reason: string; body: string }>;
  /** nsite のゲートウェイのページの先頭（HTML）。画面からは CORS で読めないので Mac アプリの本体が読む（古い Mac アプリにはない） */
  siteHead?: (url: string) => Promise<string | null>;
  /**
   * LNURL（Lightning アドレス）の GET を、アプリ本体が送る（画面からは CORS で読めないサーバーがある。古い Mac アプリにはない）。
   * https の公開の場所だけ。つながらなかったときは status 0
   */
  lnurlGet?: (url: string) => Promise<{ status: number; body: string }>;
  /** プライバシーロックの Touch ID（古い Mac アプリにはない）。available は Touch ID を出せるか、prompt は確かめて、断られたら投げる */
  auth?: {
    available: () => Promise<boolean>;
    prompt: (reason: "app" | "dm" | "setup") => Promise<void>;
  };
  /**
   * Tor（古い Mac アプリにはない）。アプリ本体が同梱の tor を動かし、画面の通信をまるごと Tor に通す（Electron のプロキシ）。
   * status は同期で返す（Tor をオンにしたまま開いたとき、リレーにつなぐより先に関所を閉じるため）
   */
  tor?: {
    status: () => unknown;
    start: () => Promise<unknown>;
    stop: () => Promise<unknown>;
    relaunch: () => void;
    onStatus: (fn: (s: unknown) => void) => () => void;
  };
};

export function desktop(): DesktopBridge | null {
  const d = (globalThis as { noroshiDesktop?: DesktopBridge }).noroshiDesktop;
  return d && typeof d.keys?.load === "function" ? d : null;
}

/** Mac 版か */
export const isDesktop = (): boolean => desktop() !== null;
