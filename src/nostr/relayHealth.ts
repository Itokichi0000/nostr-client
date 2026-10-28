// 切れたリレーをつなぎ直す見張り番。
// NDK は、あとから足したリレーの最初の接続や、つなぎ直しの 1 回目に失敗すると、そのままあきらめることがある
// （接続の上限時間がないと次を予約しない。何度も切れると「不安定（flapping）」として止める）。
// そこで、使うと決めたリレー（アプリのリレー・NIP-65・DM 用など）が切れていたら、間をあけながらつなぎ直す
import { NDKRelayStatus, normalizeRelayUrl, type NDKRelay } from "@nostr-dev-kit/ndk";
import { AppState, Platform } from "react-native";

import { ndk } from "./ndk";
import { isHeld } from "./relayUse";

/** 1 回の接続を待つ時間（電波の弱いところや遠いリレーでも間に合うように） */
export const CONNECT_TIMEOUT_MS = 8000;
const CHECK_MS = 15_000;
/** 続けて失敗したリレーは、間を 15 秒 → 30 秒 → … → 5 分まで広げる */
const MAX_BACKOFF_MS = 5 * 60_000;

const backoff = new Map<string, { attempts: number; next: number }>();

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/** 使うと決めたリレーか（NDK が一時的に使っているだけのリレーはつなぎ直さない） */
function wanted(relay: NDKRelay): boolean {
  if (isHeld(relay.url)) return true;
  return ndk.explicitRelayUrls?.some((u) => norm(u) === norm(relay.url)) ?? false;
}

/** 「不安定」で止まったリレーを、もう一度つなげる状態に戻す（NDK の中の値。公開されていない） */
function clearFlapping(relay: NDKRelay) {
  const c = (relay as unknown as { connectivity?: { _status: number; _connectionStats?: { durations: number[] } } }).connectivity;
  if (!c) return;
  if (c._connectionStats) c._connectionStats.durations = [];
  c._status = NDKRelayStatus.DISCONNECTED;
}

type Connectivity = {
  resetReconnectionState?: () => void;
  handleStaleConnection?: () => void;
  setupMonitoring?: () => void;
  keepalive?: { stop: () => void; start: () => void };
  sleepDetector?: unknown;
  handlePossibleWake?: () => void;
};
const connectivityOf = (relay: NDKRelay) => (relay as unknown as { connectivity?: Connectivity }).connectivity;

/**
 * いますぐつなぐ。NDK のつなぎ直しの予約（待つことがある）と「不安定」の印を取り消してからつなぐ。
 * 切れているリレーにだけ効く（つないでいる途中・つながっているものはそのまま）
 */
export function connectNow(relay: NDKRelay) {
  const status = relay.status;
  if (status !== NDKRelayStatus.DISCONNECTED && status !== NDKRelayStatus.FLAPPING) return;
  if (status === NDKRelayStatus.FLAPPING) clearFlapping(relay);
  connectivityOf(relay)?.resetReconnectionState?.();
  relay.connect(CONNECT_TIMEOUT_MS).catch(() => {});
}

/**
 * つながっているはずなのに返事がない接続を捨てて、つなぎ直す。
 * Mac のスリープ・回線の切り替えのあと、開いて見えるのに届かない接続が残る（NDK が気づくのは 2 分黙ったあと）
 */
export function reconnectStale(relay: NDKRelay) {
  const c = connectivityOf(relay);
  if (!c?.handleStaleConnection) return;
  c.handleStaleConnection();
  connectNow(relay);
}

/**
 * NDK は disconnect() で、切れた接続・スリープからの戻りを見張るタイマーを止め、つなぎ直しても戻さない
 * （DM の認証のやり直しで切ったリレーは、それ以降、黙って切れても気づかなかった）。つながったときに戻す
 */
function restoreMonitoring(relay: NDKRelay) {
  const c = connectivityOf(relay);
  if (!c || c.sleepDetector || typeof c.setupMonitoring !== "function") return;
  c.keepalive?.stop();
  c.setupMonitoring();
  c.keepalive?.start();
}

/** 隠れていたのがこれより長ければ、戻ったときにつながっているリレーも確かめる */
const PROBE_AFTER_HIDDEN_MS = 60_000;

/**
 * つながっているリレーが、本当に返事をするか確かめる（返事がなければ NDK が捨ててつなぎ直す）。
 * 回線が戻ったとき・しばらく隠れていたあとに呼ぶ。投稿してから 8 秒待って気づくより先に、つなぎ直しておく
 */
function probeConnected() {
  for (const relay of ndk.pool.relays.values()) {
    if (relay.status >= NDKRelayStatus.CONNECTED) connectivityOf(relay)?.handlePossibleWake?.();
  }
}

function revive(relay: NDKRelay, force: boolean) {
  const status = relay.status;
  if (status !== NDKRelayStatus.DISCONNECTED && status !== NDKRelayStatus.FLAPPING) return;
  if (!wanted(relay)) return;
  const url = norm(relay.url);
  const b = backoff.get(url) ?? { attempts: 0, next: 0 };
  if (!force && Date.now() < b.next) return;
  b.attempts += 1;
  b.next = Date.now() + Math.min(CHECK_MS * 2 ** (b.attempts - 1), MAX_BACKOFF_MS);
  backoff.set(url, b);
  // NDK のつなぎ直しの予約があると connect は何もしないので、取り消してからつなぐ（間はこちらの backoff であける）
  connectNow(relay);
}

/** 切れているリレーをつなぎ直す。force なら待ち時間を気にせず今すぐ（「つなぎ直す」ボタン・アプリに戻ったとき） */
export function reviveRelays(force = false) {
  for (const relay of ndk.pool.relays.values()) revive(relay, force);
}

let started = false;

/** アプリを起動したら 1 回だけ呼ぶ */
export function startRelayWatchdog() {
  if (started) return;
  started = true;
  // つながったら待ち時間を戻す
  ndk.pool.on("relay:connect", (relay: NDKRelay) => {
    backoff.delete(norm(relay.url));
    restoreMonitoring(relay);
  });
  setInterval(() => reviveRelays(), CHECK_MS);
  // iPhone・Android は、裏にいるあいだに通信が止まり、開いて見えるのに届かない接続が残る（Mac のスリープと同じ。10-25 章）。
  // 1 分以上裏にいたら、戻ったときにつながっているリレーにも返事を確かめる（Web 版は下の visibilitychange で同じことをする）
  let backgroundAt = 0;
  AppState.addEventListener("change", (state) => {
    if (state !== "active") {
      if (!backgroundAt) backgroundAt = Date.now();
      return;
    }
    reviveRelays(true);
    if (Platform.OS !== "web" && backgroundAt && Date.now() - backgroundAt > PROBE_AFTER_HIDDEN_MS) probeConnected();
    backgroundAt = 0;
  });
  if (Platform.OS === "web" && typeof window !== "undefined") {
    // 通信が戻ったとき・タブに戻ったとき
    window.addEventListener("online", () => {
      reviveRelays(true);
      probeConnected();
    });
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      reviveRelays(true);
      if (hiddenAt && Date.now() - hiddenAt > PROBE_AFTER_HIDDEN_MS) probeConnected();
    });
  }
}
