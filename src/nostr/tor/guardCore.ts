// Tor の関所（漏れ止め）。画面の JavaScript から外へ出る通信の入口（WebSocket・fetch・XMLHttpRequest・WebTransport・
// RTCPeerConnection）を包み、Tor をオンにしているのに Tor につながっていないあいだは、1 つも外へ出さない（閉じたほうに倒す）。
//
// - リレー（NDK・Marmot・NWC）は WebSocket、NIP-05・LNURL・リンクのプレビュー・Blossom・翻訳などは fetch を通るので、
//   ここで止めれば、画面のどこから呼んでも漏れない（呼ぶ側に「Tor か」を書かせない）
// - 実際に Tor へ通すのは窓口の役目（Mac アプリは Electron のプロキシで画面の通信をまるごと通す）。ここは「通っていないなら止める」だけ
// - 画像（<img>・expo-image）・動画・iframe はここを通らない。Mac アプリはプロキシ（つながるまでは行き止まりのプロキシ）が止める。
//   iPhone・Android は第 2・3 段でネイティブの部品ごとに通す（それまで Tor は使えない）
import { closeDisallowedSockets, decideNow, getGate, onGateChange, TorBlockedError, trackSocket, untrackSocket } from "./gate";
import { blocksUnproxyable } from "./torMath";

type AnyCtor = { new (...args: unknown[]): object; prototype: object } & Record<string, unknown>;
type G = Record<string, unknown> & typeof globalThis;

let installed = false;

const CONNECTING = 0;
const CLOSED = 3;

/**
 * 止めた WebSocket の代わり。つながらなかった接続と同じように、すぐあとに error と close を出す
 * （コンストラクタで投げると、NDK は「2 日つながない」と覚えてしまうことがある）
 */
class BlockedSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readonly url: string;
  readyState = CONNECTING;
  protocol = "";
  extensions = "";
  bufferedAmount = 0;
  binaryType = "blob";
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: unknown) => void) | null = null;
  private handlers = new Map<string, Set<(ev: unknown) => void>>();
  constructor(url: string, reason: string) {
    this.url = url;
    setTimeout(() => {
      this.readyState = CLOSED;
      this.fire("error", { type: "error", target: this, message: reason });
      this.fire("close", { type: "close", target: this, code: 1006, reason, wasClean: false });
    }, 0);
  }
  private fire(type: string, ev: unknown) {
    const own = (this as unknown as Record<string, unknown>)[`on${type}`];
    try {
      if (typeof own === "function") own.call(this, ev);
    } catch {
      // 聞き手で投げても続ける
    }
    for (const fn of [...(this.handlers.get(type) ?? [])]) {
      try {
        fn.call(this, ev);
      } catch {
        // 続ける
      }
    }
  }
  addEventListener(type: string, fn: (ev: unknown) => void) {
    if (typeof fn !== "function") return;
    const set = this.handlers.get(type) ?? new Set();
    set.add(fn);
    this.handlers.set(type, set);
  }
  removeEventListener(type: string, fn: (ev: unknown) => void) {
    this.handlers.get(type)?.delete(fn);
  }
  send() {
    throw new TorBlockedError("tor-not-ready");
  }
  close() {
    this.readyState = CLOSED;
  }
}

function wrapWebSocket(g: G) {
  const Maybe = g.WebSocket as unknown as AnyCtor | undefined;
  if (typeof Maybe !== "function") return;
  const Real: AnyCtor = Maybe;
  // iPhone・Android の WebSocket は 3 つ目に options（ヘッダー）を取るので、渡されたものはそのまま渡す
  function GuardedWebSocket(this: unknown, url: unknown, ...rest: unknown[]) {
    const href = typeof url === "string" ? url : String((url as { href?: string })?.href ?? url);
    const d = decideNow(href, "websocket");
    if (!d.allow) return new BlockedSocket(href, d.reason);
    const ws = new Real(url, ...rest) as {
      addEventListener?: (t: string, fn: () => void) => void;
      close?: () => void;
    };
    if (d.route !== "local" && typeof ws.addEventListener === "function") {
      const key = ws;
      ws.addEventListener("open", () => {
        // つないでいるあいだに決まりが変わった（Tor が切れた・オンにした）ら、開いた接続をそのまま使わない
        const now = decideNow(href, "websocket");
        if (!now.allow || now.route !== d.route) {
          ws.close?.();
          return;
        }
        trackSocket(key, href, d.route, () => ws.close?.());
      });
      ws.addEventListener("close", () => untrackSocket(key));
    }
    return ws;
  }
  // instanceof WebSocket・WebSocket.OPEN などは、もとの WebSocket と同じに見せる
  GuardedWebSocket.prototype = Real.prototype;
  for (const k of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) {
    (GuardedWebSocket as unknown as Record<string, unknown>)[k] = Real[k];
  }
  g.WebSocket = GuardedWebSocket as unknown as typeof WebSocket;
}

const urlOf = (input: unknown): string => {
  if (typeof input === "string") return input;
  if (input && typeof input === "object") {
    const o = input as { url?: unknown; href?: unknown };
    if (typeof o.url === "string") return o.url;
    if (typeof o.href === "string") return o.href;
  }
  return String(input);
};

function wrapFetch(g: G) {
  const real = g.fetch as unknown as ((input: unknown, init?: unknown) => Promise<unknown>) | undefined;
  if (typeof real !== "function") return;
  const guarded = function (input: unknown, init?: unknown) {
    const href = urlOf(input);
    const d = decideNow(href, "fetch");
    if (!d.allow) return Promise.reject(new TorBlockedError(d.reason, href));
    // ブラウザの fetch は window の上で呼ばないと投げる（Illegal invocation）ので、いつも globalThis の上で呼ぶ
    return real.call(g, input, init);
  };
  g.fetch = guarded as unknown as typeof fetch;
}

function wrapXhr(g: G) {
  const X = g.XMLHttpRequest as unknown as { prototype: { open: (...a: unknown[]) => void; send: (...a: unknown[]) => void } } | undefined;
  if (!X?.prototype?.open || !X.prototype.send) return;
  const urls = new WeakMap<object, string>();
  const open = X.prototype.open;
  const send = X.prototype.send;
  X.prototype.open = function (this: object, ...args: unknown[]) {
    urls.set(this, urlOf(args[1]));
    return open.apply(this, args);
  };
  X.prototype.send = function (this: object, ...args: unknown[]) {
    const href = urls.get(this) ?? "";
    const d = decideNow(href, "fetch");
    if (!d.allow) throw new TorBlockedError(d.reason, href);
    return send.apply(this, args);
  };
}

/** Tor に通せない通信（WebTransport は QUIC＝UDP、WebRTC は UDP）は、Tor をオンにしているあいだ作らせない */
function wrapUnproxyable(g: G, name: string) {
  const Maybe = g[name] as unknown as AnyCtor | undefined;
  if (typeof Maybe !== "function") return;
  const Real: AnyCtor = Maybe;
  function Guarded(this: unknown, ...args: unknown[]) {
    if (blocksUnproxyable(getGate())) throw new TorBlockedError("not-routed");
    return new Real(...args);
  }
  Guarded.prototype = Real.prototype;
  for (const k of Object.keys(Real)) (Guarded as unknown as Record<string, unknown>)[k] = Real[k];
  g[name] = Guarded as unknown;
}

/** 起動のいちばん初め（ほかの部品が fetch・WebSocket を覚える前）に 1 回だけ呼ぶ */
export function installTorGuard() {
  if (installed) return;
  installed = true;
  const g = globalThis as G;
  wrapWebSocket(g);
  wrapFetch(g);
  wrapXhr(g);
  wrapUnproxyable(g, "WebTransport");
  wrapUnproxyable(g, "RTCPeerConnection");
  // オンにした・Tor が切れたら、いまの決まりで通らない接続を閉じる（開いていた接続は、関所を通ったときの道のまま）
  onGateChange(() => closeDisallowedSockets());
}
