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

function fetchPage(pubkey: string, since: number, until: number, first: boolean): Promise<{ id: string; at: number }[]> {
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
        // さかのぼる 2 回目からは端末のキャッシュを読まない（iPhone 版のキャッシュは until・件数の上限を使わず、そのたびに全部を読む。10-18 章）
        cacheUsage: first ? NDKSubscriptionCacheUsage.PARALLEL : NDKSubscriptionCacheUsage.ONLY_RELAY,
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

/**
 * 数え終えた結果を 10 分おぼえる（プロフィールのタブを替えるたびに見出しが作り直され、そのたびに数え直していた）。
 * 長い期間で数え終えたものがあれば、短い期間はそこから切り出す（名刺の 20 週と日記のタブの 1 年）
 */
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; days: number; maxPages: number; counts: Map<string, number> }>();

function cached(pubkey: string, days: number, maxPages: number): Diary | null {
  const now = Date.now();
  for (const [key, c] of cache) {
    if (now - c.at > CACHE_MS) {
      cache.delete(key);
      continue;
    }
    if (!key.startsWith(`${pubkey}|`) || c.days < days || c.maxPages < maxPages) continue;
    const from = dayKey(Math.floor(now / 1000) - Math.min(days * 86400, YEAR));
    const counts = new Map([...c.counts].filter(([day]) => day >= from));
    let total = 0;
    for (const n of counts.values()) total += n;
    return { counts, total, loading: false };
  }
  return null;
}

function remember(pubkey: string, days: number, maxPages: number, counts: Map<string, number>) {
  cache.set(`${pubkey}|${days}|${maxPages}`, { at: Date.now(), days, maxPages, counts });
  if (cache.size > 30) cache.delete(cache.keys().next().value as string);
}

/** days：何日さかのぼって数えるか（プロフィールの名刺の小さなマス目は短く、日記のタブは 1 年） */
export function useDiary(pubkey: string, days = 365, maxPages = MAX_PAGES): Diary {
  const [state, setState] = useState<Diary & { pubkey: string }>(() => ({ pubkey, ...(cached(pubkey, days, maxPages) ?? { counts: new Map(), total: 0, loading: true }) }));
  useEffect(() => {
    if (cached(pubkey, days, maxPages)) return;
    let alive = true;
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    const now = Math.floor(Date.now() / 1000);
    const since = now - Math.min(days * 86400, YEAR);
    void (async () => {
      let until = now + 60;
      for (let page = 0; page < maxPages && alive; page++) {
        const times = await fetchPage(pubkey, since, until, page === 0);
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
        if (!more) {
          remember(pubkey, days, maxPages, counts);
          return;
        }
        until = oldest - 1;
      }
      if (!alive) return;
      remember(pubkey, days, maxPages, counts);
      setState((s) => ({ ...s, loading: false }));
    })();
    return () => {
      alive = false;
    };
  }, [pubkey, days, maxPages]);
  if (state.pubkey === pubkey && !state.loading) return state;
  return cached(pubkey, days, maxPages) ?? (state.pubkey === pubkey ? state : { counts: new Map(), total: 0, loading: true });
}
