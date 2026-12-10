// Tor の関所のいまの状態と、開いている接続が通った道。画面・NDK を読み込まない（起動のいちばん初めに読む install.ts から使う）。
import { stripTrailingSlashes } from "../../lib/urlParts";
import { decide, GATE_OFF, type BlockReason, type GateState, type Route, type TorRoutes } from "./torMath";

let gate: GateState = GATE_OFF;
const listeners = new Set<(st: GateState) => void>();

export function getGate(): GateState {
  return gate;
}

export function setGate(next: GateState) {
  const same = (k: keyof TorRoutes) => next.routes[k] === gate.routes[k];
  if (next.enabled === gate.enabled && next.phase === gate.phase && same("websocket") && same("fetch") && same("images") && same("video")) return;
  gate = next;
  // 聞き手の中で外して付け直しても止まらないよう、写しを回す（10-17 章）
  for (const fn of [...listeners]) {
    try {
      fn(next);
    } catch {
      // 1 つの聞き手で投げても、ほかの聞き手は続ける
    }
  }
}

export function onGateChange(fn: (st: GateState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Tor をオンにしたのに、まだ Tor につながっていない（外への通信を止めている）か */
export function torGateClosed(): boolean {
  return gate.enabled && gate.phase !== "connected";
}

/** .onion のリレーを NDK の一覧に入れてよいか（Tor をオンにしているとき。つなぐのは Tor につながってから） */
export function onionAllowed(): boolean {
  return gate.enabled;
}

/** 画面の場所（Web 版の自動の確認・同じサイトのファイルを外への通信に数えない） */
function pageOrigin(): string | undefined {
  const loc = (globalThis as { location?: { origin?: string } }).location;
  return typeof loc?.origin === "string" ? loc.origin : undefined;
}

export function decideNow(url: string, kind: keyof TorRoutes) {
  return decide(url, kind, gate, pageOrigin());
}

/** 止めたときに投げる。画面に出すときは torBlockedText で訳す */
export class TorBlockedError extends Error {
  readonly reason: BlockReason;
  constructor(reason: BlockReason, url?: string) {
    super(blockedMessage(reason));
    this.name = "TorBlockedError";
    this.reason = reason;
    if (url) this.url = url.slice(0, 200);
  }
  url?: string;
}

// 訳した文は index.ts が渡す（ここは起動のいちばん初めに読むので、訳の仕組みを読み込まない）
// i18n-ignore
let messageFor: (reason: BlockReason) => string = (reason) =>
  reason === "onion-needs-tor" ? ".onion には Tor をオンにしたときだけつなぎます" : "Tor につながるまで、外への通信を止めています"; // i18n-ignore

export function setBlockedMessage(fn: (reason: BlockReason) => string) {
  messageFor = fn;
}

function blockedMessage(reason: BlockReason): string {
  try {
    return messageFor(reason);
  } catch {
    return "Tor";
  }
}

// ─── 開いている接続が通った道（#115：リレーの札・一覧に、Tor を通ったか・ふつうの道かを出す） ─────────

type Live = { route: Route; close: () => void; url: string };
const live = new Map<object, Live>();
const liveListeners = new Set<() => void>();

const normUrl = (u: string) => stripTrailingSlashes(u.trim().toLowerCase());

export function trackSocket(key: object, url: string, route: Route, close: () => void) {
  live.set(key, { route, close, url: normUrl(url) });
  notifyLive();
}

export function untrackSocket(key: object) {
  if (live.delete(key)) notifyLive();
}

let notifyTimer: ReturnType<typeof setTimeout> | null = null;
function notifyLive() {
  // 接続の出入りはたくさんあるので、まとめて知らせる
  notifyTimer ??= setTimeout(() => {
    notifyTimer = null;
    for (const fn of [...liveListeners]) {
      try {
        fn();
      } catch {
        // 続ける
      }
    }
  }, 250);
}

export function onLiveChange(fn: () => void): () => void {
  liveListeners.add(fn);
  return () => liveListeners.delete(fn);
}

/** URL の接続がいま通っている道（開いていなければ undefined。いくつかあれば、ふつうの道を先に） */
export function liveRouteOf(url: string): Route | undefined {
  const u = normUrl(url);
  let found: Route | undefined;
  for (const s of live.values()) {
    if (s.url !== u) continue;
    if (s.route === "direct") return "direct";
    found = s.route;
  }
  return found;
}

/** Tor をオンにしているのに、ふつうの道（Tor を通らない）で開いている接続があるか */
export function hasDirectLeak(): boolean {
  if (!gate.enabled) return false;
  for (const s of live.values()) if (s.route === "direct") return true;
  return false;
}

/**
 * いまの決まりで通らない接続を閉じる（Tor をオンにした瞬間に開いていた接続・Tor が切れたあとの Tor の接続）。
 * 閉じたあと、NDK はつなぎ直そうとして関所で止まり、Tor につながってから index.ts がつなぎ直す
 */
export function closeDisallowedSockets() {
  for (const [key, s] of [...live.entries()]) {
    const d = decideNow(s.url, "websocket");
    // 通るなら、通った道が今の道と同じとき（Tor がつながる前のふつうの道を、Tor のふりのまま残さない）
    if (d.allow && (d.route === s.route || d.route === "local")) continue;
    live.delete(key);
    try {
      s.close();
    } catch {
      // 閉じられなくても、関所は次の接続を止める
    }
  }
  notifyLive();
}
