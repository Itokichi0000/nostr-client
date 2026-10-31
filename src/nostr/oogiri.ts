// 大喜利：お題の投稿（kind 1、["t","oogiri"]＋["noroshi-oogiri","odai"]）に返信で答え、
// おもしろい回答には座布団（kind 7、中身は :noroshi_zabuton:）を 1 人 1 枚ずつ贈る。
// ほかのクライアントでは、ふつうの投稿・返信・カスタム絵文字のリアクションに見える
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";

import { ZABUTON_CONTENT } from "@/lib/zabuton";
import { useAccount } from "./account";
import { ndk } from "./ndk";
import { onReconnect } from "./reconnect";
import { verified } from "./sigQueue";
import { useStatsStore } from "./stats";

export const OOGIRI_TAG = "noroshi-oogiri";
export const OOGIRI_T = "oogiri";

/** お題の投稿か */
export function isOdai(e: Pick<NDKEvent, "kind" | "tags">): boolean {
  return (e.kind === undefined || e.kind === NDKKind.Text) && e.tags.some((t) => t[0] === OOGIRI_TAG && t[1] === "odai");
}

/** お題を出すときに付けるタグ */
export const odaiTags = (): string[][] => [
  ["t", OOGIRI_T],
  [OOGIRI_TAG, "odai"],
];

/** リアクションが指している投稿（NIP-25：いちばん最後の e タグ） */
function targetOf(r: NDKEvent): string | undefined {
  for (let i = r.tags.length - 1; i >= 0; i--) {
    const t = r.tags[i];
    if (t[0] === "e" && /^[0-9a-f]{64}$/.test(t[1] ?? "")) return t[1];
  }
  return undefined;
}

/**
 * 回答ごとの座布団の枚数（贈った人の数。1 人が何度贈っても 1 枚）。
 * 数えるだけなので署名は確かめず、端末のキャッシュにも残さない（CLAUDE.md 10-58 章）。
 * 自分が贈った分は、リレーに届く前から数える（リアクションの数の表 stats の「自分の分」を見る）
 */
export function useZabuton(ids: string[]): { counts: Map<string, number>; mine: Set<string> } {
  const key = ids.join(",");
  const me = useAccount((s) => s.pubkey);
  const [givers, setGivers] = useState<Map<string, Set<string>>>(new Map());
  useEffect(() => {
    if (!key) return;
    const list = key.split(",");
    const found = new Map<string, Set<string>>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setGivers(new Map([...found].map(([k, v]) => [k, new Set(v)])));
    };
    let sub: ReturnType<typeof ndk.subscribe> | null = null;
    const start = () => {
      sub?.stop();
      sub = ndk.subscribe(
        { kinds: [NDKKind.Reaction], "#e": list, limit: 2000 },
        {
          closeOnEose: false,
          skipVerification: true,
          dontSaveToCache: true,
          cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
          onEvent: (r) => {
            if (r.content.trim() !== ZABUTON_CONTENT) return;
            const target = targetOf(r);
            if (!target || !list.includes(target)) return;
            const set = found.get(target) ?? new Set<string>();
            if (set.has(r.pubkey)) return;
            set.add(r.pubkey);
            found.set(target, set);
            timer ??= setTimeout(flush, 200);
          },
        },
      );
    };
    start();
    // リレーがつなぎ直されたら、購読を作り直す（NDK は REQ を送り直さない）
    const off = onReconnect(start);
    return () => {
      off();
      if (timer) clearTimeout(timer);
      sub?.stop();
    };
  }, [key]);
  // 自分が贈った（押した瞬間から）ものも足す
  const myIds = useStatsStore((s) => ids.filter((id) => Object.hasOwn(s.byId[id]?.mine ?? {}, ZABUTON_CONTENT)).join(","));
  return useMemo(() => {
    const mine = new Set(myIds ? myIds.split(",") : []);
    const counts = new Map<string, number>();
    for (const id of ids) {
      const set = givers.get(id);
      const n = (set?.size ?? 0) + (mine.has(id) && me && !set?.has(me) ? 1 : 0);
      counts.set(id, n);
    }
    return { counts, mine };
    // ids は key で決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [givers, myIds, me, key]);
}

/** 最近のお題（右の列の「いまのお題」）。開いたときに 1 回だけ取る */
export function useRecentOdai(enabled: boolean, max = 4): NDKEvent[] | null {
  const [list, setList] = useState<NDKEvent[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const since = Math.floor(Date.now() / 1000) - 7 * 86400;
    ndk
      .fetchEvents({ kinds: [NDKKind.Text], "#t": [OOGIRI_T], since, limit: 60 }, { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL })
      .then(async (events) => {
        const odai = [...events].filter(isOdai).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
        // 人の名前の下に出すので、署名を確かめてから
        const ok = await Promise.all(odai.slice(0, max * 3).map((e) => verified(e)));
        if (alive) setList(odai.slice(0, max * 3).filter((_, i) => ok[i]).slice(0, max));
      })
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [enabled, max]);
  return list;
}
