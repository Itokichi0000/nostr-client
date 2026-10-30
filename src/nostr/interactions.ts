// 自分とその人のやりとり（プロフィールの「あなたとのつながり」）：自分からその人へ・その人から自分への
// 返信・メンション・リアクションを取りに行き、数と、見つかった中でいちばん古いもの（はじめてのやりとり）を出す
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { ndk } from "./ndk";

/** 片方向ごとに取る数。これより多いときは「〜より前から」と出す */
const LIMIT = 300;
const WAIT_MS = 7000;

export type Interactions = {
  /** 見つかった中でいちばん古いやりとりの時刻（なければ null） */
  first: number | null;
  /** 取った数が上限に届いた（もっと前からやりとりしている） */
  earlier: boolean;
  /** 自分から / 相手から */
  mine: number;
  theirs: number;
};

function collect(author: string, to: string): Promise<{ count: number; oldest: number | null; full: boolean }> {
  return new Promise((resolve) => {
    const seen = new Set<string>();
    let oldest: number | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub.stop();
      resolve({ count: seen.size, oldest, full: seen.size >= LIMIT });
    };
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Text, NDKKind.Reaction], authors: [author], "#p": [to], limit: LIMIT },
      {
        closeOnEose: true,
        // 時刻と数を見るだけなので確かめない（数えるだけの購読）。確かめずに残すと、偽物がほかの画面に本物として出るので残さない
        skipVerification: true,
        dontSaveToCache: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        onEvent: (e: NDKEvent) => {
          if (e.pubkey !== author || seen.has(e.id) || !e.created_at) return;
          seen.add(e.id);
          oldest = oldest === null ? e.created_at : Math.min(oldest, e.created_at);
        },
        onEose: finish,
      },
    );
    const timer = setTimeout(finish, WAIT_MS);
  });
}

/** 同じ組は、開き直しても 10 分は取り直さない */
const cache = new Map<string, { at: number; value: Interactions }>();
const CACHE_MS = 10 * 60_000;
const fresh = (key: string) => {
  const hit = cache.get(key);
  return !!hit && Date.now() - hit.at < CACHE_MS;
};

export function useInteractions(me: string | null, them: string): Interactions | null {
  const key = me && me !== them ? `${me}|${them}` : "";
  const [state, setState] = useState<{ key: string; value: Interactions } | null>(null);
  useEffect(() => {
    if (!key || !me) return;
    if (fresh(key)) return;
    let alive = true;
    void Promise.all([collect(me, them), collect(them, me)]).then(([a, b]) => {
      const olds = [a.oldest, b.oldest].filter((x): x is number => x !== null);
      const value: Interactions = { first: olds.length ? Math.min(...olds) : null, earlier: a.full || b.full, mine: a.count, theirs: b.count };
      cache.set(key, { at: Date.now(), value });
      if (alive) setState({ key, value });
    });
    return () => {
      alive = false;
    };
  }, [key, me, them]);
  if (state && state.key === key) return state.value;
  // 前に取ったもの（10 分以内）があれば、取りに行かずにそれを出す
  return key && fresh(key) ? cache.get(key)!.value : null;
}
