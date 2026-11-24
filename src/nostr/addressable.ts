// 置き換え型（アドレスで指す）イベントを読む小さな道具。ライブ配信（30311）・
// イベントの予定（31922 / 31923）・バッジ（30009）などで使う。同じ座標はいちばん新しいものだけ、署名を確かめてから
import { NDKSubscriptionCacheUsage, nip19, type NDKEvent, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useCallback, useEffect, useMemo, useState } from "react";

import { safeNaddr } from "@/lib/nip19Safe";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";

export const coordOf = (e: NDKEvent) => `${e.kind}:${e.pubkey}:${e.tagValue("d") ?? ""}`;

/** naddr（他人が書いた d が長すぎるなどで作れなければ ""。描いている途中で投げないように） */
export function naddrOf(e: NDKEvent): string {
  return safeNaddr(e.kind ?? 0, e.pubkey, e.tagValue("d") ?? "") ?? "";
}

/** naddr を座標の条件にする（kind を限るときは kinds に） */
export function filterFromNaddr(naddr: string, kinds?: number[]): NDKFilter | null {
  try {
    const d = nip19.decode(naddr);
    if (d.type !== "naddr") return null;
    if (kinds && !kinds.includes(d.data.kind)) return null;
    return { kinds: [d.data.kind], authors: [d.data.pubkey], "#d": [d.data.identifier] } as NDKFilter;
  } catch {
    return null;
  }
}

/**
 * 条件に合う置き換え型のイベントを集める（座標ごとにいちばん新しいもの）。key が変わったら読み直す。
 * closeOnEose で 1 回だけ読む（live にすると、届くたびに増える）
 */
export function useAddressables(filters: NDKFilter[] | null, key: string, live = false): { events: NDKEvent[]; loading: boolean; failed: boolean; reload: () => void } {
  const [tick, setTick] = useState(0);
  const [st, setSt] = useState<{ key: string; tick: number; live: boolean; events: NDKEvent[]; loading: boolean; ended: boolean } | null>(null);
  const enabled = !!filters?.length;
  useEffect(() => {
    if (!filters?.length) return;
    const latest = new Map<string, NDKEvent>();
    let active = true;
    let ended = false;
    let timedOut = false;
    let pending = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (active) setSt({ key, tick, live, events: [...latest.values()], loading: !timedOut && (!ended || pending > 0), ended });
    };
    const sub = ndk.subscribe(filters, {
      closeOnEose: !live,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) => {
        pending++;
        void verified(e).then((ok) => {
          if (!active) return;
          pending--;
          if (ok) {
            const c = coordOf(e);
            const prev = latest.get(c);
            if (!prev || (prev.created_at ?? 0) < (e.created_at ?? 0)) latest.set(c, e);
          }
          timer ??= setTimeout(flush, 150);
        });
      },
      onEose: () => {
        ended = true;
        flush();
      },
    });
    const stop = setTimeout(() => {
      timedOut = true;
      flush();
    }, 8000);
    return () => {
      active = false;
      clearTimeout(stop);
      if (timer) clearTimeout(timer);
      sub.stop();
    };
    // 条件は key で決まる。古い購読の署名確認が終わっても、新しい結果へ混ぜない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, live, tick, enabled]);
  const cur = st?.key === key && st.tick === tick && st.live === live ? st : null;
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return useMemo(() => ({ events: enabled ? cur?.events ?? [] : [], loading: enabled && (cur?.loading ?? true), failed: enabled && !!cur && !cur.loading && !cur.ended, reload }), [cur, enabled, reload]);
}

/** naddr の 1 つ（見つからなければ null、読み込み中は undefined） */
export function useAddressable(naddr: string | undefined, kinds?: number[]): NDKEvent | null | undefined {
  const filter = useMemo(() => (naddr ? filterFromNaddr(naddr, kinds) : null), [naddr, kinds]);
  const { events, loading } = useAddressables(filter ? [filter] : null, naddr ?? "");
  if (!filter) return null;
  if (events[0]) return events[0];
  return loading ? undefined : null;
}
