// iPhone：Tor の道で開く WebSocket（第 3 段）。React Native の WebSocket（SocketRocket）は URLSession の SOCKS の設定を読まないので、
// Tor の道を敷いた起動のときだけ、グローバルの WebSocket をこれに替える。中身はネイティブの部品の URLSessionWebSocketTask
// （modules/noroshi-tor、docs/notes/tor-native.md）。NDK・Marmot・NWC が使う形（ブラウザの WebSocket と同じ口）だけを持つ
import { base64 } from "@scure/base";

type Sub = { remove: () => void };
export type NativeWs = {
  addListener: (event: string, fn: (payload: never) => void) => Sub;
  wsConnect?: (id: number, url: string, protocols: string[], headers: Record<string, string>) => void;
  wsSend?: (id: number, text: string) => void;
  wsSendBinary?: (id: number, base64: string) => void;
  wsClose?: (id: number, code: number, reason: string) => void;
};

const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;

type Listener = (ev: unknown) => void;

const sockets = new Map<number, TorWebSocket>();
let nextId = 1;
let mod: NativeWs | null = null;

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

export class TorWebSocket {
  static CONNECTING = CONNECTING;
  static OPEN = OPEN;
  static CLOSING = CLOSING;
  static CLOSED = CLOSED;
  readonly CONNECTING = CONNECTING;
  readonly OPEN = OPEN;
  readonly CLOSING = CLOSING;
  readonly CLOSED = CLOSED;
  readonly url: string;
  readyState = CONNECTING;
  protocol = "";
  extensions = "";
  bufferedAmount = 0;
  binaryType: "blob" | "arraybuffer" = "blob";
  onopen: Listener | null = null;
  onclose: Listener | null = null;
  onerror: Listener | null = null;
  onmessage: Listener | null = null;
  private readonly id: number;
  private handlers = new Map<string, Set<Listener>>();

  constructor(url: string | { href?: string }, protocols?: string | string[], options?: { headers?: Record<string, string> }) {
    this.url = typeof url === "string" ? url : String(url?.href ?? url);
    this.id = nextId++;
    const list = typeof protocols === "string" ? [protocols] : Array.isArray(protocols) ? protocols.filter((p) => typeof p === "string") : [];
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(options?.headers ?? {})) if (typeof v === "string") headers[k] = v;
    sockets.set(this.id, this);
    try {
      if (!mod?.wsConnect) throw new Error("tor websocket unavailable");
      mod.wsConnect(this.id, this.url, list, headers);
    } catch (e) {
      // つながらなかった接続と同じように、すぐあとに error と close を出す（コンストラクタで投げない）
      setTimeout(() => this.failed(e instanceof Error ? e.message : "connect failed"), 0);
    }
  }

  private fire(type: string, ev: Record<string, unknown>) {
    const event = { type, target: this, currentTarget: this, ...ev };
    const own = (this as unknown as Record<string, unknown>)[`on${type}`];
    try {
      if (typeof own === "function") own.call(this, event);
    } catch {
      // 聞き手で投げても続ける
    }
    for (const fn of [...(this.handlers.get(type) ?? [])]) {
      try {
        fn.call(this, event);
      } catch {
        // 続ける
      }
    }
  }

  addEventListener(type: string, fn: Listener) {
    if (typeof fn !== "function") return;
    const set = this.handlers.get(type) ?? new Set();
    set.add(fn);
    this.handlers.set(type, set);
  }

  removeEventListener(type: string, fn: Listener) {
    this.handlers.get(type)?.delete(fn);
  }

  send(data: unknown) {
    if (this.readyState === CONNECTING) throw new Error("INVALID_STATE_ERR");
    if (this.readyState !== OPEN) return;
    if (typeof data === "string") {
      mod?.wsSend?.(this.id, data);
      return;
    }
    const bytes = toBytes(data);
    if (!bytes) throw new Error("Unsupported data type");
    mod?.wsSendBinary?.(this.id, base64.encode(bytes));
  }

  close(code = 1000, reason = "") {
    if (this.readyState === CLOSING || this.readyState === CLOSED) return;
    this.readyState = CLOSING;
    try {
      mod?.wsClose?.(this.id, code, typeof reason === "string" ? reason.slice(0, 120) : "");
    } catch {
      this.closed(code, reason, false);
    }
  }

  /** ネイティブから：開いた */
  opened(protocol: string) {
    if (this.readyState !== CONNECTING) return;
    this.readyState = OPEN;
    this.protocol = typeof protocol === "string" ? protocol : "";
    this.fire("open", {});
  }

  /** ネイティブから：届いた */
  received(data: string, binary: boolean) {
    if (this.readyState !== OPEN) return;
    if (!binary) {
      this.fire("message", { data });
      return;
    }
    let bytes: Uint8Array;
    try {
      bytes = base64.decode(data);
    } catch {
      return;
    }
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    this.fire("message", { data: buf });
  }

  failed(message: string) {
    if (this.readyState === CLOSED) return;
    this.fire("error", { message });
    this.closed(1006, message, false);
  }

  closed(code: number, reason: string, wasClean: boolean) {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    sockets.delete(this.id);
    this.fire("close", { code: typeof code === "number" ? code : 1006, reason: typeof reason === "string" ? reason : "", wasClean: wasClean === true });
  }
}

type WsEvent = { id?: unknown; protocol?: unknown; data?: unknown; binary?: unknown; message?: unknown; code?: unknown; reason?: unknown; wasClean?: unknown };

const socketOf = (p: WsEvent) => (typeof p?.id === "number" ? sockets.get(p.id) : undefined);

let installed = false;

/** グローバルの WebSocket を、Tor の道で開くものに替える（iPhone で Tor の道を敷いた起動のときだけ、関所より先に呼ぶ） */
export function installTorWebSocket(native: NativeWs) {
  if (installed || !native.wsConnect) return;
  installed = true;
  mod = native;
  try {
    native.addListener("onWsOpen", (p: never) => socketOf(p)?.opened(String((p as WsEvent).protocol ?? "")));
    native.addListener("onWsMessage", (p: never) => {
      const e = p as WsEvent;
      if (typeof e.data === "string") socketOf(e)?.received(e.data, e.binary === true);
    });
    native.addListener("onWsError", (p: never) => socketOf(p)?.failed(String((p as WsEvent).message ?? "error").slice(0, 200)));
    native.addListener("onWsClose", (p: never) => {
      const e = p as WsEvent;
      socketOf(e)?.closed(typeof e.code === "number" ? e.code : 1006, typeof e.reason === "string" ? e.reason : "", e.wasClean === true);
    });
  } catch {
    // 聞けなければ替えない（関所が止める）
    installed = false;
    mod = null;
    return;
  }
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = TorWebSocket;
}
