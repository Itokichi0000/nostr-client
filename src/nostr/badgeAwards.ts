// バッジの画面・まとめの画面で使う読み込み（NIP-58）：
// - そのバッジをもらった人（定義を作った人が署名した証だけ。取り消された証は除く）と、プロフィールに飾っている人の数
// - 自分が贈った証（贈った相手・取り消し）
// - フォローしている人が作ったバッジ・もらったバッジ（さがす）
// どれも 10 分おぼえる（開くたびに問い合わせ直さない）。人の名前と一緒に出すものは署名を確かめてから
import { NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";

import { onMemoryPressure } from "@/lib/memoryTrim";

import {
  awardCoord,
  BADGE_AWARD_KIND,
  BADGE_DEF_KIND,
  BADGE_SET_KIND,
  badgeCoord,
  freshOr,
  isGenuineAward,
  latestDefs,
  parseBadgeCoord,
  PROFILE_BADGES_KIND,
  revokedAmong,
  toBadge,
  useRevokedAwards,
  type Badge,
} from "./badges";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";

const KEEP_MS = 10 * 60_000;
/** 1 つのバッジで読む証の数 */
const AWARD_LIMIT = 300;
/** 飾っている人を数えるのに読む一覧の数 */
const HOLDER_LIMIT = 500;
const HEX64 = /^[0-9a-f]{64}$/;

type Cached<T> = { at: number; value: T };
function memo<T>(map: Map<string, Cached<T>>, key: string): T | undefined {
  const hit = map.get(key);
  return hit && Date.now() - hit.at < KEEP_MS ? hit.value : undefined;
}
function keep<T>(map: Map<string, Cached<T>>, key: string, value: T, max = 40) {
  map.delete(key);
  map.set(key, { at: Date.now(), value });
  while (map.size > max) map.delete(map.keys().next().value as string);
}

function once(filter: Parameters<typeof ndk.subscribe>[0], ms = 8000): Promise<NDKEvent[]> {
  return new Promise((resolve) => {
    const got = new Map<string, NDKEvent>();
    let sub: { stop: () => void } | undefined;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      resolve([...got.values()]);
    };
    const timer = setTimeout(finish, ms);
    sub = ndk.subscribe(filter, { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: (e) => got.set(e.id, e), onEose: finish });
    if (done) sub.stop();
  });
}

/** 証の受け取った人（形の正しい公開鍵だけ） */
const recipientsOf = (award: NDKEvent) => [...new Set(award.tags.filter((t) => t[0] === "p" && HEX64.test(t[1] ?? "")).map((t) => t[1]))];

// ─── そのバッジをもらった人 ───

export type BadgeHolder = { pubkey: string; award: NDKEvent; at: number };
export type BadgeAwards = { awards: NDKEvent[]; people: BadgeHolder[]; loading: boolean; /** 読む数の上限に届いた（もっといるかもしれない） */ capped: boolean };

const awardsCache = new Map<string, Cached<{ awards: NDKEvent[]; capped: boolean }>>();
const givenCache = new Map<string, Cached<NDKEvent[]>>();
const holdersCache = new Map<string, Cached<{ n: number; capped: boolean }>>();
const discoverCache = new Map<string, Cached<Discovery>>();
onMemoryPressure((level) => {
  if (level !== "hard") return;
  for (const m of [awardsCache, givenCache, holdersCache, discoverCache] as Map<string, unknown>[]) m.clear();
});

/** 贈った・取り消したあとに読み直す */
export function forgetBadgeAwards(coord?: string, me?: string) {
  if (coord) {
    awardsCache.delete(coord);
    for (const k of holdersCache.keys()) if (k.startsWith(`${coord}:`)) holdersCache.delete(k);
  }
  if (me) {
    givenCache.delete(me);
    for (const k of discoverCache.keys()) if (k.startsWith(`${me}:`)) discoverCache.delete(k);
  }
}

async function loadAwards(coord: string): Promise<{ awards: NDKEvent[]; capped: boolean }> {
  const hit = memo(awardsCache, coord);
  if (hit) return hit;
  const p = parseBadgeCoord(coord);
  if (!p) return { awards: [], capped: false };
  const got = await once({ kinds: [BADGE_AWARD_KIND], authors: [p.issuer], "#a": [coord], limit: AWARD_LIMIT });
  const ok: NDKEvent[] = [];
  // 定義を作った人が署名した、その座標の証だけ（ほかの人が「贈った」ことにしたものは数えない）
  for (const a of got.sort((x, y) => (y.created_at ?? 0) - (x.created_at ?? 0))) if (isGenuineAward(a, coord) && (await verified(a))) ok.push(a);
  const revoked = await revokedAmong(ok);
  const value = { awards: ok.filter((a) => !revoked.has(a.id)), capped: got.length >= AWARD_LIMIT };
  keep(awardsCache, coord, value);
  return value;
}

/** そのバッジをもらった人（新しい順。同じ人が何度ももらっていれば、いちばん早いもの） */
export function useBadgeAwards(coord: string | null, nonce = 0): BadgeAwards {
  const key = `${coord}:${nonce}`;
  const [st, setSt] = useState<{ key: string; awards: NDKEvent[]; capped: boolean } | null>(null);
  useEffect(() => {
    if (!coord) return;
    let alive = true;
    void loadAwards(coord).then((v) => {
      if (alive) setSt({ key, ...v });
    });
    return () => {
      alive = false;
    };
  }, [coord, key]);
  const revoked = useRevokedAwards((s) => s.ids);
  const awards = useMemo(() => (st?.key === key ? st.awards.filter((a) => !revoked[a.id]) : []), [st, key, revoked]);
  const people = useMemo(() => {
    const first = new Map<string, BadgeHolder>();
    for (const a of [...awards].reverse()) for (const pk of recipientsOf(a)) if (!first.has(pk)) first.set(pk, { pubkey: pk, award: a, at: a.created_at ?? 0 });
    return [...first.values()].sort((x, y) => y.at - x.at);
  }, [awards]);
  return { awards, people, loading: !!coord && st?.key !== key, capped: st?.key === key && st.capped };
}

/**
 * そのバッジをプロフィールに飾っている人の数（kind 10008・30008 に、その座標と本物の証の組があり、その証をもらった本人のもの）。
 * 数えるだけなので署名は確かめず、端末のキャッシュに残さず読まない（10-18・10-58 章）。人の名前とは一緒に出さない
 */
export function useBadgeHolderCount(coord: string | null, awards: NDKEvent[], ready: boolean): { n: number; capped: boolean } | null {
  const ids = useMemo(() => awards.map((a) => a.id).join(","), [awards]);
  const [st, setSt] = useState<{ key: string; n: number; capped: boolean } | null>(null);
  const key = `${coord}:${ids}`;
  const cached = coord && ready ? memo(holdersCache, key) : undefined;
  useEffect(() => {
    if (!coord || !ready || awards.length === 0 || memo(holdersCache, key)) return;
    const byAward = new Map(awards.map((a) => [a.id, new Set(recipientsOf(a))]));
    const holders = new Set<string>();
    const seen = new Set<string>();
    let done = false;
    let sub: { stop: () => void } | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      const v = { n: holders.size, capped: seen.size >= HOLDER_LIMIT };
      keep(holdersCache, key, v, 60);
      setSt({ key, ...v });
    };
    const timer = setTimeout(finish, 8000);
    sub = ndk.subscribe(
      { kinds: [PROFILE_BADGES_KIND, BADGE_SET_KIND], "#a": [coord], limit: HOLDER_LIMIT },
      {
        closeOnEose: true,
        skipVerification: true,
        dontSaveToCache: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        onEvent: (e: NDKEvent) => {
          if (seen.has(e.id)) return;
          seen.add(e.id);
          const i = e.tags.findIndex((t) => t[0] === "a" && t[1] === coord);
          const next = i >= 0 ? e.tags[i + 1] : undefined;
          if (next?.[0] === "e" && byAward.get(next[1])?.has(e.pubkey)) holders.add(e.pubkey);
        },
        onEose: finish,
      },
    );
    if (done) sub.stop();
    return () => {
      done = true;
      clearTimeout(timer);
      sub?.stop();
    };
    // awards は ids（key）で見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coord, key, ready]);
  if (!coord || !ready) return null;
  if (awards.length === 0) return { n: 0, capped: false };
  if (cached) return cached;
  return st?.key === key ? { n: st.n, capped: st.capped } : null;
}

// ─── 自分が贈った証 ───

export type GivenAward = { award: NDKEvent; coord: string; recipients: string[]; at: number };

async function loadGiven(me: string): Promise<NDKEvent[]> {
  const hit = memo(givenCache, me);
  if (hit) return hit;
  const got = await once({ kinds: [BADGE_AWARD_KIND], authors: [me], limit: AWARD_LIMIT });
  const ok: NDKEvent[] = [];
  for (const a of got.sort((x, y) => (y.created_at ?? 0) - (x.created_at ?? 0))) {
    const c = awardCoord(a);
    if (a.pubkey === me && c && (await verified(a))) ok.push(a);
  }
  const revoked = await revokedAmong(ok);
  const list = ok.filter((a) => !revoked.has(a.id));
  keep(givenCache, me, list, 5);
  return list;
}

/** 自分が贈った証（新しい順。取り消したものは除く） */
export function useGivenAwards(me: string | null, nonce = 0): { list: GivenAward[]; loading: boolean } {
  const key = `${me}:${nonce}`;
  const [st, setSt] = useState<{ key: string; list: NDKEvent[] } | null>(null);
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void loadGiven(me).then((list) => {
      if (alive) setSt({ key, list });
    });
    return () => {
      alive = false;
    };
  }, [me, key]);
  const revoked = useRevokedAwards((s) => s.ids);
  // 読み直しのあいだは前の一覧を出したまま（同じアカウントのとき）
  const usable = st && (st.key === key || st.key.startsWith(`${me}:`)) ? st : null;
  const list = useMemo(
    () =>
      usable
        ? usable.list.filter((a) => !revoked[a.id]).map((a) => ({ award: a, coord: awardCoord(a)!, recipients: recipientsOf(a), at: a.created_at ?? 0 }))
        : [],
    [usable, revoked],
  );
  return { list, loading: !!me && st?.key !== key };
}

/** 自分のバッジを、それぞれ何人に贈ったか（座標 → 受け取った人） */
export function useAwardedTo(me: string | null, nonce = 0): Map<string, Set<string>> {
  const { list } = useGivenAwards(me, nonce);
  return useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const g of list) {
      const set = map.get(g.coord) ?? new Set<string>();
      for (const p of g.recipients) set.add(p);
      map.set(g.coord, set);
    }
    return map;
  }, [list]);
}

// ─── さがす：フォローしている人のバッジ ───

export type DiscoveredBadge = { badge: Badge; /** そのバッジをもらった、フォローしている人（新しい順） */ people: string[]; at: number };
export type Discovery = { made: Badge[]; received: DiscoveredBadge[] };

/** フォローしている人に聞く数（多すぎると 1 つの問い合わせが大きくなる） */
const MAX_AUTHORS = 300;

async function loadDiscovery(me: string, follows: string[]): Promise<Discovery> {
  const key = `${me}:${follows.length}`;
  const hit = memo(discoverCache, key);
  if (hit) return hit;
  const authors = follows.filter((p) => HEX64.test(p) && p !== me).slice(0, MAX_AUTHORS);
  if (authors.length === 0) return { made: [], received: [] };
  const [defs, awards] = await Promise.all([
    once({ kinds: [BADGE_DEF_KIND], authors, limit: 80 }),
    once({ kinds: [BADGE_AWARD_KIND], "#p": authors, limit: 200 }),
  ]);
  const followSet = new Set(authors);
  // フォローしている人が作ったもの（座標ごとに、確かめた新しい版）
  const newest = new Map<string, NDKEvent>();
  for (const e of defs.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) {
    if (e.kind !== BADGE_DEF_KIND || !followSet.has(e.pubkey)) continue;
    const c = badgeCoord(e.pubkey, e.tagValue("d") ?? "");
    if (newest.has(c) || newest.size >= 40) continue;
    if (await verified(e)) newest.set(c, e);
  }
  const made = [...newest.values()].map((e) => freshOr(toBadge(e)));
  // フォローしている人がもらったもの（作った人が出した証だけ）
  const candidates: NDKEvent[] = [];
  const coordsSeen = new Set<string>();
  for (const a of awards.sort((x, y) => (y.created_at ?? 0) - (x.created_at ?? 0))) {
    const c = awardCoord(a);
    if (!c || !recipientsOf(a).some((p) => followSet.has(p)) || (!coordsSeen.has(c) && coordsSeen.size >= 40)) continue;
    if (!(await verified(a))) continue;
    coordsSeen.add(c);
    candidates.push(a);
  }
  // 出した本人が取り消した証は数えない
  const revoked = await revokedAmong(candidates);
  const byCoord = new Map<string, { people: string[]; at: number }>();
  for (const a of candidates) {
    if (revoked.has(a.id)) continue;
    const c = awardCoord(a)!;
    const people = recipientsOf(a).filter((p) => followSet.has(p));
    const cur = byCoord.get(c) ?? { people: [], at: a.created_at ?? 0 };
    for (const p of people) if (!cur.people.includes(p)) cur.people.push(p);
    byCoord.set(c, cur);
  }
  const found = await latestDefs([...byCoord.keys()]);
  const received: DiscoveredBadge[] = [];
  for (const [c, v] of byCoord) {
    const badge = found.get(c);
    if (badge) received.push({ badge, people: v.people, at: v.at });
  }
  const value = { made, received: received.sort((a, b) => b.at - a.at) };
  keep(discoverCache, key, value, 4);
  return value;
}

/** フォローしている人が作ったバッジ・もらったバッジ（新しい順、それぞれ 40 まで） */
export function useBadgeDiscovery(me: string | null, follows: string[], enabled: boolean): Discovery & { loading: boolean } {
  const key = `${me}:${follows.length}`;
  const [st, setSt] = useState<{ key: string; value: Discovery } | null>(null);
  useEffect(() => {
    if (!me || !enabled) return;
    let alive = true;
    void loadDiscovery(me, follows).then((value) => {
      if (alive) setSt({ key, value });
    });
    return () => {
      alive = false;
    };
    // フォローの中身ではなく、数で見る（フォローの集まりは描くたびに作り直される）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, key, enabled]);
  if (st?.key === key) return { ...st.value, loading: false };
  return { made: [], received: [], loading: !!me && enabled };
}
