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
  const [events, setEvents] = useState<NDKEvent[]>([]);
  const [loading, setLoading] = useState(true);
  // リレーが「ここまで」（EOSE）を返したか。返さないまま 8 秒たったら「読めなかった」（本当にないのとは分ける）
  const [ended, setEnded] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!filters || filters.length === 0) return;
    const latest = new Map<string, NDKEvent>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setEvents([...latest.values()]);
    };
    const sub = ndk.subscribe(filters, {
      closeOnEose: !live,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) =>
        void verified(e).then((ok) => {
          if (!ok) return;
          const c = coordOf(e);
          const prev = latest.get(c);
          if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
          latest.set(c, e);
          timer ??= setTimeout(flush, 150);
        }),
      onEose: () => {
        setEnded(true);
        setLoading(false);
      },
    });
    const stop = setTimeout(() => setLoading(false), 8000);
    return () => {
      clearTimeout(stop);
      if (timer) clearTimeout(timer);
      sub.stop();
    };
    // 条件は key で決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, live, tick]);
  // もう一度読む（押したときに「読み込み中」へ戻してから読み直す）
  const reload = useCallback(() => {
    setLoading(true);
    setEnded(false);
    setTick((n) => n + 1);
  }, []);
  return useMemo(
    () => ({ events: filters ? events : [], loading: filters ? loading : false, failed: !!filters && !loading && !ended, reload }),
    [events, loading, ended, filters, reload],
  );
}

/** naddr の 1 つ（見つからなければ null、読み込み中は undefined） */
export function useAddressable(naddr: string | undefined, kinds?: number[]): NDKEvent | null | undefined {
  const filter = useMemo(() => (naddr ? filterFromNaddr(naddr, kinds) : null), [naddr, kinds]);
  const { events, loading } = useAddressables(filter ? [filter] : null, naddr ?? "");
  if (!filter) return null;
  if (events[0]) return events[0];
  return loading ? undefined : null;
}
