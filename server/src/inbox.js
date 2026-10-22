// 見張る人が、反応や DM を受け取っているリレーを探す。
// 反応・返信は NIP-65（kind 10002）の read リレーに、DM（NIP-17）は kind 10050 のリレーに届くので、そこも見張る
import NDK, { NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";

import { VERIFY_ALL } from "./watcher.js";

const DIRECTORY = ["wss://purplepag.es", "wss://directory.yabu.me"];
const RELAY = /^wss?:\/\/[^\s]+$/;

/** kind 10002 の read（印なし＝読み書き両方）と、kind 10050 の relay を取り出す */
export function inboxFromEvents(relayList, dmRelays) {
  const out = new Set();
  for (const t of relayList?.tags ?? []) if (t[0] === "r" && RELAY.test(t[1] ?? "") && t[2] !== "write") out.add(t[1]);
  for (const t of dmRelays?.tags ?? []) if (t[0] === "relay" && RELAY.test(t[1] ?? "")) out.add(t[1]);
  return [...out].slice(0, 20);
}

/**
 * @param {string[]} relays 探すのに使うリレー
 * @param {string} pubkey hex
 * @returns {Promise<string[]>}
 */
export async function lookupInbox(relays, pubkey) {
  // 署名はすべて確かめる（NDK は既定だと、10 件確かめたあと 1 割しか確かめなくなる）
  const ndk = new NDK({ explicitRelayUrls: [...new Set([...relays, ...DIRECTORY])], enableOutboxModel: false, ...VERIFY_ALL });
  try {
    await ndk.connect(4000).catch(() => {});
    const opts = { groupable: false, cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY };
    const [relayList, dmRelays] = await Promise.all([
      ndk.fetchEvent({ kinds: [10002], authors: [pubkey] }, opts).catch(() => null),
      ndk.fetchEvent({ kinds: [10050], authors: [pubkey] }, opts).catch(() => null),
    ]);
    return inboxFromEvents(relayList, dmRelays);
  } finally {
    ndk.pool?.relays?.forEach((r) => r.disconnect());
  }
}
