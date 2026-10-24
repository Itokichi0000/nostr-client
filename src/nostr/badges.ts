// バッジ（NIP-58）。プロフィールに出すバッジは本人の kind 30008（d=profile_badges）に、
// バッジの定義（kind 30009 の座標）と、受け取った証（kind 8 の id）の組で並ぶ。
// 証は、定義を作った人が出していて、その人宛て（p）のものだけを本物とみなす
import { NDKSubscriptionCacheUsage, type NDKEvent, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";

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

const httpsOr = (u: string | undefined) => (u && /^https:\/\//.test(u) ? u : undefined);

export function useProfileBadges(pubkey: string | undefined): Badge[] {
  const [badges, setBadges] = useState<Badge[]>([]);
  useEffect(() => {
    if (!pubkey) return;
    let alive = true;
    void (async () => {
      const lists = (await once({ kinds: [PROFILE_BADGES], authors: [pubkey], "#d": ["profile_badges"] })).filter((e) => e.pubkey === pubkey);
      const list = lists.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
      if (!list || !(await verified(list))) return;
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
        const def = defs
          .filter((x) => x.pubkey === issuer && x.tagValue("d") === d.join(":"))
          .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
        if (!def || !(await verified(award)) || !(await verified(def))) continue;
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
