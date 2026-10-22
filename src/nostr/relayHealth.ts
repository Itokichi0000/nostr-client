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

function revive(relay: NDKRelay, force: boolean) {
  const status = relay.status;
  if (status !== NDKRelayStatus.DISCONNECTED && status !== NDKRelayStatus.FLAPPING) return;
  if (!wanted(relay)) return;
  const url = norm(relay.url);
  const b = backoff.get(url) ?? { attempts: 0, next: 0 };
  if (!force && Date.now() < b.next) return;
  if (status === NDKRelayStatus.FLAPPING) clearFlapping(relay);
  // NDK のつなぎ直しの予約（最大 1 分待つことがある）があると connect は何もしないので、今すぐのときは取り消す
  if (force) (relay as unknown as { connectivity?: { resetReconnectionState?: () => void } }).connectivity?.resetReconnectionState?.();
  b.attempts += 1;
  b.next = Date.now() + Math.min(CHECK_MS * 2 ** (b.attempts - 1), MAX_BACKOFF_MS);
  backoff.set(url, b);
  relay.connect(CONNECT_TIMEOUT_MS).catch(() => {});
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
  ndk.pool.on("relay:connect", (relay: NDKRelay) => backoff.delete(norm(relay.url)));
  setInterval(() => reviveRelays(), CHECK_MS);
  AppState.addEventListener("change", (state) => {
    if (state === "active") reviveRelays(true);
  });
  if (Platform.OS === "web" && typeof window !== "undefined") {
    // 通信が戻ったとき・タブに戻ったとき
    window.addEventListener("online", () => reviveRelays(true));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reviveRelays(true);
    });
  }
}
