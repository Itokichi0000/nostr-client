// バッジ（NIP-58）。プロフィールに出すバッジは本人の kind 30008（d=profile_badges）に、
// バッジの定義（kind 30009 の座標）と、受け取った証（kind 8 の id）の組で並ぶ。
// 証は、定義を作った人が出していて、その人宛て（p）のものだけを本物とみなす
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent } from "./signers";

const PROFILE_BADGES = 30008 as NDKKind;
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

export function useProfileBadges(pubkey: string | undefined): Badge[] {
  const [badges, setBadges] = useState<Badge[]>([]);
  useEffect(() => {
    if (!pubkey) return;
    let alive = true;
    void (async () => {
      const lists = (await once({ kinds: [PROFILE_BADGES], authors: [pubkey], "#d": ["profile_badges"] })).filter((e) => e.pubkey === pubkey);
      // 確かめてから新しいものを選ぶ（先に選ぶと、偽の新しい版 1 つで本物の一覧が隠れる）
      const list = await newestVerified(lists);
      if (!list) return;
      // a（定義）と、その直後の e（証）の組
      const pairs: { coord: string; award: string }[] = [];
      for (let i = 0; i < list.tags.length - 1; i++) {
        const [a, b] = [list.tags[i], list.tags[i + 1]];
        if (a[0] === "a" && a[1]?.startsWith("30009:") && b[0] === "e" && b[1]) pairs.push({ coord: a[1], award: b[1] });
      }
      const chosen = pairs.slice(0, MAX_BADGES);
      if (chosen.length === 0) return;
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
        out.push({
          coord: p.coord,
          name: (def.tagValue("name") || d.join(":")).slice(0, 60),
          description: def.tagValue("description")?.slice(0, 300),
          image: httpsOr(def.tagValue("image")),
          thumb: httpsOr(def.tags.find((t) => t[0] === "thumb")?.[1]),
          issuer,
        });
      }
      if (alive) setBadges(out);
    })();
    return () => {
      alive = false;
    };
  }, [pubkey]);
  return pubkey ? badges : [];
}

// ─── Nostr パスポート：もらったバッジを集めて飾る・お店や主催者としてバッジを作って渡す ───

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

/** 自分がもらったバッジ（定義を作った人が出した証だけ）と、いまプロフィールに飾っているもの */
export function useReceivedBadges(me: string | null, nonce = 0): { list: Received[]; shown: Set<string>; profileList: NDKEvent | null; loading: boolean } {
  const [st, setSt] = useState<{ key: string; list: Received[]; shown: Set<string>; profileList: NDKEvent | null; loading: boolean }>({
    key: "",
    list: [],
    shown: new Set(),
    profileList: null,
    loading: true,
  });
  const key = `${me}:${nonce}`;
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void (async () => {
      const [awards, lists] = await Promise.all([
        once({ kinds: [AWARD], "#p": [me], limit: 300 }),
        once({ kinds: [PROFILE_BADGES], authors: [me], "#d": ["profile_badges"] }),
      ]);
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
      // 飾る・外すときにこの一覧を土台にして署名し直すので、確かめたものだけ
      const profileList = await newestVerified(lists.filter((e) => e.pubkey === me));
      const shown = new Set((profileList?.tags ?? []).filter((t) => t[0] === "a").map((t) => t[1]));
      if (alive) setSt({ key, list, shown, profileList, loading: false });
    })();
    return () => {
      alive = false;
    };
  }, [me, key]);
  return st.key === key ? st : { list: [], shown: new Set(), profileList: null, loading: true };
}

/** もらったバッジをプロフィールに飾る・外す（kind 30008 の a と e の組） */
export async function setBadgeShown(current: NDKEvent | null, r: Received, on: boolean): Promise<void> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const tags: string[][] = [["d", "profile_badges"]];
  const old = current?.tags ?? [];
  for (let i = 0; i < old.length; i++) {
    const t = old[i];
    if (t[0] !== "a") continue;
    const e = old[i + 1]?.[0] === "e" ? old[i + 1] : null;
    if (t[1] === r.badge.coord) continue;
    tags.push([...t]);
    if (e) tags.push([...e]);
  }
  if (on) tags.push(["a", r.badge.coord], ["e", r.award.id]);
  const ev = new NDKEvent(ndk, { kind: PROFILE_BADGES, content: "", tags });
  await signAndPublishReplaceable(ev, (current?.created_at ?? 0) + 1);
}

/** 自分が作ったバッジ（お店・主催者として） */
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

/** バッジを渡す（kind 8。p に受け取る人） */
export async function awardBadge(badge: Badge, to: string[]): Promise<void> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  if (badge.issuer !== ndk.signer.pubkey) throw new Error("自分が作ったバッジだけを渡せます");
  const ev = new NDKEvent(ndk, { kind: AWARD, content: "", tags: [["a", badge.coord], ...to.map((p) => ["p", p])] });
  await signEvent(ev);
  await publishFast(ev);
}
