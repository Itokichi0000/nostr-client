// リレーの接続を「いまつないでいる理由」ごとに数える（アプリのリレー・フィード・DM 用リレー）。
// どこかが使わなくなっても、ほかで使っているあいだは切らない。どこも使わなくなったときだけ切る
import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";

const reasons = new Map<string, Set<string>>();
/** holdRelay より前からつながっていた印 */
const PREEXISTING = "preexisting";

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/** reason のためにリレーをつないでおく（まだつないでいなければつなぐ） */
export function holdRelay(url: string, reason: string) {
  const u = norm(url);
  let set = reasons.get(u);
  if (!set) {
    set = new Set<string>();
    // 理由を数える前から NDK がつないでいたリレー（アウトボックスで見つけたものなど）は、
    // ここで手放しても切らない（NDK の持ち物なので、切るかどうかは NDK に任せる）
    if (ndk.pool.relays.has(u)) set.add(PREEXISTING);
    reasons.set(u, set);
  }
  set.add(reason);
  if (!ndk.pool.relays.has(u)) ndk.addExplicitRelay(u, undefined, true);
}

/** reason ではもう使わない。ほかに使っている理由がなければ切る */
export function releaseRelay(url: string, reason: string) {
  const u = norm(url);
  const set = reasons.get(u);
  if (!set) return;
  set.delete(reason);
  if (set.size === 1 && set.has(PREEXISTING)) {
    reasons.delete(u);
    return;
  }
  if (set.size > 0) return;
  reasons.delete(u);
  ndk.pool.removeRelay(u);
}

/** どこかの用途でつないでおくと決めたリレーか（切れたらつなぎ直す対象） */
export function isHeld(url: string): boolean {
  const set = reasons.get(norm(url));
  return !!set && [...set].some((r) => r !== PREEXISTING);
}
