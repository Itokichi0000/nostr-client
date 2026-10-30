// のろし日記：その人がこの 1 年に投稿した日を数える（時刻だけを使う）
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { ndk } from "./ndk";

const YEAR = 365 * 86400;
const PAGE = 500;
/** さかのぼる回数の上限（よく投稿する人でも取りすぎないように） */
const MAX_PAGES = 8;
const PAGE_WAIT_MS = 7000;

/** その日の端末の日付（YYYY-MM-DD） */
export function dayKey(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export type Diary = { counts: Map<string, number>; total: number; loading: boolean };

function fetchPage(pubkey: string, since: number, until: number): Promise<{ id: string; at: number }[]> {
  return new Promise((resolve) => {
    const times: { id: string; at: number }[] = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub.stop();
      resolve(times);
    };
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Text], authors: [pubkey], since, until, limit: PAGE },
      {
        closeOnEose: true,
        // 日付を数えるだけなので確かめない
        skipVerification: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        // 署名を確かめずに数えるだけなので、端末のキャッシュに残さない（NDK はキャッシュから読むときに確かめないので、
        // 残すと偽物がほかの画面に本物として出る）
        dontSaveToCache: true,
        onEvent: (e: NDKEvent) => {
          if (e.created_at) times.push({ id: e.id, at: e.created_at });
        },
        onEose: finish,
      },
    );
    const timer = setTimeout(finish, PAGE_WAIT_MS);
  });
}

/** days：何日さかのぼって数えるか（プロフィールの名刺の小さなマス目は短く、日記のタブは 1 年） */
export function useDiary(pubkey: string, days = 365, maxPages = MAX_PAGES): Diary {
  const [state, setState] = useState<Diary & { pubkey: string }>(() => ({ pubkey, counts: new Map(), total: 0, loading: true }));
  useEffect(() => {
    let alive = true;
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    const now = Math.floor(Date.now() / 1000);
    const since = now - Math.min(days * 86400, YEAR);
    void (async () => {
      let until = now + 60;
      for (let page = 0; page < maxPages && alive; page++) {
        const times = await fetchPage(pubkey, since, until);
        if (!alive) return;
        let oldest = until;
        // いくつものリレーから同じ投稿が届くので、id で 1 回だけ数える
        for (const { id, at } of times) {
          oldest = Math.min(oldest, at);
          if (seen.has(id)) continue;
          seen.add(id);
          const day = dayKey(at);
          counts.set(day, (counts.get(day) ?? 0) + 1);
        }
        // リレーは 1 回に返す数を絞ることがあるので、半分以上返ってきたらまださかのぼる
        const more = times.length >= PAGE / 2 && oldest > since;
        setState({ pubkey, counts: new Map(counts), total: seen.size, loading: more });
        if (!more) return;
        until = oldest - 1;
      }
      if (alive) setState((s) => ({ ...s, loading: false }));
    })();
    return () => {
      alive = false;
    };
  }, [pubkey, days, maxPages]);
  return state.pubkey === pubkey ? state : { counts: new Map(), total: 0, loading: true };
}
