// 見つける（信頼の輪）：フォローしている人たちが、たくさんフォローしている人。
// 知らない人を「つながり」で選ぶので、ばらまかれた宣伝のアカウントは上に来にくい
import { NDKKind, NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";

import { useMutedPubkeys } from "./mute";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";

export type Suggestion = { pubkey: string; count: number; via: string[] };

/** フォローの人のフォロー一覧（kind 3）を読み、何人にフォローされているかで並べる */
export function useFriendsOfFriends(
  me: string | null,
  follows: Set<string>,
  max = 80,
  { enabled = true, sample = 400 }: { enabled?: boolean; sample?: number } = {},
): { list: Suggestion[]; loading: boolean; from: number } {
  const [state, setState] = useState<{ key: string; byFollow: Map<string, string[]>; done: boolean }>({ key: "", byFollow: new Map(), done: false });
  const authors = useMemo(() => [...follows].sort().slice(0, sample), [follows, sample]);
  const key = `${me}:${authors.length}:${authors[0] ?? ""}`;
  useEffect(() => {
    if (authors.length === 0 || !enabled) return;
    const byFollow = new Map<string, string[]>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setState({ key, byFollow: new Map(byFollow), done: false });
    };
    const latest = new Map<string, number>();
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Contacts], authors },
      {
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) =>
          void verified(e).then((ok) => {
            if (!ok || (latest.get(e.pubkey) ?? 0) > (e.created_at ?? 0)) return;
            latest.set(e.pubkey, e.created_at ?? 0);
            byFollow.set(
              e.pubkey,
              e.tags.filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]),
            );
            timer ??= setTimeout(flush, 300);
          }),
        onEose: () => setTimeout(() => setState({ key, byFollow: new Map(byFollow), done: true }), 400),
      },
    );
    return () => {
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [authors, key, enabled]);
  const muted = useMutedPubkeys();
  const current = state.key === key ? state : { byFollow: new Map<string, string[]>(), done: false };
  const list = useMemo(() => {
    const counts = new Map<string, string[]>();
    for (const [follow, ps] of current.byFollow) {
      for (const p of new Set(ps)) {
        if (p === me || follows.has(p) || muted.has(p)) continue;
        const via = counts.get(p) ?? [];
        via.push(follow);
        counts.set(p, via);
      }
    }
    return [...counts]
      .filter(([, via]) => via.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, max)
      .map(([pubkey, via]) => ({ pubkey, count: via.length, via: via.slice(0, 3) }));
  }, [current.byFollow, me, follows, muted, max]);
  return { list, loading: authors.length > 0 && !current.done, from: current.byFollow.size };
}
