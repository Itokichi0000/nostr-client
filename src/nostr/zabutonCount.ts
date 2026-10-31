// その人がもらった座布団（:noroshi_zabuton: のリアクション）の数。プロフィールの「もらった座布団」のカード。
// 数えるだけなので軽く：その人宛ての kind 7（#p）を 1 本だけ聞き、署名は確かめず、端末のキャッシュに残さず読まない。10 分おぼえる
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { ZABUTON_CONTENT } from "@/lib/zabuton";
import { ndk } from "./ndk";

/** 読むリアクションの数（その人宛ての、新しいものから） */
const LIMIT = 500;
/** 同じ人を見直したときに、問い合わせ直さない時間 */
const KEEP_MS = 10 * 60_000;
/** 待つ時間の上限 */
const WAIT_MS = 8000;

export type ZabutonCount = { n: number; scanned: number };
const cache = new Map<string, { at: number; count: ZabutonCount }>();

/** 座布団のリアクションか（中身が :noroshi_zabuton:） */
export const isZabuton = (e: NDKEvent) => e.content.trim() === ZABUTON_CONTENT;

/** 自分で送ったあと、その人の数を 1 つ足す（10 分おぼえた数が古いままにならないように） */
export function addZabuton(pubkey: string, delta: number) {
  const hit = cache.get(pubkey);
  if (hit) cache.set(pubkey, { at: hit.at, count: { ...hit.count, n: Math.max(0, hit.count.n + delta) } });
}

/** その人がもらった座布団の数（読み込み中は null） */
export function useZabutonCount(pubkey: string): ZabutonCount | null {
  const [result, setResult] = useState<{ pubkey: string; count: ZabutonCount } | null>(null);
  useEffect(() => {
    const hit = cache.get(pubkey);
    if (hit && Date.now() - hit.at < KEEP_MS) return;
    // 同じ人の同じ投稿への座布団は 1 枚と数える（同じリアクションがいくつものリレーから届く）
    const seen = new Set<string>();
    let scanned = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const count = { n: seen.size, scanned };
      cache.set(pubkey, { at: Date.now(), count });
      if (cache.size > 200) cache.delete(cache.keys().next().value as string);
      setResult({ pubkey, count });
    };
    const ids = new Set<string>();
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Reaction], "#p": [pubkey], limit: LIMIT },
      {
        closeOnEose: true,
        // 数えるだけ（署名を確かめない）なので、端末のキャッシュに残さず、読みもしない（10-18・10-58 章）
        skipVerification: true,
        dontSaveToCache: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        onEvent: (e: NDKEvent) => {
          if (ids.has(e.id)) return;
          ids.add(e.id);
          scanned += 1;
          // 自分で自分に送った座布団は数えない
          if (e.pubkey === pubkey || !isZabuton(e)) return;
          // 反応した投稿は、いちばん後ろの e タグ（NIP-25）
          const target = e.tags.filter((t) => t[0] === "e").pop()?.[1];
          if (target) seen.add(`${e.pubkey}:${target}`);
        },
        onEose: finish,
      },
    );
    const timer = setTimeout(() => {
      sub.stop();
      finish();
    }, WAIT_MS);
    return () => {
      done = true;
      clearTimeout(timer);
      sub.stop();
    };
  }, [pubkey]);
  if (result?.pubkey === pubkey) return result.count;
  const hit = cache.get(pubkey);
  return hit ? hit.count : null;
}
