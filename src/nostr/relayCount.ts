// フォロワーの数を、COUNT（NIP-45）に対応したリレーに聞く。
// 対応しているかはリレーの情報（NIP-11 の supported_nips）で確かめ、対応しているリレーだけに聞く
// （対応していないリレーに COUNT を送ると、返事がないまま待つことになる）。
// 数はリレーの言い分なので「だいたい」の数。どのリレーも答えなければ null（今までどおり数を出さない）
import { NDKKind, NDKRelaySet, NDKRelayStatus, normalizeRelayUrl, type NDKRelay } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { DEV_RELAY_URL } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { ndk } from "./ndk";
import { relaySupports } from "./relayInfo";
import { useActiveRelays } from "./userRelays";

/** 答えをおぼえる時間 */
const KEEP_MS = 10 * 60_000;
const COUNT_TIMEOUT_MS = 6000;
/** 聞くリレーの数の上限 */
const MAX_RELAYS = 6;

const cache = new Map<string, { at: number; value: Promise<number | null> }>();
/**
 * リレーが COUNT に対応しているか（10 分おぼえる。情報（NIP-11）を読めなかったリレーも「対応していない」としておぼえる）。
 * relayInfo.ts は読めなかった結果をおぼえないので、そのままだとプロフィールを開くたびに、読めないリレーへ 8 秒待つ問い合わせを出し直していた
 */
const supportCache = new Map<string, { at: number; value: Promise<boolean> }>();
function supportsCount(url: string): Promise<boolean> {
  const hit = supportCache.get(url);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.value;
  const value = relaySupports(url, 45).catch(() => false);
  supportCache.set(url, { at: Date.now(), value });
  return value;
}

const norm = (u: string) => {
  try {
    return normalizeRelayUrl(u);
  } catch {
    return u;
  }
};

/** COUNT に対応した、いまつながっているリレー */
async function countRelays(): Promise<NDKRelay[]> {
  const connected = (url: string) => {
    const relay = ndk.pool.relays.get(norm(url));
    return relay && relay.status >= NDKRelayStatus.CONNECTED ? relay : null;
  };
  // 開発のテスト用リレーは情報（NIP-11）を読めない（このパソコンの http は読まない）ので、そのまま聞いてみる
  if (usePrefs.getState().relayMode === "dev") {
    const dev = connected(DEV_RELAY_URL);
    return dev ? [dev] : [];
  }
  const candidates = [...new Set(useActiveRelays.getState().urls.map(norm))]
    .map(connected)
    .filter((r): r is NDKRelay => !!r);
  const checked = await Promise.all(candidates.map(async (r) => ((await supportsCount(norm(r.url))) ? r : null)));
  return checked.filter((r): r is NDKRelay => !!r).slice(0, MAX_RELAYS);
}

async function ask(pubkey: string): Promise<number | null> {
  const relays = await countRelays();
  if (relays.length === 0) return null;
  try {
    const result = await ndk.count([{ kinds: [NDKKind.Contacts], "#p": [pubkey] }], { timeout: COUNT_TIMEOUT_MS }, new NDKRelaySet(new Set(relays), ndk));
    // どのリレーも答えなかった（NDK は 0 を返す）
    if (result.relayResults.size === 0) return null;
    return Number.isFinite(result.count) && result.count >= 0 ? Math.round(result.count) : null;
  } catch {
    return null;
  }
}

/** フォロワーの数（COUNT で聞けたときだけ。聞けなければ null） */
export function followerCount(pubkey: string): Promise<number | null> {
  const hit = cache.get(pubkey);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.value;
  const value = ask(pubkey);
  cache.set(pubkey, { at: Date.now(), value });
  // 聞けなかったものはおぼえない（リレーにつながったあとで聞き直せるように）
  void value.then((n) => {
    if (n === null) cache.delete(pubkey);
  });
  return value;
}

/** プロフィールの「フォロワー」の数。開いて少ししてから聞く（リレーにつながるのを待つ） */
export function useFollowerCount(pubkey: string | undefined): number | null {
  const [state, setState] = useState<{ pubkey: string; count: number | null } | null>(null);
  useEffect(() => {
    if (!pubkey) return;
    let alive = true;
    const t = setTimeout(() => {
      void followerCount(pubkey).then((count) => {
        if (alive) setState({ pubkey, count });
      });
    }, 1200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [pubkey]);
  return state && state.pubkey === pubkey ? state.count : null;
}
