// リレーの接続を「いまつないでいる理由」ごとに数える（アプリのリレー・フィード・DM 用リレー）。
// どこかが使わなくなっても、ほかで使っているあいだは切らない。どこも使わなくなったときだけ切る
import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";

const reasons = new Map<string, Set<string>>();
/** holdRelay より前からつながっていた印 */
const PREEXISTING = "preexisting";
/** 偽の署名を送ってきたリレー。このセッションのあいだはつながない */
const quarantined = new Set<string>();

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
  if (quarantined.has(u)) return;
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

/** リレーを切ったときに知らせる先（画面のお知らせなど） */
const quarantineListeners = new Set<(url: string) => void>();
export function onRelayQuarantined(fn: (url: string) => void): () => void {
  quarantineListeners.add(fn);
  return () => quarantineListeners.delete(fn);
}

/** 偽の署名を送ってきたリレーを切り、このセッションのあいだはつなぎ直さない */
export function quarantineRelay(url: string) {
  const u = norm(url);
  if (quarantined.has(u)) return;
  quarantined.add(u);
  reasons.delete(u);
  ndk.pool.removeRelay(u);
  for (const fn of quarantineListeners) fn(u);
}

export function isQuarantined(url: string): boolean {
  return quarantined.has(norm(url));
}
