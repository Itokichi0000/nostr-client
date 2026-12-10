// Tor のようすが変わったときの、リレーのつなぎ方。
// - Tor をオンにした・Tor が切れた（まだつながっていない）：NDK のリレーを全部切る（関所が止めるので、つなぎ直しを空回りさせない）
// - Tor につながった・Tor をオフにした：切れているリレーを今すぐつなぎ直す（Tor をオフにしたときは、ふつうの道で）
import { NDKRelayStatus, type NDKRelay } from "@nostr-dev-kit/ndk";

import { ndk } from "../ndk";
import { reviveRelays } from "../relayHealth";
import { callSafely } from "../relayUse";
import { getGate, onGateChange } from "./gate";
import type { GateState } from "./torMath";

function allRelays(): NDKRelay[] {
  const outbox = (ndk as unknown as { outboxPool?: { relays?: Map<string, NDKRelay> } }).outboxPool;
  return [...ndk.pool.relays.values(), ...(outbox?.relays ? [...outbox.relays.values()] : [])];
}

/** NDK のリレーを全部切る（つなぎ直しの予約も止まる。つなぐのは reviveRelays） */
export function disconnectAllRelays() {
  for (const relay of allRelays()) {
    if (relay.status === NDKRelayStatus.DISCONNECTED) continue;
    callSafely(() => relay.disconnect());
  }
}

const open = (g: GateState) => !g.enabled || g.phase === "connected";

let started = false;

/** アプリを起動したら 1 回だけ呼ぶ（Services） */
export function startTorRelayWatch() {
  if (started) return;
  started = true;
  let prev = getGate();
  onGateChange((next) => {
    const was = prev;
    prev = next;
    if (!open(next)) {
      if (open(was)) disconnectAllRelays();
      return;
    }
    // 通れるようになった（Tor につながった・オフにした）。道が変わったときも、つなぎ直す（閉じた接続は guard.ts が閉じている）
    if (!open(was) || was.enabled !== next.enabled) setTimeout(() => reviveRelays(true), 0);
  });
}
