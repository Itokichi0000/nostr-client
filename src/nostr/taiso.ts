// ラジオたいそう皆勤賞（NIP-58 のバッジ）。贈るのは server/ の見張り番（npm run taiso）で、公式アカウントの名前。
// アプリは、カードに「あと何日」を出し、もらった人に皆勤賞の印を出し、公式アカウントには贈った人の一覧を出す。
// sats はアプリの中で約束しない（App Store のガイドライン 3.1.5）。公式アカウントの持ち主が、一覧から手で Zap する
import { NDKSubscriptionCacheUsage, nip19, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import config from "@/config/taiso.json";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";

const HEX64 = /^[0-9a-f]{64}$/;

/** 公式アカウント（src/config/taiso.json の official。空のあいだは皆勤賞のしくみを出さない） */
export const TAISO_OFFICIAL: string | null = (() => {
  // 自動の確認は EXPO_PUBLIC_TAISO_OFFICIAL で渡す（ふだんは src/config/taiso.json）
  const s = String(process.env.EXPO_PUBLIC_TAISO_OFFICIAL || config.official || "").trim();
  if (HEX64.test(s)) return s;
  try {
    const d = nip19.decode(s);
    if (d.type === "npub") return d.data as string;
  } catch {
    // 空・読めないときは null
  }
  return null;
})();

/** 何日続いたら皆勤賞か（サーバーの TAISO_DAYS と合わせる） */
export const TAISO_DAYS = Math.max(2, Number(config.days) || 10);
export const TAISO_COORD = TAISO_OFFICIAL ? `30009:${TAISO_OFFICIAL}:${config.badge}` : null;

/** 1 日前（YYYY-MM-DD） */
const prevDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);

/** 続いた日数。今朝まだなら昨日からさかのぼる（server/src/taiso.js の streakOf と同じ） */
export function streakOf(days: Set<string>, today: string): number {
  let day = days.has(today) ? today : prevDay(today);
  let n = 0;
  while (days.has(day)) {
    n++;
    day = prevDay(day);
  }
  return n;
}

function once(filter: Parameters<typeof ndk.subscribe>[0], ms = 8000): Promise<NDKEvent[]> {
  return new Promise((resolve) => {
    const got: NDKEvent[] = [];
    const sub = ndk.subscribe(filter, {
      closeOnEose: true,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) => got.push(e),
      onEose: () => resolve(got),
    });
    setTimeout(() => {
      sub.stop();
      resolve(got);
    }, ms);
  });
}

/** 公式アカウントが出した、皆勤賞の贈りもの（署名を確かめたものだけ） */
async function genuineAwards(filter: Parameters<typeof ndk.subscribe>[0]): Promise<NDKEvent[]> {
  if (!TAISO_OFFICIAL || !TAISO_COORD) return [];
  const out: NDKEvent[] = [];
  for (const e of await once(filter)) {
    if (e.pubkey !== TAISO_OFFICIAL || !e.tags.some((t) => t[0] === "a" && t[1] === TAISO_COORD)) continue;
    if (await verified(e)) out.push(e);
  }
  return out;
}

const KEEP_MS = 10 * 60_000;
const holderCache = new Map<string, { at: number; at8: number | null }>();

/** その人が皆勤賞をもらったか（もらった時刻の秒。もらっていなければ null、調べているあいだは undefined）。10 分おぼえる */
export function useTaisoAward(pubkey: string | undefined): number | null | undefined {
  const [st, setSt] = useState<{ key?: string; at: number | null }>({ at: null });
  useEffect(() => {
    if (!pubkey || !TAISO_OFFICIAL) return;
    const hit = holderCache.get(pubkey);
    if (hit && Date.now() - hit.at < KEEP_MS) return;
    let alive = true;
    void genuineAwards({ kinds: [8], authors: [TAISO_OFFICIAL], "#a": [TAISO_COORD!], "#p": [pubkey], limit: 5 }).then((list) => {
      const mine = list.filter((e) => e.tags.some((t) => t[0] === "p" && t[1] === pubkey));
      const at8 = mine.length > 0 ? Math.min(...mine.map((e) => e.created_at ?? 0)) : null;
      holderCache.set(pubkey, { at: Date.now(), at8 });
      if (alive) setSt({ key: pubkey, at: at8 });
    });
    return () => {
      alive = false;
    };
  }, [pubkey]);
  if (!pubkey || !TAISO_OFFICIAL) return null;
  if (st.key === pubkey) return st.at;
  const hit = holderCache.get(pubkey);
  return hit ? hit.at8 : undefined;
}

export type Awardee = { pubkey: string; at: number };

/** 皆勤賞をもらった人（新しい順）。公式アカウントの「皆勤賞の人」の画面で使う */
export function useTaisoAwardees(nonce = 0): { list: Awardee[]; loading: boolean } {
  const [st, setSt] = useState<{ key: number; list: Awardee[] } | null>(null);
  useEffect(() => {
    if (!TAISO_OFFICIAL) return;
    let alive = true;
    void genuineAwards({ kinds: [8], authors: [TAISO_OFFICIAL], "#a": [TAISO_COORD!], limit: 500 }).then((list) => {
      const seen = new Map<string, number>();
      for (const e of list)
        for (const t of e.tags) if (t[0] === "p" && HEX64.test(t[1] ?? "") && !seen.has(t[1])) seen.set(t[1], e.created_at ?? 0);
      if (alive) setSt({ key: nonce, list: [...seen].map(([pubkey, at]) => ({ pubkey, at })).sort((a, b) => b.at - a.at) });
    });
    return () => {
      alive = false;
    };
  }, [nonce]);
  return st?.key === nonce ? { list: st.list, loading: false } : { list: [], loading: !!TAISO_OFFICIAL };
}
