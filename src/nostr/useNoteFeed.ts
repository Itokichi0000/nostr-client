import { NDKRelaySet, NDKSubscriptionCacheUsage, type NDKEvent, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useCallback, useEffect, useRef, useState } from "react";

import { useAccount } from "./account";
import { ndk } from "./ndk";
import { watchStats } from "./stats";

const PAGE = 50;
const FLUSH_MS = 80;

type FeedFilter = Omit<NDKFilter, "limit" | "until" | "since">;

type FeedState = {
  key: string;
  events: NDKEvent[];
  eose: boolean;
  loadingMore: boolean;
  exhausted: boolean;
};

const initial = (key: string): FeedState => ({ key, events: [], eose: false, loadingMore: false, exhausted: false });

/**
 * 投稿の一覧（新しい順）。最初の 1 ページを購読し続けて新着を受け取り、
 * loadMore で古い投稿をさかのぼる。filter が null のあいだは何もしない。
 * key が変わったら購読し直す（filter の中身が大きいときに比較を軽くするため）。
 */
export function useNoteFeed(filter: FeedFilter | null, key: string, relayUrls?: string[]) {
  const me = useAccount((s) => s.pubkey);
  const [stored, setState] = useState<FeedState>(() => initial(key));
  // key が変わった直後は、前の一覧を見せずに空から始める
  const state = stored.key === key ? stored : initial(key);

  const mapRef = useRef(new Map<string, NDKEvent>());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filterRef = useRef(filter);
  const relaysRef = useRef(relayUrls);
  const meRef = useRef(me);
  // loadMore から、いまの購読の追加・更新関数を使うため
  const addRef = useRef<((e: NDKEvent) => void) | null>(null);
  const updateRef = useRef<((patch: Partial<FeedState>) => void) | null>(null);
  const relaySetRef = useRef<NDKRelaySet | undefined>(undefined);

  useEffect(() => {
    filterRef.current = filter;
    relaysRef.current = relayUrls;
    meRef.current = me;
  });

  useEffect(() => {
    const map = new Map<string, NDKEvent>();
    mapRef.current = map;
    const f = filterRef.current;
    if (!f) return;

    const update = (patch: Partial<FeedState>) =>
      setState((s) => ({ ...(s.key === key ? s : initial(key)), ...patch }));

    const flush = () => {
      timerRef.current = null;
      const events = [...map.values()].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
      update({ events });
      watchStats(
        events.map((e) => e.id),
        meRef.current,
      );
    };
    const add = (event: NDKEvent) => {
      if (map.has(event.id)) return;
      map.set(event.id, event);
      if (!timerRef.current) timerRef.current = setTimeout(flush, FLUSH_MS);
    };

    // 決まったリレーだけから読むフィード（日本語など）
    const urls = relaysRef.current;
    const relaySet = urls && urls.length > 0 ? NDKRelaySet.fromRelayUrls(urls, ndk) : undefined;
    relaySetRef.current = relaySet;

    const sub = ndk.subscribe(
      { ...f, limit: PAGE },
      {
        relaySet,
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: add,
        onEose: () => update({ eose: true }),
      },
    );
    addRef.current = add;
    updateRef.current = update;

    return () => {
      sub.stop();
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      addRef.current = null;
      updateRef.current = null;
    };
  }, [key]);

  const { loadingMore, exhausted } = state;
  const loadMore = useCallback(() => {
    const f = filterRef.current;
    const add = addRef.current;
    const update = updateRef.current;
    if (!f || !add || !update || loadingMore || exhausted || mapRef.current.size === 0) return;
    let oldest = Infinity;
    for (const e of mapRef.current.values()) oldest = Math.min(oldest, e.created_at ?? Infinity);
    if (!Number.isFinite(oldest)) return;

    update({ loadingMore: true });
    let received = 0;
    ndk.subscribe(
      { ...f, until: oldest - 1, limit: PAGE },
      {
        relaySet: relaySetRef.current,
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => {
          if (!mapRef.current.has(e.id)) received += 1;
          add(e);
        },
        onEose: () => update(received === 0 ? { loadingMore: false, exhausted: true } : { loadingMore: false }),
      },
    );
  }, [loadingMore, exhausted]);

  return { events: state.events, eose: state.eose, loadMore, loadingMore, exhausted };
}
