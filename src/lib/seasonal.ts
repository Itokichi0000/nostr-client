// 季節の行事の空（お花見・七夕・十五夜・大晦日・お正月）。日本時間の日付で決め、
// その日にアプリを開いて最初の 1 回だけ（端末に覚える）ホームの空に上げる（lib/skyShows.ts の順番待ち）
import { NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";
import { useEffect } from "react";

import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { dayKey, japanDay, japanMidnight, monthDay, type JapanDay } from "./japanDate";
import { kv } from "./kv";
import { usePrefs } from "./prefs";
import { enqueueSkyShow } from "./skyShows";

export type SeasonalEvent = "hanami" | "tanabata" | "tsukimi" | "joya" | "shogatsu";

/**
 * 中秋の名月（十五夜）の日（日本時間）。旧暦 8 月 15 日なので、毎年ちがう日になる。
 * 表にない年は出さない（年が足りなくなったら足す）
 */
export const TSUKIMI_DAYS: Record<number, [number, number]> = {
  2025: [10, 6],
  2026: [9, 25],
  2027: [9, 15],
  2028: [10, 3],
  2029: [9, 22],
  2030: [9, 12],
  2031: [10, 1],
  2032: [9, 19],
  2033: [9, 8],
  2034: [9, 27],
  2035: [9, 16],
};

/** 十五夜の日のまわり（前の日から次の日まで）か */
function nearTsukimi(day: JapanDay): boolean {
  const md = TSUKIMI_DAYS[day.y];
  if (!md) return false;
  const moon = Date.UTC(day.y, md[0] - 1, md[1]);
  const today = Date.UTC(day.y, day.m - 1, day.d);
  return Math.abs(today - moon) <= 86_400_000;
}

/** その日の行事（なければ null） */
export function seasonalEventOn(day: JapanDay): SeasonalEvent | null {
  const md = monthDay(day);
  if (md >= 101 && md <= 103) return "shogatsu";
  if (md >= 320 && md <= 415) return "hanami";
  if (md >= 701 && md <= 707) return "tanabata";
  if (md === 1231) return "joya";
  if (nearTsukimi(day)) return "tsukimi";
  return null;
}

/** 除夜の鐘の数の上限 */
export const JOYA_MAX = 108;

const SHOWN_KEY = "noroshi.seasonal.shown";

function shownDay(): string | null {
  try {
    return kv.getItem(SHOWN_KEY);
  } catch {
    return null;
  }
}

function markShown(key: string) {
  try {
    kv.setItem(SHOWN_KEY, key);
  } catch {
    // 覚えられなくても、演出は上げる
  }
}

/** その日（日本時間）の自分の投稿・リポスト・反応の数（除夜の鐘の数）。数えるだけなので署名は確かめない */
function countToday(me: string, day: JapanDay): Promise<number> {
  return new Promise((resolve) => {
    const ids = new Set<string>();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub.stop();
      resolve(Math.min(JOYA_MAX, ids.size));
    };
    const sub = ndk.subscribe(
      { kinds: [1, 6, 7], authors: [me], since: japanMidnight(day), limit: 200 },
      {
        closeOnEose: true,
        groupable: false,
        skipVerification: true,
        dontSaveToCache: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        onEvent: (e) => void ids.add(e.id),
        onEose: finish,
      },
    );
    const timer = setTimeout(finish, 5000);
  });
}

/** ホームに置く：今日が行事の日で、まだ上げていなければ空に上げる（1 日 1 回） */
export function useSeasonalShow() {
  const on = usePrefs((p) => p.seasonalShows);
  const me = useAccount((s) => s.pubkey);
  useEffect(() => {
    if (!on || !me) return;
    const today = japanDay();
    const event = seasonalEventOn(today);
    if (!event) return;
    const key = dayKey(today);
    if (shownDay() === key) return;
    let cancelled = false;
    void (async () => {
      const count = event === "joya" ? await countToday(me, today) : undefined;
      if (cancelled) return;
      markShown(key);
      enqueueSkyShow({ id: `seasonal:${key}`, kind: "seasonal", event, count });
    })();
    return () => {
      cancelled = true;
    };
  }, [on, me]);
}
