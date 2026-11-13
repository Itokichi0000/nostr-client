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

/** 日本時間の日付（YYYY-MM-DD） */
export function jstDayKey(sec: number): string {
  const d = new Date(sec * 1000 + 9 * 3600_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** 日本時間の朝（5〜10 時）の投稿か（ラジオ体操のハンコ。components/profile/RadioTaiso.tsx） */
const isMorning = (sec: number) => {
  const h = Math.floor(((sec + 9 * 3600) % 86400) / 3600);
  return h >= 5 && h < 10;
};

/** 曜日（月曜が 0）と時（0〜23）の組の番号。端末の時刻で数える */
export const slotOf = (sec: number) => {
  const d = new Date(sec * 1000);
  return ((d.getDay() + 6) % 7) * 24 + d.getHours();
};
const SLOTS = 7 * 24;

/**
 * counts：端末の日付ごとの投稿の数。mornings：日本時間の朝（5〜10 時）に投稿した日（日本時間の日付）。
 * slots：曜日（月曜が 0）× 時（0〜23）ごとの投稿の数（長さ 168、slotOf の番号。端末の時刻）。
 * 長い期間から短い期間を切り出すときは日付ごとの数しか切り出せないので、slots は数えた期間ぶんのまま
 */
export type Diary = { counts: Map<string, number>; mornings: Set<string>; slots: number[]; total: number; loading: boolean };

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
 * 同じ人・同じ期間で数え終えたものを使う
 */
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; days: number; maxPages: number; counts: Map<string, number>; mornings: Set<string>; slots: number[] }>();

function cached(pubkey: string, days: number, maxPages: number): Diary | null {
  const now = Date.now();
  for (const [key, c] of cache) {
    if (now - c.at > CACHE_MS) {
      cache.delete(key);
      continue;
    }
    // 時間帯（slots）は日付で切り出せないので、同じ期間のものだけを使う（いまは名刺とラジオたいそうが同じ期間で聞く）
    if (!key.startsWith(`${pubkey}|`) || c.days !== days || c.maxPages < maxPages) continue;
    const since = Math.floor(now / 1000) - Math.min(days * 86400, YEAR);
    const from = dayKey(since);
    const counts = new Map([...c.counts].filter(([day]) => day >= from));
    const jstFrom = jstDayKey(since);
    const mornings = new Set([...c.mornings].filter((day) => day >= jstFrom));
    let total = 0;
    for (const n of counts.values()) total += n;
    return { counts, mornings, slots: c.slots, total, loading: false };
  }
  return null;
}

function remember(pubkey: string, days: number, maxPages: number, counts: Map<string, number>, mornings: Set<string>, slots: number[]) {
  cache.set(`${pubkey}|${days}|${maxPages}`, { at: Date.now(), days, maxPages, counts, mornings, slots });
  if (cache.size > 30) cache.delete(cache.keys().next().value as string);
}

type Loader = { state: Omit<Diary, "loading"> & { loading: boolean }; listeners: Set<(d: Diary) => void>; alive: boolean };
/**
 * 数えている途中のもの。同じ人・同じ期間を、同じ画面の 2 つの部品（名刺ののろしの記録・ラジオ体操のカード）が同時に聞いても、
 * リレーへの問い合わせは 1 回だけにする
 */
const loaders = new Map<string, Loader>();

function load(pubkey: string, days: number, maxPages: number, listener: (d: Diary) => void): () => void {
  const key = `${pubkey}|${days}|${maxPages}`;
  let loader = loaders.get(key);
  if (!loader) {
    const l: Loader = { state: { counts: new Map(), mornings: new Set(), slots: new Array<number>(SLOTS).fill(0), total: 0, loading: true }, listeners: new Set(), alive: true };
    loader = l;
    loaders.set(key, l);
    const emit = () => [...l.listeners].forEach((fn) => fn(l.state));
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    const mornings = new Set<string>();
    const slots = new Array<number>(SLOTS).fill(0);
    const now = Math.floor(Date.now() / 1000);
    const since = now - Math.min(days * 86400, YEAR);
    const finish = () => {
      if (loaders.get(key) === l) loaders.delete(key);
      if (!l.alive) return;
      remember(pubkey, days, maxPages, counts, mornings, slots);
      l.state = { ...l.state, loading: false };
      emit();
    };
    void (async () => {
      let until = now + 60;
      for (let page = 0; page < maxPages && l.alive; page++) {
        const times = await fetchPage(pubkey, since, until, page === 0);
        if (!l.alive) return;
        let oldest = until;
        // いくつものリレーから同じ投稿が届くので、id で 1 回だけ数える
        for (const { id, at } of times) {
          oldest = Math.min(oldest, at);
          if (seen.has(id)) continue;
          seen.add(id);
          const day = dayKey(at);
          counts.set(day, (counts.get(day) ?? 0) + 1);
          if (isMorning(at)) mornings.add(jstDayKey(at));
          slots[slotOf(at)] += 1;
        }
        // リレーは 1 回に返す数を絞ることがあるので、半分以上返ってきたらまださかのぼる
        const more = times.length >= PAGE / 2 && oldest > since;
        l.state = { counts: new Map(counts), mornings: new Set(mornings), slots: [...slots], total: seen.size, loading: more };
        if (!more) return finish();
        emit();
        until = oldest - 1;
      }
      finish();
    })();
  }
  const l = loader;
  l.listeners.add(listener);
  if (l.state.total > 0) listener(l.state);
  return () => {
    l.listeners.delete(listener);
    // だれも聞いていなければ、さかのぼるのをやめる
    if (l.listeners.size === 0 && l.state.loading) {
      l.alive = false;
      if (loaders.get(key) === l) loaders.delete(key);
    }
  };
}

const EMPTY = (): Diary => ({ counts: new Map(), mornings: new Set(), slots: new Array<number>(SLOTS).fill(0), total: 0, loading: true });

/** days：何日さかのぼって数えるか（プロフィールの名刺の小さなマス目は短く、日記のタブは 1 年） */
export function useDiary(pubkey: string, days = 365, maxPages = MAX_PAGES): Diary {
  const [state, setState] = useState<Diary & { pubkey: string }>(() => ({ pubkey, ...(cached(pubkey, days, maxPages) ?? EMPTY()) }));
  useEffect(() => {
    if (cached(pubkey, days, maxPages)) return;
    return load(pubkey, days, maxPages, (d) => setState({ pubkey, ...d }));
  }, [pubkey, days, maxPages]);
  if (state.pubkey === pubkey && !state.loading) return state;
  return cached(pubkey, days, maxPages) ?? (state.pubkey === pubkey ? state : EMPTY());
}
