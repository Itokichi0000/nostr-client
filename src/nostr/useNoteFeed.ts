import { NDKRelaySet, NDKSubscriptionCacheUsage, type NDKEvent, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useCallback, useEffect, useRef, useState } from "react";

import { useAccount } from "./account";
import { ndk } from "./ndk";
import { watchStats } from "./stats";

const PAGE = 50;
const FLUSH_MS = 80;
/** 引っぱって更新の表示を、EOSE が来なくてもこれで消す */
const REFRESH_TIMEOUT_MS = 8000;

type FeedFilter = Omit<NDKFilter, "limit" | "until" | "since">;

type FeedState = {
  key: string;
  events: NDKEvent[];
  /** 一覧の下にスクロールしているあいだに届いた新着（一覧にはまだ出していない） */
  pending: NDKEvent[];
  eose: boolean;
  loadingMore: boolean;
  exhausted: boolean;
  refreshing: boolean;
};

const initial = (key: string): FeedState => ({
  key,
  events: [],
  pending: [],
  eose: false,
  loadingMore: false,
  exhausted: false,
  refreshing: false,
});

const newestFirst = (a: NDKEvent, b: NDKEvent) => (b.created_at ?? 0) - (a.created_at ?? 0);

export type NoteFeed = ReturnType<typeof useNoteFeed>;

/**
 * 投稿の一覧（新しい順）。最初の 1 ページを購読し続けて新着を受け取り、
 * loadMore で古い投稿をさかのぼる。filter が null のあいだは何もしない。
 * key が変わったら購読し直す（filter の中身が大きいときに比較を軽くするため）。
 *
 * 一覧を下まで読んでいるあいだ（setFrozen(true)）に届いた新着は、読んでいる位置がずれないよう
 * pending に溜めておき、先頭に戻ったときか showPending() でまとめて差し込む。
 */
export function useNoteFeed(filter: FeedFilter | null, key: string, relayUrls?: string[]) {
  const me = useAccount((s) => s.pubkey);
  const [stored, setState] = useState<FeedState>(() => initial(key));
  // key が変わった直後は、前の一覧を見せずに空から始める
  const state = stored.key === key ? stored : initial(key);
  // 引っぱって更新：同じ key のまま購読し直す（取得済みの投稿は残す）
  const [nonce, setNonce] = useState(0);

  const mapRef = useRef(new Map<string, NDKEvent>());
  const mapKeyRef = useRef<string | null>(null);
  const bufferRef = useRef(new Set<string>());
  const frozenRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filterRef = useRef(filter);
  const relaysRef = useRef(relayUrls);
  const meRef = useRef(me);
  // loadMore・setFrozen から、いまの購読の関数を使うため
  const addRef = useRef<((e: NDKEvent, older?: boolean) => void) | null>(null);
  const updateRef = useRef<((patch: Partial<FeedState>) => void) | null>(null);
  const flushRef = useRef<(() => void) | null>(null);
  const relaySetRef = useRef<NDKRelaySet | undefined>(undefined);
  const cacheUsageRef = useRef(NDKSubscriptionCacheUsage.PARALLEL);

  useEffect(() => {
    filterRef.current = filter;
    relaysRef.current = relayUrls;
    meRef.current = me;
  });

  // アカウントを切り替えると反応の数は数え直しになるので、表示中の投稿の分を取り直す
  useEffect(() => {
    watchStats([...mapRef.current.keys()], me);
  }, [me]);

  useEffect(() => {
    if (mapKeyRef.current !== key) {
      mapRef.current = new Map();
      mapKeyRef.current = key;
      bufferRef.current = new Set();
      // 別のフィードに切り替えたら先頭から見せる（下まで読んでいた状態を持ち越さない）
      frozenRef.current = false;
    }
    const map = mapRef.current;
    const buffer = bufferRef.current;
    const f = filterRef.current;
    if (!f) return;

    const update = (patch: Partial<FeedState>) =>
      setState((s) => ({ ...(s.key === key ? s : initial(key)), ...patch }));

    const flush = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      const events: NDKEvent[] = [];
      const pending: NDKEvent[] = [];
      for (const e of map.values()) (buffer.has(e.id) ? pending : events).push(e);
      events.sort(newestFirst);
      pending.sort(newestFirst);
      update({ events, pending });
      watchStats(
        events.map((e) => e.id),
        meRef.current,
      );
    };
    const add = (event: NDKEvent, older = false) => {
      if (map.has(event.id)) return;
      map.set(event.id, event);
      // さかのぼって読んだ古い投稿は下に足すだけなので、溜めずにすぐ出す
      if (frozenRef.current && !older) buffer.add(event.id);
      if (!timerRef.current) timerRef.current = setTimeout(flush, FLUSH_MS);
    };

    // 決まったリレーだけから読むフィード（日本語など）
    const urls = relaysRef.current;
    const relaySet = urls && urls.length > 0 ? NDKRelaySet.fromRelayUrls(urls, ndk) : undefined;
    relaySetRef.current = relaySet;

    // 全文検索（NIP-50）は端末のキャッシュでは絞り込めない（search を無視して全部返す）ので、リレーだけに聞く。
    // リレーを決めて読む全体のフィードも、端末のキャッシュ（ほかのリレーで見た投稿）を混ぜない
    const relayScoped = relaySet && !f.authors && !f.ids;
    const cacheUsage =
      f.search || relayScoped ? NDKSubscriptionCacheUsage.ONLY_RELAY : NDKSubscriptionCacheUsage.PARALLEL;
    cacheUsageRef.current = cacheUsage;
    const refreshTimer = setTimeout(() => update({ refreshing: false }), REFRESH_TIMEOUT_MS);
    const sub = ndk.subscribe(
      { ...f, limit: PAGE },
      {
        relaySet,
        closeOnEose: false,
        cacheUsage,
        onEvent: (e) => add(e),
        onEose: () => {
          clearTimeout(refreshTimer);
          update({ eose: true, refreshing: false });
        },
      },
    );
    addRef.current = add;
    updateRef.current = update;
    flushRef.current = flush;
    // 引っぱって更新で購読し直したとき、直前に届いてまだ出していない投稿も出す
    if (map.size > 0 && !timerRef.current) timerRef.current = setTimeout(flush, FLUSH_MS);

    return () => {
      sub.stop();
      clearTimeout(refreshTimer);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      addRef.current = null;
      updateRef.current = null;
      flushRef.current = null;
    };
  }, [key, nonce]);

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
        cacheUsage: cacheUsageRef.current,
        onEvent: (e) => {
          if (!mapRef.current.has(e.id)) received += 1;
          add(e, true);
        },
        onEose: () => update(received === 0 ? { loadingMore: false, exhausted: true } : { loadingMore: false }),
      },
    );
  }, [loadingMore, exhausted]);

  /** 溜めていた新着を一覧に差し込む */
  const showPending = useCallback(() => {
    if (bufferRef.current.size === 0) return;
    bufferRef.current.clear();
    flushRef.current?.();
  }, []);

  /** 一覧を下まで読んでいるあいだは true（新着を溜める）。先頭に戻ったら false */
  const setFrozen = useCallback(
    (frozen: boolean) => {
      if (frozenRef.current === frozen) return;
      frozenRef.current = frozen;
      if (!frozen) showPending();
    },
    [showPending],
  );

  const refresh = useCallback(() => {
    if (!filterRef.current) return;
    showPending();
    updateRef.current?.({ refreshing: true });
    setNonce((n) => n + 1);
  }, [showPending]);

  return {
    key,
    events: state.events,
    pending: state.pending,
    eose: state.eose,
    loadMore,
    loadingMore,
    exhausted,
    refreshing: state.refreshing,
    refresh,
    showPending,
    setFrozen,
  };
}
