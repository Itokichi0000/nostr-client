// バッジ（NIP-58）。プロフィールに出すバッジは本人の kind 10008（新しい形）か、古い kind 30008（d=profile_badges）に、
// バッジの定義（kind 30009 の座標）と、受け取った証（kind 8 の id）の組で並ぶ（並びの順に出す）。
// 読むときは 10008 を先に見て、なければ 30008。書くときは両方に書く（新しいクライアントにも古いクライアントにも出るように）。
// 証は、定義を作った人が出していて、その人宛て（p）のものだけを本物とみなす。
// もらったバッジを飾る・並べ替えるのはプロフィールの編集、作って贈るのは /badges
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { kv } from "@/lib/kv";

import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent } from "./signers";

const PROFILE_BADGES = 30008 as NDKKind;
/** NIP-58 の新しい形のプロフィールのバッジ（置き換え型、d タグなし。Amethyst の ProfileBadgesEvent） */
const PROFILE_BADGES_LIST = 10008 as NDKKind;
const DEFINITION = 30009 as NDKKind;
const AWARD = 8 as NDKKind;

export type Badge = { coord: string; name: string; description?: string; image?: string; thumb?: string; issuer: string };

const MAX_BADGES = 24;

function once(filter: Parameters<typeof ndk.subscribe>[0]): Promise<NDKEvent[]> {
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
    }, 8000);
  });
}

/** 署名を確かめられたもののうち、いちばん新しいもの（なければ null） */
async function newestVerified(events: NDKEvent[]): Promise<NDKEvent | null> {
  for (const e of [...events].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) if (await verified(e)) return e;
  return null;
}

const httpsOr = (u: string | undefined) => (u && /^https:\/\//.test(u) ? u : undefined);

/**
 * プロフィールに飾るバッジの一覧：kind 10008 があればそれ、なければ古い kind 30008（d=profile_badges）。
 * どちらも、確かめてから新しいものを選ぶ（先に選ぶと、偽の新しい版 1 つで本物の一覧が隠れる）
 */
async function profileBadgeList(pubkey: string): Promise<NDKEvent | null> {
  const got = (
    await once([
      { kinds: [PROFILE_BADGES_LIST], authors: [pubkey] },
      { kinds: [PROFILE_BADGES], authors: [pubkey], "#d": ["profile_badges"] },
    ])
  ).filter((e) => e.pubkey === pubkey);
  const fresh = await newestVerified(got.filter((e) => e.kind === PROFILE_BADGES_LIST));
  return fresh ?? (await newestVerified(got.filter((e) => e.kind === PROFILE_BADGES && e.tagValue("d") === "profile_badges")));
}

/** プロフィールに飾っているバッジ（kind 10008 か 30008 の並びの順）。証と定義を確かめたものだけ */
async function loadProfileBadges(pubkey: string): Promise<Badge[]> {
  const list = await profileBadgeList(pubkey);
  if (!list) return [];
  // a（定義）と、その直後の e（証）の組
  const pairs: { coord: string; award: string }[] = [];
  for (let i = 0; i < list.tags.length - 1; i++) {
    const [a, b] = [list.tags[i], list.tags[i + 1]];
    if (a[0] === "a" && a[1]?.startsWith("30009:") && b[0] === "e" && b[1]) pairs.push({ coord: a[1], award: b[1] });
  }
  const chosen = pairs.slice(0, MAX_BADGES);
  if (chosen.length === 0) return [];
  const [awards, defs] = await Promise.all([
    once({ kinds: [AWARD], ids: chosen.map((p) => p.award) }),
    once(
      chosen.map((p) => {
        const [, issuer, ...d] = p.coord.split(":");
        return { kinds: [DEFINITION], authors: [issuer], "#d": [d.join(":")] };
      }),
    ),
  ]);
  const out: Badge[] = [];
  for (const p of chosen) {
    const [, issuer, ...d] = p.coord.split(":");
    const award = awards.find((x) => x.id === p.award);
    if (!award || award.pubkey !== issuer || !award.tags.some((t) => t[0] === "a" && t[1] === p.coord)) continue;
    if (!award.tags.some((t) => t[0] === "p" && t[1] === pubkey)) continue;
    const def = await newestVerified(defs.filter((x) => x.pubkey === issuer && x.tagValue("d") === d.join(":")));
    if (!def || !(await verified(award))) continue;
    out.push(toBadge(def));
  }
  return out;
}

export type HeldBadges = { list: Badge[]; /** 本人が選んで飾っているもの（false はもらったものを新しい順に） */ chosen: boolean; loading: boolean };

/**
 * その人が持っているバッジ。プロフィールに飾っているものがあればその並びで、なければもらったバッジ（定義を作った人が出した証だけ、新しい順）
 */
export function useHeldBadges(pubkey: string | undefined): HeldBadges {
  const [st, setSt] = useState<HeldBadges & { key?: string }>({ list: [], chosen: false, loading: true });
  useEffect(() => {
    if (!pubkey) return;
    let alive = true;
    void (async () => {
      const shown = await loadProfileBadges(pubkey);
      if (shown.length > 0) {
        if (alive) setSt({ key: pubkey, list: shown, chosen: true, loading: false });
        return;
      }
      const received = await receivedBadges(pubkey, 100);
      if (alive) setSt({ key: pubkey, list: received.slice(0, MAX_BADGES).map((r) => r.badge), chosen: false, loading: false });
    })();
    return () => {
      alive = false;
    };
  }, [pubkey]);
  return st.key === pubkey ? st : { list: [], chosen: false, loading: !!pubkey };
}

// ─── もらったバッジを飾る・自分でバッジを作って贈る ───

export type Received = { award: NDKEvent; badge: Badge };

function toBadge(def: NDKEvent): Badge {
  const d = def.tagValue("d") ?? "";
  return {
    coord: `30009:${def.pubkey}:${d}`,
    name: (def.tagValue("name") || d).slice(0, 60),
    description: def.tagValue("description")?.slice(0, 300),
    image: httpsOr(def.tagValue("image")),
    thumb: httpsOr(def.tags.find((t) => t[0] === "thumb")?.[1]),
    issuer: def.pubkey,
  };
}

async function latestDefs(coords: string[]): Promise<Map<string, Badge>> {
  const out = new Map<string, Badge>();
  if (coords.length === 0) return out;
  const defs = await once(
    coords.slice(0, 100).map((c) => {
      const [, issuer, ...d] = c.split(":");
      return { kinds: [DEFINITION], authors: [issuer], "#d": [d.join(":")] };
    }),
  );
  const newest = new Map<string, NDKEvent>();
  // 確かめてから新しいものを選ぶ（偽の新しい版で、本物の定義を隠させない）
  for (const e of defs) {
    const b = `30009:${e.pubkey}:${e.tagValue("d") ?? ""}`;
    const prev = newest.get(b);
    if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) continue;
    if (await verified(e)) newest.set(b, e);
  }
  for (const [c, e] of newest) out.set(c, toBadge(e));
  return out;
}

/** その人がもらったバッジ（定義を作った人が出した証だけ、新しい順。同じバッジは 1 つ） */
async function receivedBadges(pubkey: string, limit: number): Promise<Received[]> {
  const awards = (await once({ kinds: [AWARD], "#p": [pubkey], limit })).filter((a) => a.tags.some((t) => t[0] === "p" && t[1] === pubkey));
  const ok: NDKEvent[] = [];
  for (const a of awards) if (await verified(a)) ok.push(a);
  const coords = [...new Set(ok.flatMap((a) => a.tags.filter((t) => t[0] === "a" && t[1]?.startsWith("30009:")).map((t) => t[1])))];
  const defs = await latestDefs(coords);
  const seen = new Set<string>();
  const list: Received[] = [];
  for (const a of ok.sort((x, y) => (y.created_at ?? 0) - (x.created_at ?? 0))) {
    const coord = a.tags.find((t) => t[0] === "a" && t[1]?.startsWith("30009:"))?.[1];
    const badge = coord ? defs.get(coord) : undefined;
    // 証を出したのが、定義を作った人のときだけ
    if (!coord || !badge || badge.issuer !== a.pubkey || seen.has(coord)) continue;
    seen.add(coord);
    list.push({ award: a, badge });
  }
  return list;
}

export type ReceivedBadges = { list: Received[]; shown: string[]; profileList: NDKEvent | null; loading: boolean };

/** 自分がもらったバッジ（定義を作った人が出した証だけ、新しい順）と、いまプロフィールに飾っているもの（並びの順の座標） */
export function useReceivedBadges(me: string | null, nonce = 0): ReceivedBadges {
  const [st, setSt] = useState<ReceivedBadges & { key: string }>({
    key: "",
    list: [],
    shown: [],
    profileList: null,
    loading: true,
  });
  const key = `${me}:${nonce}`;
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void (async () => {
      // 飾る・外すときにこの一覧を土台にして署名し直すので、確かめたものだけ（10008 を先に、なければ 30008）
      const [list, profileList] = await Promise.all([receivedBadges(me, 300), profileBadgeList(me)]);
      const shown = [...new Set((profileList?.tags ?? []).filter((t) => t[0] === "a" && t[1]).map((t) => t[1]))];
      if (alive) setSt({ key, list, shown, profileList, loading: false });
    })();
    return () => {
      alive = false;
    };
  }, [me, key]);
  return st.key === key ? st : { list: [], shown: [], profileList: null, loading: true };
}

/**
 * プロフィールに飾るバッジを、この並びで保存する（a と e の組）。新しい形の kind 10008 と、古い形の kind 30008（d=profile_badges）の
 * 両方に書く。定義を読めなかったバッジ（received にないもの）は、外すと決めたものでなければ、前の組のまま後ろに残す
 */
export async function saveProfileBadges(current: NDKEvent | null, shown: string[], received: Received[], removed: string[] = []): Promise<NDKEvent> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const old = current?.tags ?? [];
  const oldPairs = new Map<string, string[][]>();
  for (let i = 0; i < old.length; i++) {
    const t = old[i];
    if (t[0] !== "a" || !t[1] || oldPairs.has(t[1])) continue;
    const e = old[i + 1]?.[0] === "e" ? old[i + 1] : null;
    oldPairs.set(t[1], e ? [[...t], [...e]] : [[...t]]);
  }
  const byCoord = new Map(received.map((r) => [r.badge.coord, r]));
  const pairs: string[][] = [];
  const used = new Set<string>();
  for (const coord of shown.slice(0, MAX_BADGES)) {
    const r = byCoord.get(coord);
    const pair = r ? [["a", coord], ["e", r.award.id]] : oldPairs.get(coord);
    if (!pair || used.has(coord)) continue;
    used.add(coord);
    pairs.push(...pair);
  }
  for (const [coord, pair] of oldPairs) if (!used.has(coord) && !removed.includes(coord) && !byCoord.has(coord)) pairs.push(...pair);
  // 土台にした一覧の書き手で署名する（読み込みのあいだにアカウントを切り替えたら、署名しない）
  const author = current?.pubkey ? { pubkey: current.pubkey } : {};
  const after = (current?.created_at ?? 0) + 1;
  // 新しい形（kind 10008、d タグなし）を先に、古い形（kind 30008）をあとに書く
  const ev = new NDKEvent(ndk, { kind: PROFILE_BADGES_LIST, content: "", tags: pairs.map((t) => [...t]), ...author });
  await signAndPublishReplaceable(ev, after);
  const legacy = new NDKEvent(ndk, { kind: PROFILE_BADGES, content: "", tags: [["d", "profile_badges"], ...pairs.map((t) => [...t])], ...author });
  await signAndPublishReplaceable(legacy, after);
  return ev;
}

// ─── 新しくもらったバッジ（端末の中で、見た時刻を覚える） ───

const seenKey = (me: string) => `noroshi.badges.seen.${me}`;

/** この時刻より新しくもらったバッジは「NEW」 */
export function badgesSeenAt(me: string): number {
  return Number(kv.getItem(seenKey(me)) ?? 0) || 0;
}

export function markBadgesSeen(me: string, at: number) {
  if (at > badgesSeenAt(me)) kv.setItem(seenKey(me), String(at));
}

export function forgetBadges(me: string) {
  kv.removeItem(seenKey(me));
}

/** 自分が作ったバッジ */
export function useMyBadgeDefs(me: string | null, nonce = 0): { list: Badge[]; loading: boolean } {
  const [st, setSt] = useState<{ key: string; list: Badge[]; loading: boolean }>({ key: "", list: [], loading: true });
  const key = `${me}:${nonce}`;
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void once({ kinds: [DEFINITION], authors: [me], limit: 100 }).then(async (defs) => {
      const newest = new Map<string, NDKEvent>();
      for (const e of defs) {
        const c = `30009:${e.pubkey}:${e.tagValue("d") ?? ""}`;
        const prev = newest.get(c);
        if (e.pubkey === me && (!prev || (prev.created_at ?? 0) < (e.created_at ?? 0))) newest.set(c, e);
      }
      const list: Badge[] = [];
      for (const e of newest.values()) if (await verified(e)) list.push(toBadge(e));
      if (alive) setSt({ key, list, loading: false });
    });
    return () => {
      alive = false;
    };
  }, [me, key]);
  return st.key === key ? st : { list: [], loading: true };
}

/** バッジを作る（kind 30009） */
export async function createBadge(name: string, description: string, image?: string): Promise<Badge> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const n = name.trim();
  if (!n) throw new Error("バッジの名前を入れてください");
  const d = `noroshi-${Date.now().toString(36)}`;
  const tags: string[][] = [["d", d], ["name", n]];
  if (description.trim()) tags.push(["description", description.trim()]);
  if (image) tags.push(["image", image, "1024x1024"], ["thumb", image, "256x256"]);
  const ev = new NDKEvent(ndk, { kind: DEFINITION, content: "", tags });
  await signAndPublishReplaceable(ev);
  return toBadge(ev);
}

/** 自分のバッジを、それぞれ何人に贈ったか（座標 → 受け取った人） */
export function useAwardedTo(me: string | null, nonce = 0): Map<string, Set<string>> {
  const [st, setSt] = useState<{ key: string; map: Map<string, Set<string>> }>({ key: "", map: new Map() });
  const key = `${me}:${nonce}`;
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void once({ kinds: [AWARD], authors: [me], limit: 500 }).then(async (awards) => {
      const map = new Map<string, Set<string>>();
      for (const a of awards) {
        if (a.pubkey !== me || !(await verified(a))) continue;
        const coord = a.tags.find((t) => t[0] === "a" && t[1]?.startsWith(`30009:${me}:`))?.[1];
        if (!coord) continue;
        const set = map.get(coord) ?? new Set<string>();
        for (const t of a.tags) if (t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")) set.add(t[1]);
        map.set(coord, set);
      }
      if (alive) setSt({ key, map });
    });
    return () => {
      alive = false;
    };
  }, [me, key]);
  return st.key === key ? st.map : new Map();
}

/** バッジを贈る（kind 8。p に受け取る人） */
export async function awardBadge(badge: Badge, to: string[]): Promise<void> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  if (badge.issuer !== ndk.signer.pubkey) throw new Error("自分が作ったバッジだけを贈れます");
  if (to.length === 0) throw new Error("贈る人を選んでください");
  const ev = new NDKEvent(ndk, { kind: AWARD, content: "", tags: [["a", badge.coord], ...to.map((p) => ["p", p])] });
  await signEvent(ev);
  await publishFast(ev);
}
