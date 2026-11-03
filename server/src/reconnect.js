// 切れたリレーをつなぎ直す（通知サーバーの見張り番とラジオたいそうの見張り番で使う）。
// NDK（3.0.3）は、つなぎ直しても購読（REQ）を送り直さない。何度も切れたリレーは「不安定」（flapping）にして止め、
// つなぎ直しの予約があるあいだは connect が何もしない。呼ぶ側は、つないだあとで購読を作り直す
import { NDKRelayStatus } from "@nostr-dev-kit/ndk";

/** 切れたまま・止まったままのリレーをつなぐ。つなぎにいったリレーの数を返す */
export function reviveRelays(ndk) {
  let revived = 0;
  for (const relay of ndk?.pool?.relays?.values() ?? []) {
    const status = relay.status;
    if (status !== NDKRelayStatus.DISCONNECTED && status !== NDKRelayStatus.FLAPPING) continue;
    const c = relay.connectivity;
    if (status === NDKRelayStatus.FLAPPING && c) {
      if (c._connectionStats) c._connectionStats.durations = [];
      c._status = NDKRelayStatus.DISCONNECTED;
    }
    // NDK のつなぎ直しの予約があると connect は何もしないので取り消す
    c?.resetReconnectionState?.();
    relay.connect(3000).catch(() => {});
    revived += 1;
  }
  return revived;
}
