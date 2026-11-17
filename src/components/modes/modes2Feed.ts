// 表示モード（modes2）で共通に使うもの：画面が見えていてアプリが前にあるか・古い投稿をさかのぼって集める・
// マイミク（相互フォロー）を調べる・その日の自分の投稿を読む。
//
// モードの部品は、ふだんは feed を描くだけ（registry.ts の決まり）。ここにある「読みに行く」もの（マイミク・その日の投稿）は、
// どれもモードを開いているあいだだけ、閉じる問い合わせ（closeOnEose）で 1 回読む。署名は使う前に確かめる
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";

import { kv } from "@/lib/kv";
import { ndk } from "@/nostr/ndk";
import { verified } from "@/nostr/sigQueue";
import type { NoteFeed } from "@/nostr/useNoteFeed";
import { dayKeyRange } from "./modes2Math";

/** 画面が見えていて、アプリが前にあるか（ずっと動くもの・タイマーは、これが false のあいだ止める） */
export function useScreenLive(): boolean {
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => setActive(st === "active"));
    return () => sub.remove();
  }, []);
  return focused && active;
}

/**
 * 新着をそのまま一覧に入れる（feed を止めない）。タイムライン（NoteList）は外れるときに feed を止める（ほかの画面のあいだ新着を溜める）ので、
 * モードに切り替えたあとも止まったままになり、新着が pending に溜まって出なかった。見えているあいだは止めず、ほかの画面を開いたら止める
 */
export function useLiveFeed(feed: NoteFeed) {
  const { setFrozen } = feed;
  useFocusEffect(
    useCallback(() => {
      setFrozen(false);
      return () => setFrozen(true);
    }, [setFrozen]),
  );
}

/**
 * since より古い投稿が手元に来るまで、feed をさかのぼる（maxDig 回まで）。開いているあいだは feed を止める
 * （先頭の新着で古い投稿を落とさない。朝刊モードと同じ）。返すのは、まださかのぼっている途中か
 */
export function useDigFeed(feed: NoteFeed, since: number, maxDig = 8): boolean {
  const { setFrozen, loadMore, loadingMore } = feed;
  useEffect(() => {
    setFrozen(true);
    return () => setFrozen(false);
  }, [setFrozen]);
  const [dug, setDug] = useState({ key: feed.key, n: 0 });
  const tries = dug.key === feed.key ? dug.n : 0;
  const oldest = feed.events.length > 0 ? (feed.events[feed.events.length - 1].created_at ?? 0) : Infinity;
  const needMore = feed.eose && !feed.exhausted && oldest >= since && tries < maxDig;
  useEffect(() => {
    if (!needMore || loadingMore) return;
    const timer = setTimeout(() => {
      setDug((d) => ({ key: feed.key, n: d.key === feed.key ? d.n + 1 : 1 }));
      loadMore();
    }, 0);
    return () => clearTimeout(timer);
  }, [needMore, loadingMore, loadMore, feed.key]);
  return needMore || loadingMore || !feed.eose;
}

// ─── マイミク（相互フォロー） ─────────────────────────────

/** 覚えておく時間（6 時間たったら調べ直す） */
const MUTUAL_KEEP_SEC = 6 * 3600;
const MUTUAL_TIMEOUT_MS = 10_000;
const CHUNK = 200;
const HEX64 = /^[0-9a-f]{64}$/;
const keyOf = (me: string) => `noroshi.mode.mutuals.${me}`;

type MutualRecord = { at: number; list: string[] };
const mutualMemory = new Map<string, MutualRecord>();
const running = new Map<string, Promise<string[]>>();

function readMutuals(me: string): MutualRecord | null {
  const mem = mutualMemory.get(me);
  if (mem) return mem;
  try {
    const raw: unknown = JSON.parse(kv.getItem(keyOf(me)) ?? "null");
    if (raw && typeof raw === "object") {
      const r = raw as { at?: unknown; list?: unknown };
      if (typeof r.at === "number" && Array.isArray(r.list)) {
        const rec = { at: r.at, list: r.list.filter((x): x is string => typeof x === "string" && HEX64.test(x)).slice(0, 2000) };
        mutualMemory.set(me, rec);
        return rec;
      }
    }
  } catch {}
  return null;
}

/** ログアウト・アカウントを外すとき（forgetAccount.ts） */
export function forgetMutuals(me: string) {
  mutualMemory.delete(me);
  try {
    kv.removeItem(keyOf(me));
  } catch {}
}

/**
 * フォローの人のフォロー一覧（kind 3）のうち、自分を入れているものを探す（安全の設定の「フォローのフォロー」と同じ道。shield.ts）。
 * 大きな一覧を NDK に全部確かめさせず、使うものだけを verified() で確かめる。確かめていないものは端末のキャッシュに入れない
 */
function lookupMutuals(me: string, follows: readonly string[]): Promise<string[]> {
  const run = running.get(me);
  if (run) return run;
  const job = new Promise<string[]>((resolve) => {
    const authors = follows.filter((p) => p !== me && HEX64.test(p));
    const want = new Set(authors);
    const found = new Set<string>();
    const checks: Promise<void>[] = [];
    const subs: NDKSubscription[] = [];
    let open = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const s of subs) s.stop();
      void Promise.all(checks).then(() => resolve([...found]));
    };
    const timer = setTimeout(finish, MUTUAL_TIMEOUT_MS);
    for (let i = 0; i < authors.length; i += CHUNK) {
      open++;
      subs.push(
        ndk.subscribe(
          { kinds: [NDKKind.Contacts], authors: authors.slice(i, i + CHUNK), "#p": [me] },
          {
            closeOnEose: true,
            cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
            skipVerification: true,
            skipValidation: true,
            dontSaveToCache: true,
            onEvent: (e: NDKEvent) => {
              if (!want.has(e.pubkey) || found.has(e.pubkey)) return;
              if (!e.tags.some((t) => t[0] === "p" && t[1] === me)) return;
              checks.push(
                verified(e, false).then((ok) => {
                  if (ok) found.add(e.pubkey);
                }),
              );
            },
            onEose: () => {
              open--;
              if (open <= 0) setTimeout(finish, 300);
            },
          },
        ),
      );
    }
    if (open === 0) finish();
  }).then((list) => {
    running.delete(me);
    const rec = { at: Math.floor(Date.now() / 1000), list };
    mutualMemory.set(me, rec);
    try {
      kv.setItem(keyOf(me), JSON.stringify(rec));
    } catch {}
    return list;
  });
  running.set(me, job);
  return job;
}

/** マイミク（自分がフォローしていて、自分をフォローしている人）。覚えているものをすぐ返し、古ければ調べ直す */
export function useMutuals(me: string | null, follows: ReadonlySet<string>): { list: string[]; loading: boolean } {
  // 調べ終わった結果（覚えているものは readMutuals から描くときに読む）
  const [found, setFound] = useState<{ me: string; list: string[] } | null>(null);
  const size = follows.size;
  useEffect(() => {
    if (!me || size === 0) return;
    const rec = readMutuals(me);
    if (rec && Math.floor(Date.now() / 1000) - rec.at < MUTUAL_KEEP_SEC) return;
    let alive = true;
    void lookupMutuals(me, [...follows]).then((list) => {
      if (alive) setFound({ me, list });
    });
    return () => {
      alive = false;
    };
    // follows の中身は size で見る（同じ人数の入れ替えは、6 時間後の調べ直しで拾う）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, size]);
  const rec = me ? (found?.me === me ? { list: found.list, at: 0 } : readMutuals(me)) : null;
  // 今もフォローしている人だけ
  const list = rec ? rec.list.filter((p) => follows.has(p)) : [];
  return { list, loading: !!me && !rec && size > 0 };
}

// ─── その日の投稿（草モードの「自分」） ─────────────────────────────

const DAY_LIMIT = 100;
const DAY_TIMEOUT_MS = 8000;

/** その人のその日（端末の日付 YYYY-MM-DD）の投稿（kind 1、新しい順。署名を確かめたものだけ）。day が null なら読まない */
export function useDayPosts(pubkey: string | null, day: string | null): { events: NDKEvent[]; loading: boolean } {
  const want = pubkey && day ? `${pubkey}:${day}` : null;
  const [state, setState] = useState<{ key: string | null; events: NDKEvent[]; loading: boolean }>({ key: null, events: [], loading: false });
  useEffect(() => {
    if (!want || !pubkey || !day) return;
    const range = dayKeyRange(day);
    if (!range) return;
    let alive = true;
    const got = new Map<string, NDKEvent>();
    let done = false;
    let sub: NDKSubscription | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      const list = [...got.values()];
      void Promise.all(list.map((e) => verified(e).then((ok) => (ok ? e : null)))).then((ok) => {
        if (!alive) return;
        const events = ok.filter((e): e is NDKEvent => !!e).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
        setState({ key: want, events, loading: false });
      });
    };
    const timer = setTimeout(finish, DAY_TIMEOUT_MS);
    sub = ndk.subscribe(
      { kinds: [NDKKind.Text], authors: [pubkey], since: range.start, until: range.end - 1, limit: DAY_LIMIT },
      {
        closeOnEose: true,
        skipVerification: true,
        dontSaveToCache: true,
        onEvent: (e: NDKEvent) => {
          if (e.pubkey === pubkey) got.set(e.id, e);
        },
        onEose: () => finish(),
      },
    );
    if (done) sub.stop();
    return () => {
      alive = false;
      done = true;
      clearTimeout(timer);
      sub?.stop();
    };
  }, [want, pubkey, day]);
  return state.key === want ? { events: state.events, loading: state.loading } : { events: [], loading: !!want };
}
