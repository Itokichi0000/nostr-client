// リレーの接続を「いまつないでいる理由」ごとに数える（アプリのリレー・フィード・DM 用リレー）。
// どこかが使わなくなっても、ほかで使っているあいだは切らない。どこも使わなくなったときだけ切る
import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";

const reasons = new Map<string, Set<string>>();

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
  const set = reasons.get(u) ?? new Set<string>();
  set.add(reason);
  reasons.set(u, set);
  if (!ndk.pool.relays.has(u)) ndk.addExplicitRelay(u, undefined, true);
}

/** reason ではもう使わない。ほかに使っている理由がなければ切る */
export function releaseRelay(url: string, reason: string) {
  const u = norm(url);
  const set = reasons.get(u);
  if (!set) return;
  set.delete(reason);
  if (set.size > 0) return;
  reasons.delete(u);
  ndk.pool.removeRelay(u);
}

/** どこかの用途でつないでおくと決めたリレーか（切れたらつなぎ直す対象） */
export function isHeld(url: string): boolean {
  return (reasons.get(norm(url))?.size ?? 0) > 0;
}
