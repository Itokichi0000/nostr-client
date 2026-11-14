// バッジ（NIP-58）。プロフィールに出すバッジは本人の kind 10008（新しい形）か、古い kind 30008（d=profile_badges）に、
// バッジの定義（kind 30009 の座標）と、受け取った証（kind 8 の id）の組で並ぶ（並びの順に出す）。
// 10008 には、バッジのまとまり（kind 30008 のほかの d。NIP-58 の Badge Set）の座標が入ることもある（読むだけ）。
// 読むときは 10008 を先に見て、なければ 30008。書くときは両方に書く（新しいクライアントにも古いクライアントにも出るように）。
// 証は、定義を作った人（座標の公開鍵）が署名していて、その人宛て（p）のものだけを本物とみなす。作った人が取り消した証（kind 5）は数えない。
// 画面：バッジの画面 /badge/[naddr]、まとめ /badges（もらった・作った・贈った・さがす）、その人のバッジ /user-badges/[pubkey]。
// 贈った証・バッジの画面で使う読み込みは badgeAwards.ts
import { NDKEvent, NDKSubscriptionCacheUsage, nip19, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import { cleanName } from "@/lib/format";
import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";
import { onMemoryPressure } from "@/lib/memoryTrim";
import { assertNoSecret } from "@/lib/secretGuard";

import { useAccount } from "./account";
import { fetchLatestOwn } from "./actions";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent } from "./signers";
import { t } from "@/i18n";

/** NIP-58 のバッジのまとまり（Badge Set）。d=profile_badges のものは古い形のプロフィールのバッジ */
export const BADGE_SET_KIND = 30008 as NDKKind;
/** NIP-58 の新しい形のプロフィールのバッジ（置き換え型、d タグなし。Amethyst の ProfileBadgesEvent） */
export const PROFILE_BADGES_KIND = 10008 as NDKKind;
export const BADGE_DEF_KIND = 30009 as NDKKind;
export const BADGE_AWARD_KIND = 8 as NDKKind;
const DELETION = 5 as NDKKind;
const LEGACY_D = "profile_badges";

export type Badge = {
  /** "30009:<作った人>:<d>" */
  coord: string;
  d: string;
  name: string;
  description?: string;
  /** 大きな絵（https だけ） */
  image?: string;
  /** 小さな絵（一覧に出す。いくつかあれば 128 以上でいちばん小さいもの） */
  thumb?: string;
  /** 絵の大きさ（"1024x1024" の形。書いてあれば） */
  imageSize?: string;
  thumbSize?: string;
  issuer: string;
  /** 定義の時刻 */
  at: number;
};

/** プロフィールに飾れる数（画面で足せる上限） */
export const MAX_SHOWN_BADGES = 48;
/** プロフィールに出すとき、読む数の上限 */
const MAX_LOAD = 60;
/** 書き直すときに残す組の上限（ほかのクライアントで飾ったものを切り捨てないよう、画面の上限より多め） */
const MAX_WRITE = 120;
/** 読むバッジのまとまり（Badge Set）の数 */
const MAX_SETS = 8;

const HEX64 = /^[0-9a-f]{64}$/;
const COORD = /^30009:([0-9a-f]{64}):([\s\S]{0,200})$/;

/** バッジの座標を読む（形の正しいものだけ） */
export function parseBadgeCoord(coord: string | undefined | null): { issuer: string; d: string } | null {
  const m = typeof coord === "string" ? COORD.exec(coord) : null;
  return m ? { issuer: m[1], d: m[2] } : null;
}

export const badgeCoord = (issuer: string, d: string) => `30009:${issuer}:${d}`;

/** 座標から naddr（作れなければ null。d が長すぎるなど） */
export function badgeNaddr(coord: string): string | null {
  const p = parseBadgeCoord(coord);
  if (!p) return null;
  try {
    return nip19.naddrEncode({ kind: BADGE_DEF_KIND, pubkey: p.issuer, identifier: p.d });
  } catch {
    return null;
  }
}

/** バッジの画面へのパス */
export function badgeRoute(coord: string): string {
  return `/badge/${badgeNaddr(coord) ?? encodeURIComponent(coord)}`;
}

/** 画面の引数（naddr・nostr:naddr・座標）から、バッジの座標を取り出す */
export function coordFromBadgeParam(param: string | undefined | null): string | null {
  if (typeof param !== "string" || param.length > 2000) return null;
  const raw = param.replace(/^nostr:/, "");
  if (raw.startsWith("30009:")) return parseBadgeCoord(raw) ? raw : null;
  try {
    const dec = nip19.decode(raw);
    if (dec.type !== "naddr" || dec.data.kind !== BADGE_DEF_KIND || !HEX64.test(dec.data.pubkey)) return null;
    return badgeCoord(dec.data.pubkey, dec.data.identifier ?? "");
  } catch {
    return null;
  }
}

/** 他人が書いた説明：見えない文字・向きを変える記号を取り、空行をつめて 500 文字まで（改行は残す） */
const TEXT_JUNK = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
function cleanText(v: string | undefined, max = 500): string | undefined {
  if (!v) return undefined;
  const s = v.replace(TEXT_JUNK, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!s) return undefined;
  const chars = [...s];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : s;
}

const SIZE = /^(\d{1,5})x(\d{1,5})$/;
const sizeOf = (v: string | undefined) => (v && SIZE.test(v) ? v : undefined);

/** 定義のイベント（kind 30009）から、出してよい形のバッジにする（名前・説明は見えない文字を取り、絵は https だけ） */
export function toBadge(def: NDKEvent): Badge {
  const d = def.tagValue("d") ?? "";
  const imageTag = def.tags.find((t) => t[0] === "image" && isMediaUrl(t[1]));
  // 小さな絵：大きさの書いてあるものは、128 以上でいちばん小さいもの。なければ最初のもの
  const thumbs = def.tags.filter((t) => t[0] === "thumb" && isMediaUrl(t[1])).slice(0, 8);
  const width = (t: string[]) => Number(SIZE.exec(t[2] ?? "")?.[1] ?? 0);
  const sized = thumbs.filter((t) => width(t) >= 128).sort((a, b) => width(a) - width(b));
  const thumbTag = sized[0] ?? thumbs[0];
  return {
    coord: badgeCoord(def.pubkey, d),
    d,
    name: cleanName(def.tagValue("name") || d || t("バッジ")).slice(0, 60) || t("バッジ"),
    description: cleanText(def.tagValue("description")),
    image: imageTag?.[1],
    imageSize: sizeOf(imageTag?.[2]),
    thumb: thumbTag?.[1],
    thumbSize: sizeOf(thumbTag?.[2]),
    issuer: def.pubkey,
    at: def.created_at ?? 0,
  };
}

function once(filter: Parameters<typeof ndk.subscribe>[0], ms = 8000, cacheUsage = NDKSubscriptionCacheUsage.PARALLEL): Promise<NDKEvent[]> {
  return new Promise((resolve) => {
    const got: NDKEvent[] = [];
    let sub: { stop: () => void } | undefined;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      resolve(got);
    };
    // EOSE が subscribe の中で先に来ることがあるので、sub は let にして止める（10-75 章）
    const timer = setTimeout(finish, ms);
    sub = ndk.subscribe(filter, { closeOnEose: true, cacheUsage, onEvent: (e) => got.push(e), onEose: finish });
    if (done) sub.stop();
  });
}

/** 署名を確かめられたもののうち、いちばん新しいもの（なければ null） */
async function newestVerified(events: NDKEvent[]): Promise<NDKEvent | null> {
  for (const e of [...events].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) if (await verified(e)) return e;
  return null;
}

/** 証（kind 8）が、その座標の定義を作った人のもので、その人宛てか */
export function isGenuineAward(award: NDKEvent, coord: string, to?: string): boolean {
  const p = parseBadgeCoord(coord);
  if (!p || award.kind !== BADGE_AWARD_KIND || award.pubkey !== p.issuer) return false;
  if (!award.tags.some((t) => t[0] === "a" && t[1] === coord)) return false;
  return !to || award.tags.some((t) => t[0] === "p" && t[1] === to);
}

/** 証の中のバッジの座標（作った人が出したものだけ） */
export function awardCoord(award: NDKEvent): string | null {
  const c = award.tags.find((t) => t[0] === "a" && parseBadgeCoord(t[1]))?.[1];
  return c && parseBadgeCoord(c)?.issuer === award.pubkey ? c : null;
}

// ─── 取り消された証（NIP-09 の kind 5） ───

/** この端末で取り消した証（リレーの返事を待たずに、すぐ一覧から外す） */
export const useRevokedAwards = create<{ ids: Record<string, true> }>()(() => ({ ids: {} }));

export function markRevokedLocally(id: string) {
  useRevokedAwards.setState((s) => ({ ids: { ...s.ids, [id]: true } }));
}

/** 証のうち、出した本人が取り消した（kind 5 の e）もの。署名を確かめた取り消しだけを数える */
export async function revokedAmong(awards: NDKEvent[]): Promise<Set<string>> {
  const out = new Set<string>(awards.filter((a) => useRevokedAwards.getState().ids[a.id]).map((a) => a.id));
  const byId = new Map(awards.map((a) => [a.id, a]));
  const ids = [...byId.keys()];
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150);
    const authors = [...new Set(chunk.map((id) => byId.get(id)!.pubkey))];
    const dels = await once({ kinds: [DELETION], authors, "#e": chunk }, 6000);
    for (const del of dels) {
      if (!(await verified(del))) continue;
      for (const t of del.tags) {
        const a = t[0] === "e" ? byId.get(t[1]) : undefined;
        // 取り消せるのは、証を出した本人だけ
        if (a && a.pubkey === del.pubkey) out.add(a.id);
      }
    }
  }
  return out;
}

// ─── プロフィールに飾っているバッジ ───

/**
 * プロフィールに飾るバッジの一覧：kind 10008 があればそれ、なければ古い kind 30008（d=profile_badges）。
 * どちらも、確かめてから新しいものを選ぶ（先に選ぶと、偽の新しい版 1 つで本物の一覧が隠れる）
 */
async function profileBadgeList(pubkey: string): Promise<NDKEvent | null> {
  const got = (
    await once([
      { kinds: [PROFILE_BADGES_KIND], authors: [pubkey] },
      { kinds: [BADGE_SET_KIND], authors: [pubkey], "#d": [LEGACY_D] },
    ])
  ).filter((e) => e.pubkey === pubkey);
  const fresh = await newestVerified(got.filter((e) => e.kind === PROFILE_BADGES_KIND));
  return fresh ?? (await newestVerified(got.filter((e) => e.kind === BADGE_SET_KIND && e.tagValue("d") === LEGACY_D)));
}

/** a（定義）と、そのすぐ後ろの e（証）の組（NIP-58：組になっていない a・e は使わない） */
type Pair = { coord: string; award: string; tags: string[][] };

function splitProfileTags(tags: string[][]): { pairs: Pair[]; others: string[][] } {
  const pairs: Pair[] = [];
  const others: string[][] = [];
  const seen = new Set<string>();
  for (let i = 0; i < tags.length; i++) {
    const t = tags[i];
    if (t[0] === "d") continue;
    const next = tags[i + 1];
    if (t[0] === "a" && parseBadgeCoord(t[1]) && next?.[0] === "e" && HEX64.test(next[1] ?? "")) {
      if (!seen.has(t[1])) {
        seen.add(t[1]);
        pairs.push({ coord: t[1], award: next[1], tags: [[...t], [...next]] });
      }
      i++;
      continue;
    }
    others.push([...t]);
  }
  return { pairs, others };
}

export type HeldBadge = Badge & { award: string; /** バッジのまとまり（Badge Set）の名前 */ group?: string };

/** 組の証と定義を確かめて、バッジにする（並びの順。取り消された証・作った人でない人の証は除く） */
async function resolvePairs(pubkey: string, pairs: { coord: string; award: string; group?: string }[]): Promise<HeldBadge[]> {
  if (pairs.length === 0) return [];
  const [awards, defs] = await Promise.all([
    once({ kinds: [BADGE_AWARD_KIND], ids: [...new Set(pairs.map((p) => p.award))] }),
    latestDefs(pairs.map((p) => p.coord)),
  ]);
  const genuine: NDKEvent[] = [];
  for (const p of pairs) {
    const award = awards.find((x) => x.id === p.award);
    if (award && isGenuineAward(award, p.coord, pubkey) && !genuine.includes(award) && (await verified(award))) genuine.push(award);
  }
  const revoked = await revokedAmong(genuine);
  const out: HeldBadge[] = [];
  const used = new Set<string>();
  for (const p of pairs) {
    const badge = defs.get(p.coord);
    if (!badge || used.has(p.coord) || revoked.has(p.award) || !genuine.some((a) => a.id === p.award)) continue;
    used.add(p.coord);
    out.push({ ...badge, award: p.award, ...(p.group ? { group: p.group } : {}) });
  }
  return out;
}

/** プロフィールに飾っているバッジ（kind 10008 か 30008 の並びの順。10008 に入ったバッジのまとまりも、その後ろに） */
async function loadProfileBadges(pubkey: string): Promise<HeldBadge[]> {
  const list = await profileBadgeList(pubkey);
  if (!list) return [];
  const { pairs, others } = splitProfileTags(list.tags);
  const wanted: { coord: string; award: string; group?: string }[] = pairs.slice(0, MAX_LOAD);
  // バッジのまとまり（NIP-58 の Badge Set、kind 30008 のほかの d）：本人のものだけ
  const setDs =
    list.kind === PROFILE_BADGES_KIND
      ? [
          ...new Set(
            others
              .filter((t) => t[0] === "a" && t[1]?.startsWith(`30008:${pubkey}:`))
              .map((t) => t[1].slice(`30008:${pubkey}:`.length))
              .filter((d) => d && d !== LEGACY_D),
          ),
        ].slice(0, MAX_SETS)
      : [];
  if (setDs.length > 0 && wanted.length < MAX_LOAD) {
    const sets = (await once({ kinds: [BADGE_SET_KIND], authors: [pubkey], "#d": setDs })).filter((e) => e.pubkey === pubkey);
    for (const d of setDs) {
      const set = await newestVerified(sets.filter((e) => e.tagValue("d") === d));
      if (!set) continue;
      const title = cleanName(set.tagValue("title") || set.tagValue("name") || d).slice(0, 40);
      for (const p of splitProfileTags(set.tags).pairs) {
        if (wanted.length >= MAX_LOAD) break;
        if (!wanted.some((w) => w.coord === p.coord)) wanted.push({ coord: p.coord, award: p.award, group: title });
      }
    }
  }
  return resolvePairs(pubkey, wanted);
}

export type HeldBadges = { list: HeldBadge[]; /** 本人が選んで飾っているもの（false はもらったものを新しい順に） */ chosen: boolean; loading: boolean };

/** プロフィールを開くたびに問い合わせ直さない（10 分おぼえる。同じ人を同時に開いたら 1 回にまとめる） */
const HELD_KEEP_MS = 10 * 60_000;
const heldCache = new Map<string, { at: number; value: HeldBadges }>();
const heldInflight = new Map<string, Promise<HeldBadges>>();
onMemoryPressure((level) => {
  const keep = level === "hard" ? 5 : 30;
  while (heldCache.size > keep) heldCache.delete(heldCache.keys().next().value as string);
});

function loadHeld(pubkey: string): Promise<HeldBadges> {
  const hit = heldCache.get(pubkey);
  if (hit && Date.now() - hit.at < HELD_KEEP_MS) return Promise.resolve(hit.value);
  const waiting = heldInflight.get(pubkey);
  if (waiting) return waiting;
  const run = (async () => {
    const shown = await loadProfileBadges(pubkey);
    const value: HeldBadges =
      shown.length > 0
        ? { list: shown, chosen: true, loading: false }
        : { list: (await receivedBadges(pubkey, 100)).slice(0, MAX_LOAD).map((r) => ({ ...r.badge, award: r.award.id })), chosen: false, loading: false };
    heldCache.delete(pubkey);
    heldCache.set(pubkey, { at: Date.now(), value });
    while (heldCache.size > 60) heldCache.delete(heldCache.keys().next().value as string);
    return value;
  })().finally(() => heldInflight.delete(pubkey));
  heldInflight.set(pubkey, run);
  return run;
}

/** その人のバッジを読み直す（飾り直した・取り消したあと） */
export function forgetHeldBadges(pubkey?: string) {
  if (pubkey) heldCache.delete(pubkey);
  else heldCache.clear();
}

/**
 * その人が持っているバッジ。プロフィールに飾っているものがあればその並びで、なければもらったバッジ（定義を作った人が出した証だけ、新しい順）
 */
export function useHeldBadges(pubkey: string | undefined, nonce = 0): HeldBadges {
  const key = `${pubkey}:${nonce}`;
  const [st, setSt] = useState<HeldBadges & { key?: string }>(() => {
    const hit = pubkey ? heldCache.get(pubkey) : undefined;
    return hit && Date.now() - hit.at < HELD_KEEP_MS ? { ...hit.value, key } : { list: [], chosen: false, loading: true };
  });
  useEffect(() => {
    if (!pubkey) return;
    let alive = true;
    void loadHeld(pubkey).then((value) => {
      if (alive) setSt({ ...value, key });
    });
    return () => {
      alive = false;
    };
  }, [pubkey, key]);
  return st.key === key ? st : { list: [], chosen: false, loading: !!pubkey };
}

// ─── もらったバッジ ───

export type Received = { award: NDKEvent; badge: Badge };

/** 座標ごとの、いちばん新しい本物の定義（定義を作った人が署名したもの） */
export async function latestDefs(coords: string[]): Promise<Map<string, Badge>> {
  const out = new Map<string, Badge>();
  const valid = [...new Set(coords)].map((c) => [c, parseBadgeCoord(c)] as const).filter((x): x is readonly [string, { issuer: string; d: string }] => !!x[1]);
  if (valid.length === 0) return out;
  // 作った人ごとに 1 つの条件にまとめる（d をいくつも）
  const byIssuer = new Map<string, Set<string>>();
  for (const [, p] of valid.slice(0, 150)) byIssuer.set(p.issuer, (byIssuer.get(p.issuer) ?? new Set()).add(p.d));
  const defs = await once([...byIssuer].map(([issuer, ds]) => ({ kinds: [BADGE_DEF_KIND], authors: [issuer], "#d": [...ds] })));
  const newest = new Map<string, NDKEvent>();
  // 確かめてから新しいものを選ぶ（偽の新しい版で、本物の定義を隠させない）
  for (const e of [...defs].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) {
    if (e.kind !== BADGE_DEF_KIND) continue;
    const c = badgeCoord(e.pubkey, e.tagValue("d") ?? "");
    if (newest.has(c) || !byIssuer.get(e.pubkey)?.has(e.tagValue("d") ?? "")) continue;
    if (await verified(e)) newest.set(c, e);
  }
  for (const [c, e] of newest) out.set(c, freshOr(toBadge(e)));
  return out;
}

/** その人がもらったバッジ（定義を作った人が出した証だけ、新しい順。同じバッジは 1 つ。取り消されたものは除く） */
async function receivedBadges(pubkey: string, limit: number): Promise<Received[]> {
  const awards = (await once({ kinds: [BADGE_AWARD_KIND], "#p": [pubkey], limit })).filter((a) => {
    const c = awardCoord(a);
    return !!c && isGenuineAward(a, c, pubkey);
  });
  const ok: NDKEvent[] = [];
  const ids = new Set<string>();
  for (const a of awards.sort((x, y) => (y.created_at ?? 0) - (x.created_at ?? 0))) {
    if (ids.has(a.id)) continue;
    ids.add(a.id);
    if (await verified(a)) ok.push(a);
  }
  const [defs, revoked] = await Promise.all([latestDefs(ok.map((a) => awardCoord(a)!)), revokedAmong(ok)]);
  const seen = new Set<string>();
  const list: Received[] = [];
  for (const a of ok) {
    const coord = awardCoord(a)!;
    const badge = defs.get(coord);
    if (!badge || seen.has(coord) || revoked.has(a.id)) continue;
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
      const shown = splitProfileTags(profileList?.tags ?? []).pairs.map((p) => p.coord);
      if (alive) setSt({ key, list, shown, profileList, loading: false });
    })();
    return () => {
      alive = false;
    };
  }, [me, key]);
  return st.key === key ? st : { list: [], shown: [], profileList: null, loading: true };
}

/** 自分がいまプロフィールに飾っているバッジの座標（並びの順。10008、なければ古い 30008） */
export function useShownBadgeCoords(me: string | null, nonce = 0): { coords: string[]; loading: boolean } {
  const key = `${me}:${nonce}`;
  const [st, setSt] = useState<{ key: string; coords: string[] } | null>(null);
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void profileBadgeList(me).then((list) => {
      if (alive) setSt({ key, coords: splitProfileTags(list?.tags ?? []).pairs.map((p) => p.coord) });
    });
    return () => {
      alive = false;
    };
  }, [me, key]);
  return st?.key === key ? { coords: st.coords, loading: false } : { coords: [], loading: !!me };
}

// ─── 飾る・外す・並べ替える（10008 と 30008 の両方に書く） ───

/** 自分の置き換え型（d つき）の、いちばん新しい本物（偽物の新しい版を土台にしない） */
async function latestOwnAddressable(kind: number, me: string, d: string, ms = 6000): Promise<{ event?: NDKEvent; answered: boolean }> {
  const fetch = new Promise<NDKEvent[]>((resolve) => {
    const got = new Map<string, NDKEvent>();
    ndk.subscribe(
      { kinds: [kind as NDKKind], authors: [me], "#d": [d], limit: 5 },
      {
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        groupable: false,
        closeOnEose: true,
        onEvent: (e) => got.set(e.id, e),
        onEose: () => resolve([...got.values()]),
      },
    );
  })
    .then(async (list) => {
      let best: NDKEvent | undefined;
      for (const e of list) {
        if (e.pubkey !== me || e.kind !== kind || (e.tagValue("d") ?? "") !== d || !(await verified(e))) continue;
        if (!best || (best.created_at ?? 0) < (e.created_at ?? 0)) best = e;
      }
      return { event: best, answered: true };
    })
    .catch(() => ({ event: undefined, answered: false }));
  const timeout = new Promise<{ event?: NDKEvent; answered: boolean }>((r) => setTimeout(() => r({ answered: false }), ms));
  return Promise.race([fetch, timeout]);
}

const pairOf = (coord: string, award: string): Pair => ({ coord, award, tags: [["a", coord], ["e", award]] });

let profileQueue: Promise<unknown> = Promise.resolve();

/**
 * プロフィールに飾るバッジを書き直す（同じアカウントの書き直しは 1 つずつ順に）。
 * リレーから取り直した、自分の署名の本物（10008、なければ古い 30008）を土台に、組（a と e）だけを mutate で変え、
 * ほかのタグ（バッジのまとまりの座標など）と content は残す。返すのは書いたあとの並び（座標）。
 * fallback：リレーが答えないときに土台にする一覧（画面が読んだもの。自分の署名のものだけ使う）
 */
export function editProfileBadges(mutate: (pairs: Pair[]) => Pair[], fallback?: NDKEvent | null): Promise<string[]> {
  const run = profileQueue
    .catch(() => undefined)
    .then(async () => {
      const me = useAccount.getState().pubkey;
      if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
      const [list, legacy] = await Promise.all([fetchLatestOwn(PROFILE_BADGES_KIND, me), latestOwnAddressable(BADGE_SET_KIND, me, LEGACY_D)]);
      const usable = fallback && fallback.pubkey === me && (fallback.kind === PROFILE_BADGES_KIND || fallback.tagValue("d") === LEGACY_D) && (await verified(fallback)) ? fallback : null;
      const base = list.event ?? legacy.event ?? usable;
      if (!base && !list.answered && !legacy.answered) throw new Error(t("いま飾っているバッジを読み込めませんでした。少し待ってからもう一度お試しください"));
      const { pairs, others } = splitProfileTags(base?.tags ?? []);
      const next = mutate(pairs).slice(0, MAX_WRITE);
      const tags = [...others, ...next.flatMap((p) => p.tags.map((t) => [...t]))];
      const after = Math.max(list.event?.created_at ?? 0, legacy.event?.created_at ?? 0, base?.created_at ?? 0) + 1;
      // 新しい形（kind 10008、d タグなし）を先に、古い形（kind 30008、d=profile_badges）をあとに書く。書き手を決めて署名する
      const ev = new NDKEvent(ndk, { kind: PROFILE_BADGES_KIND, content: (list.event ?? base)?.content ?? "", tags, pubkey: me });
      await signAndPublishReplaceable(ev, after);
      const old = new NDKEvent(ndk, { kind: BADGE_SET_KIND, content: legacy.event?.content ?? "", tags: [["d", LEGACY_D], ...tags.map((t) => [...t])], pubkey: me });
      await signAndPublishReplaceable(old, after);
      forgetHeldBadges(me);
      return next.map((p) => p.coord);
    });
  profileQueue = run;
  return run;
}

/**
 * プロフィールの編集で選んだ並びで保存する。shown の順に組を並べ、shown にないものは、外すと決めたもの（removed）でなければ
 * 後ろに残す（定義を読めなかったバッジ・ほかのクライアントであとから飾ったもの）
 */
export function saveProfileBadges(current: NDKEvent | null, shown: string[], received: Received[], removed: string[] = []): Promise<string[]> {
  const recv = new Map(received.map((r) => [r.badge.coord, r]));
  const fromCurrent = new Map(splitProfileTags(current?.tags ?? []).pairs.map((p) => [p.coord, p]));
  return editProfileBadges((pairs) => {
    const byCoord = new Map(pairs.map((p) => [p.coord, p]));
    const out: Pair[] = [];
    const used = new Set<string>();
    for (const coord of shown) {
      if (used.has(coord)) continue;
      const r = recv.get(coord);
      const had = byCoord.get(coord) ?? fromCurrent.get(coord);
      // いまある組（リレーの手がかりつき）を先に使う。もらった証と違えば、もらった証で組み直す
      const pair = had && (!r || had.award === r.award.id) ? had : r ? pairOf(coord, r.award.id) : undefined;
      if (!pair) continue;
      used.add(coord);
      out.push(pair);
    }
    for (const p of pairs) if (!used.has(p.coord) && !removed.includes(p.coord)) out.push(p);
    return out;
  }, current);
}

/** 1 つのバッジを飾る（後ろに足す）・外す */
export function setBadgeShown(coord: string, award: string, on: boolean): Promise<string[]> {
  if (!parseBadgeCoord(coord) || !HEX64.test(award)) return Promise.reject(new Error(t("このバッジは飾れません")));
  return editProfileBadges((pairs) => {
    if (!on) return pairs.filter((p) => p.coord !== coord);
    if (pairs.some((p) => p.coord === coord)) return pairs.map((p) => (p.coord === coord && p.award !== award ? pairOf(coord, award) : p));
    if (pairs.length >= MAX_SHOWN_BADGES) throw new Error(t("プロフィールに飾れるのは {n} 個までです", { n: MAX_SHOWN_BADGES }));
    return [...pairs, pairOf(coord, award)];
  });
}

/** 飾っているバッジの並びで、1 つ上へ（-1）・下へ（1） */
export function moveShownBadge(coord: string, dir: -1 | 1): Promise<string[]> {
  return editProfileBadges((pairs) => {
    const i = pairs.findIndex((p) => p.coord === coord);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= pairs.length) return pairs;
    const next = [...pairs];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
}

// ─── 新しくもらったバッジ・隠したバッジ（端末の中で覚える） ───

const seenKey = (me: string) => `noroshi.badges.seen.${me}`;
const hiddenKey = (me: string) => `noroshi.badges.hidden.${me}`;

/** この時刻より新しくもらったバッジは「NEW」 */
export function badgesSeenAt(me: string): number {
  return Number(kv.getItem(seenKey(me)) ?? 0) || 0;
}

export function markBadgesSeen(me: string, at: number) {
  if (at > badgesSeenAt(me)) kv.setItem(seenKey(me), String(at));
}

const useHiddenStore = create<{ byOwner: Record<string, string[]> }>()(() => ({ byOwner: {} }));

function readHidden(me: string): string[] {
  try {
    const v: unknown = JSON.parse(kv.getItem(hiddenKey(me)) ?? "[]");
    return Array.isArray(v) ? v.filter((c): c is string => typeof c === "string" && !!parseBadgeCoord(c)).slice(0, 300) : [];
  } catch {
    return [];
  }
}

/** もらったバッジのうち、まとめの画面の一覧から隠したもの（端末の中だけ。いらないバッジ・いたずらのバッジ） */
export function useHiddenBadges(me: string | null): string[] {
  const stored = useHiddenStore((s) => (me ? s.byOwner[me] : undefined));
  return useMemo(() => stored ?? (me ? readHidden(me) : []), [stored, me]);
}

export function setBadgeHidden(me: string, coord: string, hidden: boolean) {
  const cur = useHiddenStore.getState().byOwner[me] ?? readHidden(me);
  const next = hidden ? [coord, ...cur.filter((c) => c !== coord)].slice(0, 300) : cur.filter((c) => c !== coord);
  kv.setItem(hiddenKey(me), JSON.stringify(next));
  useHiddenStore.setState((s) => ({ byOwner: { ...s.byOwner, [me]: next } }));
}

/** ログアウト・アカウントの切り離しで消す（forgetAccount.ts） */
export function forgetBadges(me: string) {
  kv.removeItem(seenKey(me));
  kv.removeItem(hiddenKey(me));
  useHiddenStore.setState((s) => {
    const byOwner = { ...s.byOwner };
    delete byOwner[me];
    return { byOwner };
  });
  forgetHeldBadges(me);
  for (const [c, b] of freshDefs) if (b.issuer === me) freshDefs.delete(c);
}

// ─── 自分のバッジ（作る・直す・贈る） ───

/** この端末で作った・直した定義（読み込みの覚えが古いあいだも、新しい版を出す） */
const freshDefs = new Map<string, Badge>();

/** この端末で作った・直したばかりの定義（まだリレーから返ってこないとき） */
export function freshDef(coord: string): Badge | undefined {
  return freshDefs.get(coord);
}

/** 覚えている新しい版があれば、そちら */
export function freshOr(badge: Badge): Badge {
  const f = freshDefs.get(badge.coord);
  return f && f.at > badge.at ? f : badge;
}

/** 自分（またはその人）が作ったバッジ（新しい順。この端末で作ったばかりのものも） */
export function useMyBadgeDefs(me: string | null, nonce = 0): { list: Badge[]; loading: boolean } {
  const [st, setSt] = useState<{ key: string; list: Badge[]; loading: boolean }>({ key: "", list: [], loading: true });
  const key = `${me}:${nonce}`;
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void once({ kinds: [BADGE_DEF_KIND], authors: [me], limit: 100 }).then(async (defs) => {
      const newest = new Map<string, NDKEvent>();
      for (const e of [...defs].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) {
        const c = badgeCoord(e.pubkey, e.tagValue("d") ?? "");
        if (e.pubkey !== me || e.kind !== BADGE_DEF_KIND || newest.has(c)) continue;
        if (await verified(e)) newest.set(c, e);
      }
      const list = [...newest.values()].map((e) => freshOr(toBadge(e)));
      // この端末で作ったばかりで、まだリレーから返ってこないもの
      for (const f of freshDefs.values()) if (f.issuer === me && !list.some((b) => b.coord === f.coord)) list.push(f);
      list.sort((a, b) => b.at - a.at);
      if (alive) setSt({ key, list, loading: false });
    });
    return () => {
      alive = false;
    };
  }, [me, key]);
  // 読み直しのあいだは前の一覧を出したまま（同じアカウントのとき）
  return st.key === key ? st : { list: st.key.startsWith(`${me}:`) ? st.list : [], loading: true };
}

export type BadgeArtInput = { image?: { url: string; size?: string }; thumb?: { url: string; size?: string } };

function artTags(art: BadgeArtInput): string[][] {
  const tags: string[][] = [];
  if (art.image && isMediaUrl(art.image.url)) tags.push(art.image.size ? ["image", art.image.url, art.image.size] : ["image", art.image.url]);
  const thumb = art.thumb ?? art.image;
  if (thumb && isMediaUrl(thumb.url)) tags.push(thumb.size ? ["thumb", thumb.url, thumb.size] : ["thumb", thumb.url]);
  return tags;
}

/** バッジを作る（kind 30009） */
export async function createBadge(name: string, description: string, art: BadgeArtInput = {}): Promise<Badge> {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const n = name.trim().slice(0, 60);
  if (!n) throw new Error(t("バッジの名前を入れてください"));
  assertNoSecret(n, description);
  const d = `noroshi-${Date.now().toString(36)}`;
  const tags: string[][] = [["d", d], ["name", n]];
  if (description.trim()) tags.push(["description", description.trim().slice(0, 500)]);
  tags.push(...artTags(art));
  const ev = new NDKEvent(ndk, { kind: BADGE_DEF_KIND, content: "", tags, pubkey: me });
  await signAndPublishReplaceable(ev);
  const badge = toBadge(ev);
  freshDefs.set(badge.coord, badge);
  return badge;
}

/**
 * 自分のバッジを直す（同じ d で kind 30009 を出し直す）。リレーから取り直した本物の上に書き、
 * 名前・説明・絵（image・thumb）だけを入れ替える（ほかのタグは残す）。art を渡さなければ絵はそのまま
 */
export async function updateBadge(coord: string, name: string, description: string, art?: BadgeArtInput): Promise<Badge> {
  const me = useAccount.getState().pubkey;
  const p = parseBadgeCoord(coord);
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  if (!p || p.issuer !== me) throw new Error(t("自分が作ったバッジだけを直せます"));
  const n = name.trim().slice(0, 60);
  if (!n) throw new Error(t("バッジの名前を入れてください"));
  assertNoSecret(n, description);
  const prev = await latestOwnAddressable(BADGE_DEF_KIND, me, p.d);
  if (!prev.event) throw new Error(t("バッジを読み込めませんでした。少し待ってからもう一度お試しください"));
  const replaced = new Set(["d", "name", "description", ...(art ? ["image", "thumb"] : [])]);
  const keep = prev.event.tags.filter((t) => !replaced.has(t[0])).map((t) => [...t]);
  const tags: string[][] = [["d", p.d], ["name", n]];
  if (description.trim()) tags.push(["description", description.trim().slice(0, 500)]);
  if (art) tags.push(...artTags(art));
  const ev = new NDKEvent(ndk, { kind: BADGE_DEF_KIND, content: prev.event.content ?? "", tags: [...tags, ...keep], pubkey: me });
  await signAndPublishReplaceable(ev, (prev.event.created_at ?? 0) + 1);
  const badge = toBadge(ev);
  freshDefs.set(badge.coord, badge);
  return badge;
}

/** バッジを贈る（kind 8。p に受け取る人） */
export async function awardBadge(badge: Pick<Badge, "coord" | "issuer">, to: string[]): Promise<NDKEvent> {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  if (badge.issuer !== me || !parseBadgeCoord(badge.coord)) throw new Error(t("自分が作ったバッジだけを贈れます"));
  const people = [...new Set(to.filter((p) => HEX64.test(p)))];
  if (people.length === 0) throw new Error(t("贈る人を選んでください"));
  const ev = new NDKEvent(ndk, { kind: BADGE_AWARD_KIND, content: "", tags: [["a", badge.coord], ...people.map((p) => ["p", p])], pubkey: me });
  await signEvent(ev);
  await publishFast(ev);
  for (const p of people) forgetHeldBadges(p);
  return ev;
}

/** 贈ったバッジを取り消す（その kind 8 を NIP-09 の kind 5 で消す。1 つの証に何人もいれば、その全員の分が消える） */
export async function revokeAward(award: NDKEvent): Promise<void> {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  if (award.pubkey !== me || award.kind !== BADGE_AWARD_KIND) throw new Error(t("自分が贈ったバッジだけを取り消せます"));
  const del = new NDKEvent(ndk, {
    kind: DELETION,
    content: "",
    tags: [
      ["e", award.id],
      ["k", String(BADGE_AWARD_KIND)],
    ],
    pubkey: me,
  });
  await signEvent(del);
  await publishFast(del);
  markRevokedLocally(award.id);
  for (const t of award.tags) if (t[0] === "p" && HEX64.test(t[1] ?? "")) forgetHeldBadges(t[1]);
}
