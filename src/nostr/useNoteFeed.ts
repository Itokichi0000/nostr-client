import {
  normalizeRelayUrl,
  NDKRelaySet,
  NDKSubscriptionCacheUsage,
  type NDKEvent,
  type NDKFilter,
  type NDKRelay,
  type NDKSubscription,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { onMemoryPressure } from "@/lib/memoryTrim";

import { useAccount } from "./account";
import { checkOtherCopy } from "./genuineCopies";
import { ndk } from "./ndk";
import { onReconnect } from "./reconnect";
import { holdRelay, readRelaySet, releaseRelay } from "./relayUse";
import { forgetWatched, watchStats } from "./stats";

const PAGE = 50;
/** 引っぱって更新・裏から戻ったときに、離れていた間の分としてまとめて取る数 */
const CATCH_UP = 300;
/**
 * 届いた投稿を一覧に書く間（ミリ秒）。開いた直後（最初の EOSE まで）はすぐ、先頭を見ているあいだは 0.25 秒ごと、
 * 下を読んでいるあいだ（新着は「新しいのろし N 件」に溜めるだけ）は 1 秒ごとにまとめる。
 * 前は 0.08 秒ごとで、公開リレーで新着が届き続けると、一覧の絞り込みと描き直しが 1 秒に十数回走っていた
 * （Amethyst も、一覧に書くのは 0.25 秒ごと：FeedContentState.kt）
 */
const FIRST_FLUSH_MS = 80;
const LIVE_FLUSH_MS = 250;
const FROZEN_FLUSH_MS = 1000;
/**
 * アプリ・タブが裏に回ってこれだけたったら、新着の購読を止める（戻ったときに、離れていた間の分をまとめて取る）。
 * 隠れたウインドウ（Mac アプリ・開いたままのブラウザのタブ）で、見えない一覧に新着を書き続け、署名を確かめ続けていた
 * （Amethyst も、裏に回って 30 秒で購読を閉じる：LifecycleAwareKeyDataSourceSubscription.kt）
 */
const PAUSE_AFTER_MS = 30_000;
/** 引っぱって更新の表示・最初の読み込み中の表示を、EOSE が来なくてもこれで消す */
const REFRESH_TIMEOUT_MS = 8000;
/**
 * 先頭を見ているあいだに持っておく投稿の数の上限。届き続ける新着で一覧が伸び続けると、
 * 並べ直し・反応の数え直し・描き直しが投稿の数に比例して重くなり、使うほど遅くなっていた。
 * 超えたら古い方を落として KEEP_EVENTS 件にする（下へ読めば、また取りに行く）。
 * 下まで読んでいるあいだは、読んでいる位置を守るため落とさない（nostter・Rabbit も同じく 50 件ほどに抑えている）
 */
const MAX_EVENTS = 300;
const KEEP_EVENTS = 150;
/** 引っぱって更新したときに、反応の数を取り直す投稿の数（上から） */
const REFRESH_STATS = 50;
/** さかのぼって読むのを、EOSE が来なくてもこれで終える */
const LOAD_MORE_TIMEOUT_MS = 10_000;
/** これより長くアプリを離れていたら、戻ったときに購読し直す（iPhone は裏にいる間に接続が切れ、
 * NDK はつなぎ直しても続きの購読を送り直さないため、新着が止まってしまう） */
const RESUME_AFTER_MS = 20_000;
let feedCount = 0;

/**
 * since は、さかのぼらない一覧（ハイライトの 24 時間など）が、はじめの読み込みの下限に使う（作り直しで、前に見た時刻からに変わる）
 */
type FeedFilter = Omit<NDKFilter, "limit" | "until">;

// ─── 離れたフィードの写し（#111 ホームのタブを切り替えると固まる） ───
// ホームのタブを切り替えると key が変わり、前のフィードの投稿を全部捨てていた。戻るたびに、全員の書き込みリレーへ 1 ページ目を
// 聞き直し（フォロー 300 人・リレー 20 個で 1000 件ほど、ハイライトは 1 つのリレーから 500 件）、届くたびに一覧を描き直していた。
// 離れるときに持っていた投稿を覚えておき、戻ったらそこから描いて、離れていたあいだの分だけを聞く（引っぱって更新・裏から戻ったときと同じ）

/** 覚えておくフィードの数（ホームのタブの数くらい）と時間、1 つのフィードに覚える投稿の数 */
const SNAPSHOT_FEEDS = 6;
const SNAPSHOT_TTL_MS = 15 * 60_000;
const SNAPSHOT_EVENTS = 1000;

type FeedSnapshot = {
  owner: string | null;
  revision: string | undefined;
  relaysKey: string;
  map: Map<string, NDKEvent>;
  events: NDKEvent[];
  cursor: number | null;
  exhausted: boolean;
  at: number;
};
const snapshots = new Map<string, FeedSnapshot>();

function saveSnapshot(key: string, snap: FeedSnapshot) {
  if (snap.map.size === 0) return;
  // 多すぎるときは新しいほうだけ（さかのぼる一覧は、下限もそこまで上げる）
  if (snap.map.size > SNAPSHOT_EVENTS) {
    const keep = [...snap.map.values()].sort(newestFirst).slice(0, SNAPSHOT_EVENTS);
    snap.map = new Map(keep.map((e) => [e.id, e]));
    const floor = keep[keep.length - 1]?.created_at;
    if (snap.cursor !== null && floor !== undefined) snap.cursor = Math.max(snap.cursor, floor);
    snap.events = snap.events.filter((e) => snap.map.has(e.id));
  }
  snapshots.delete(key);
  snapshots.set(key, snap);
  while (snapshots.size > SNAPSHOT_FEEDS) snapshots.delete(snapshots.keys().next().value!);
}

/** 戻ってきたフィードの写し（同じアカウント・同じリレー・新しいものだけ）。読んだだけでは消さない（描くたびに読む） */
function peekSnapshot(key: string, owner: string | null, relaysKey: string): FeedSnapshot | null {
  const snap = snapshots.get(key);
  if (!snap) return null;
  if (snap.owner !== owner || snap.relaysKey !== relaysKey || Date.now() - snap.at > SNAPSHOT_TTL_MS) {
    snapshots.delete(key);
    return null;
  }
  return snap;
}

/** ログアウト・アカウントを外すとき、メモリが足りないとき：覚えた写しを捨てる */
export function forgetFeedSnapshots() {
  snapshots.clear();
}
onMemoryPressure(() => forgetFeedSnapshots());

/**
 * 画面に出すときに確かめる一覧（verifyOnShow）の購読：NDK に署名を確かめさせない・確かめていないものを端末のキャッシュに入れない
 * （NDK はキャッシュから読んだものを確かめないので、キャッシュには確かめたものだけを入れる。verifyShown.ts が確かめてから入れる）
 */
const lazyOpts = (lazy: boolean) => (lazy ? { skipVerification: true, dontSaveToCache: true } : {});

type FeedState = {
  key: string;
  events: NDKEvent[];
  /** 一覧の下にスクロールしているあいだに届いた新着（一覧にはまだ出していない） */
  pending: NDKEvent[];
  eose: boolean;
  loadingMore: boolean;
  exhausted: boolean;
  refreshing: boolean;
  /**
   * 古い方を落とした回数。一覧（FlashList）はこれを key にして作り直す。
   * FlashList は一度に大きく減ると、描いている途中の行の位置を探せず「not enough layouts」で落ち、
   * React が画面全体を描き直して立て直していた（公開リレーで新着が多いと、数分ごとに起きて重くなる）
   */
  trims: number;
};

/** 空の一覧（描くたびに新しい空の配列を作らない。中身が同じなら同じものを返すため） */
const NO_EVENTS: NDKEvent[] = [];

const initial = (key: string): FeedState => ({
  key,
  events: NO_EVENTS,
  pending: NO_EVENTS,
  eose: false,
  loadingMore: false,
  exhausted: false,
  refreshing: false,
  trims: 0,
});

const newestFirst = (a: NDKEvent, b: NDKEvent) => (b.created_at ?? 0) - (a.created_at ?? 0);

/** key の一覧のはじめの状態：前に見ていたフィードなら、そのとき出していた投稿から（読み込み中の影を出さず、一度に描く） */
function initialFor(key: string, owner: string | null, relaysKey: string, reading: boolean): FeedState {
  const snap = reading ? peekSnapshot(key, owner, relaysKey) : null;
  if (!snap) return initial(key);
  return { ...initial(key), events: snap.events, eose: true, exhausted: snap.exhausted };
}

/** リレーごとの、1 回の問い合わせで返ってきた数と、そのいちばん古い時刻 */
type RelayPages = Map<string, { n: number; oldest: number }>;

function countPage(pages: RelayPages, relay: NDKRelay | undefined, createdAt: number | undefined) {
  if (!relay) return;
  const p = pages.get(relay.url) ?? { n: 0, oldest: Infinity };
  p.n += 1;
  p.oldest = Math.min(p.oldest, createdAt ?? Infinity);
  pages.set(relay.url, p);
}

/**
 * 一覧の下限：頼んだ数（limit）をいっぱいに返したリレーのうち、いちばん新しい「いちばん古い投稿」。
 * いっぱいに返したリレーは、そこより前を返していない。リレーごとに返ってくる古さは違い（新着の多いリレーの 50 件は 10 分、
 * 少ないリレーの 50 件は 3 日）、いちばん古いものを下限にすると、その間の投稿をさかのぼっても取りに行かず、黙って抜けていた
 * （Amethyst もリレーごとに分けてさかのぼる：BackwardRelayPager.kt）。いっぱいに返したリレーがなければ null
 */
function pageFloor(pages: RelayPages, limit: number): number | null {
  let floor = -Infinity;
  for (const p of pages.values()) if (p.n >= limit && Number.isFinite(p.oldest) && p.oldest > floor) floor = p.oldest;
  return Number.isFinite(floor) ? floor : null;
}

export type NoteFeed = ReturnType<typeof useNoteFeed>;

/**
 * 投稿の一覧（新しい順）。最初の 1 ページを購読し続けて新着を受け取り、
 * loadMore で古い投稿をさかのぼる。filter が null のあいだは何もしない。
 * key が変わったら購読し直す（filter の中身が大きいときに比較を軽くするため）。
 * revision は同じフィードのまま条件だけが変わったとき（フォローの追加・解除など）に変える。
 * 一覧と読んでいる位置はそのまま、外れた人の投稿を除いて、新しい条件で取り直す。
 *
 * 一覧を下まで読んでいるあいだ（setFrozen(true)）に届いた新着は、読んでいる位置がずれないよう
 * pending に溜めておき、先頭に戻ったときか showPending() でまとめて差し込む。
 */
export function useNoteFeed(
  filter: FeedFilter | null,
  key: string,
  relayUrls?: string[],
  /**
   * paged：時刻でさかのぼる一覧か（スレッドの返信・ブックマークのように、全部を一度に出すものは false）。limit：1 回に取る数。
   * revision：条件の中身の目印（変わったら一覧を残したまま取り直す）。
   * verifyOnShow：届いた投稿の署名を NDK に全部確かめさせず、画面に出すときに確かめる（verifyShown.ts）。
   * 使う側が、出すものを確かめる約束（NoteList は見えている行を確かめる。行を通らずに人の名前・アイコンと一緒に出すところは
   * useVerifiedOnly を通す）。届いた投稿は端末のキャッシュにも入れない（確かめたときに入れる）
   */
  {
    paged = true,
    limit: pageSize = PAGE,
    revision,
    verifyOnShow = false,
  }: { paged?: boolean; limit?: number; revision?: string; verifyOnShow?: boolean } = {},
) {
  const me = useAccount((s) => s.pubkey);
  const relaysKey = relayUrls?.join(" ") ?? "";
  const [stored, setState] = useState<FeedState>(() => initialFor(key, me, relaysKey, !!filter));
  // key が変わった直後は、前の一覧を見せない。前にこのフィードを見ていたら、そのとき持っていた投稿から描く（空から読み直さない）
  const state = stored.key === key ? stored : initialFor(key, me, relaysKey, !!filter);
  // 引っぱって更新：同じ key のまま購読し直す（取得済みの投稿は残す）
  const [nonce, setNonce] = useState(0);

  const mapRef = useRef(new Map<string, NDKEvent>());
  const mapKeyRef = useRef<string | null>(null);
  const revisionRef = useRef<string | undefined>(undefined);
  // リレーをつないでおく理由の名前（一覧ごとに別）
  const [instance] = useState(() => ++feedCount);
  const bufferRef = useRef(new Set<string>());
  /** いま一覧に出している配列（中身が変わらないときは同じものを渡す） */
  const shownRef = useRef<NDKEvent[]>([]);
  const frozenRef = useRef(false);
  /** 古い方を落とした回数（作り直しても減らさない。一覧の key に使う） */
  const stateTrimsRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filterRef = useRef(filter);
  const relaysRef = useRef(relayUrls);
  const meRef = useRef(me);
  const pagedRef = useRef(paged);
  const pageSizeRef = useRef(pageSize);
  const lazyRef = useRef(verifyOnShow);
  // loadMore・setFrozen から、いまの購読の関数を使うため
  const addRef = useRef<((e: NDKEvent, older?: boolean) => void) | null>(null);
  const updateRef = useRef<((patch: Partial<FeedState>) => void) | null>(null);
  const flushRef = useRef<(() => void) | null>(null);
  const relaySetRef = useRef<NDKRelaySet | undefined>(undefined);
  /**
   * 一覧に出す下限の時刻。リレーから続けて読めたのはここまでなので、端末のキャッシュにある
   * これより古い投稿は、さかのぼって読み込みがここを越えるまで出さない（途中が抜けた一覧にしないため）
   */
  const cursorRef = useRef<number | null>(null);
  const moreSubRef = useRef<NDKSubscription | null>(null);
  /** 一覧に出ている中で一番新しい時刻（null は数え直しが要る） */
  const newestShownRef = useRef<number | null>(null);
  /** いま一覧に出している、溜めた新着の配列（中身が変わらないときは同じものを渡す） */
  const pendingShownRef = useRef<NDKEvent[]>([]);
  /**
   * 反応の数を、見えている行だけで聞く一覧（NoteList）がつないでいるときの、いま見えている投稿の id を返す関数。
   * つないでいるあいだは、ここでは全部の投稿の数を聞かない（null のときは今までどおり全部）
   */
  const statsWindowRef = useRef<(() => string[]) | null>(null);
  /** 裏に回って止めるとき、いまの購読を止める関数 */
  const pauseRef = useRef<(() => void) | null>(null);
  const pausedRef = useRef(false);
  /** メモリが足りないとき：次に書くときに、先頭を見ていれば KEEP_EVENTS 件まで減らす */
  const squeezeRef = useRef(false);
  /** いまの一覧を読み始めたときのアカウント（写しは、同じアカウントのときだけ戻す） */
  const mapOwnerRef = useRef<string | null>(null);
  const exhaustedRef = useRef(false);
  useEffect(() => {
    exhaustedRef.current = stored.key === key && stored.exhausted;
  });
  useEffect(
    () =>
      onMemoryPressure((level) => {
        // 一覧を作り直すのは、メモリが本当に足りないときだけ（長く裏にいて戻っただけで作り直すと、
        // 見えている画像をディスクから読んで展開し直す）
        if (level !== "hard") return;
        squeezeRef.current = true;
        flushRef.current?.();
      }),
    [],
  );

  // 裏に回って 30 秒たったら新着の購読を止め、戻ったら購読し直す
  useEffect(() => {
    let hiddenAt = 0;
    let pauseTimer: ReturnType<typeof setTimeout> | null = null;
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        if (pauseTimer) clearTimeout(pauseTimer);
        pauseTimer = null;
        const paused = pausedRef.current;
        pausedRef.current = false;
        if ((paused || (hiddenAt && Date.now() - hiddenAt > RESUME_AFTER_MS)) && filterRef.current) setNonce((n) => n + 1);
        hiddenAt = 0;
      } else if (!hiddenAt) {
        hiddenAt = Date.now();
        pauseTimer = setTimeout(() => {
          pauseTimer = null;
          pauseRef.current?.();
        }, PAUSE_AFTER_MS);
      }
    });
    return () => {
      sub.remove();
      if (pauseTimer) clearTimeout(pauseTimer);
    };
  }, []);

  // 開いたままリレーの接続が切れて戻ったときも、購読を作り直して離れていた間の分を取る（NDK は REQ を送り直さない）
  useEffect(
    () =>
      onReconnect(() => {
        // 裏に回って止めているあいだは作り直さない（戻ったときに作り直す）
        if (filterRef.current && !pausedRef.current) setNonce((n) => n + 1);
      }),
    [],
  );

  useEffect(() => {
    filterRef.current = filter;
    relaysRef.current = relayUrls;
    meRef.current = me;
    pagedRef.current = paged;
    pageSizeRef.current = pageSize;
    lazyRef.current = verifyOnShow;
  });

  // アカウントを切り替えると反応の数は数え直しになるので、表示中の投稿の分を取り直す
  // （見えている行だけを聞く一覧は、一覧のほうが見えている分を聞き直す）
  useEffect(() => {
    if (!statsWindowRef.current) watchStats([...mapRef.current.values()], me);
  }, [me]);

  // 決まったリレーから読むフィードで、リレーが後からわかった（コミュニティの定義が届いた）・変わったときも取り直す
  const relaysKeyRef = useRef(relaysKey);
  /** いま持っている投稿を、key の写しとして覚える（別のフィードに切り替える・画面を閉じるとき） */
  const keepSnapshot = useCallback(() => {
    const k = mapKeyRef.current;
    if (k === null || mapRef.current.size === 0) return;
    saveSnapshot(k, {
      owner: mapOwnerRef.current,
      revision: revisionRef.current,
      relaysKey: relaysKeyRef.current,
      map: mapRef.current,
      events: shownRef.current,
      cursor: cursorRef.current,
      exhausted: exhaustedRef.current,
      at: Date.now(),
    });
  }, []);
  useEffect(() => () => keepSnapshot(), [keepSnapshot]);
  const reading = !!filter;

  // ふだんつないでいないリレーは、このフィードを見ている間つないでおく（一時的なリレーとして使うと NDK が 30 秒で切り、新着が止まる）。
  // ほかで使っているリレーはそのまま（relayUse が数えていて、ここで手放しても切れない）。
  // 購読の作り直し（引っぱって更新・裏から戻った・条件が変わった）では手放さない。前は作り直すたびに手放して切り、すぐつなぎ直していた
  useEffect(() => {
    if (!reading || !relaysKey) return;
    const urls = relaysKey.split(" ").map((u) => {
      try {
        return normalizeRelayUrl(u);
      } catch {
        return u;
      }
    });
    const reason = `feed:${instance}`;
    for (const url of urls) holdRelay(url, reason);
    return () => {
      for (const url of urls) releaseRelay(url, reason);
    };
  }, [reading, relaysKey, instance]);

  useEffect(() => {
    // 同じフィードのまま条件だけが変わった（フォローの追加・解除など）
    let refiltered = false;
    /** 写しから戻したフィード：はじめの一覧で、全部の投稿の反応の数を聞き直す（覚えていた数を忘れていることがある） */
    let restored = false;
    if (mapKeyRef.current !== key) {
      // 離れるフィードの投稿を覚えておく（戻ったときに、聞き直さずに描く）
      keepSnapshot();
      mapRef.current = new Map();
      shownRef.current = [];
      pendingShownRef.current = [];
      mapKeyRef.current = key;
      bufferRef.current = new Set();
      cursorRef.current = null;
      // 別のフィードに切り替えたら先頭から見せる（下まで読んでいた状態を持ち越さない）
      frozenRef.current = false;
      mapOwnerRef.current = meRef.current;
      const snap = filterRef.current ? peekSnapshot(key, meRef.current, relaysKey) : null;
      if (snap) {
        // 写しは消さない（このあと戻すまでのあいだに描いても、写しから描けるように。離れるときに新しい写しで置き換わる）
        // 写しの Map は使い回さない（同じ key の一覧がほかの画面にもあるとき、同じ Map を 2 つの購読で書き換えないように）
        mapRef.current = new Map(snap.map);
        shownRef.current = snap.events;
        cursorRef.current = snap.cursor;
        restored = true;
        // 条件だけが変わっていたら（フォローを足した・外した）、下で外れた人を除いて 1 ページ取り直す
        if (snap.revision !== revision) refiltered = true;
      }
    } else if (revisionRef.current !== revision || relaysKeyRef.current !== relaysKey) {
      refiltered = true;
    }
    revisionRef.current = revision;
    relaysKeyRef.current = relaysKey;
    pausedRef.current = false;
    let alive = true;
    const map = mapRef.current;
    const buffer = bufferRef.current;
    const f = filterRef.current;
    if (!f) return;
    // 条件から外れた人（フォローを外した人など）・外した投稿（ブックマーク）は一覧から除く
    if (refiltered && (f.authors || f.ids)) {
      const authors = f.authors ? new Set(f.authors) : null;
      const ids = f.ids ? new Set(f.ids) : null;
      for (const [id, e] of map) {
        if ((!authors || authors.has(e.pubkey)) && (!ids || ids.has(id))) continue;
        map.delete(id);
        buffer.delete(id);
      }
    }

    // 写しから戻したフィードは、読み終わった状態から始める（描いた一覧に、読み込み中の印を出し直さない）
    const base: FeedState = restored ? { ...initial(key), events: shownRef.current, eose: true } : initial(key);
    // 前のフィード・前の購読の遅れて届いた結果で、いまの一覧を書き換えない。
    // 何も変わらないときは前の状態のまま（新しい状態を渡すと、一覧の画面ごと描き直していた）
    const update = (patch: Partial<FeedState>) => {
      if (!alive) return;
      setState((s) => {
        if (s.key === key && (Object.keys(patch) as (keyof FeedState)[]).every((k) => Object.is(s[k], patch[k]))) return s;
        return { ...(s.key === key ? s : base), ...patch };
      });
    };
    /** 最初の EOSE が来たか（来るまでは、届いたものをすぐ一覧に出す） */
    let eosed = false;
    const flushDelay = () => (!eosed ? FIRST_FLUSH_MS : frozenRef.current ? FROZEN_FLUSH_MS : LIVE_FLUSH_MS);

    const flush = () => {
      if (!alive) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      const events: NDKEvent[] = [];
      let pending: NDKEvent[] = [];
      const cursor = cursorRef.current;
      for (const e of map.values()) {
        if (cursor !== null && (e.created_at ?? 0) < cursor) continue;
        (buffer.has(e.id) ? pending : events).push(e);
      }
      events.sort(newestFirst);
      pending.sort(newestFirst);
      // 溜めている新着が多すぎるときは、古い方を持たない（ほかの画面を長く開いていても、溜まり続けないように）
      if (pending.length > MAX_EVENTS)
        for (const e of pending.splice(MAX_EVENTS)) {
          map.delete(e.id);
          buffer.delete(e.id);
        }
      // 一覧に出ているものが変わらない（新着を溜めただけ）なら、前の配列をそのまま使う。
      // 新しい配列を渡すと、見えている行を全部描き直していた（隠れているホームでも）
      const prev = shownRef.current;
      const same = prev.length === events.length && prev.every((e, i) => e === events[i]);
      const shown = same ? prev : events;
      shownRef.current = shown;
      // 溜めた新着も、変わらなければ前の配列のまま（「新しいのろし N 件」の数え直しをしない）
      const prevPending = pendingShownRef.current;
      if (prevPending.length === pending.length && prevPending.every((e, i) => e === pending[i])) pending = prevPending;
      pendingShownRef.current = pending;
      // 先頭を見ているあいだは、古い方を落として上限を超えないようにする（メモリが足りないときは、すぐ KEEP_EVENTS 件まで）
      const squeeze = squeezeRef.current && !frozenRef.current;
      if (squeeze) squeezeRef.current = false;
      if (!frozenRef.current && pagedRef.current && events.length > (squeeze ? KEEP_EVENTS : MAX_EVENTS)) {
        for (const e of events.splice(KEEP_EVENTS)) map.delete(e.id);
        const floor = events[events.length - 1]?.created_at;
        if (floor !== undefined) cursorRef.current = Math.max(cursorRef.current ?? 0, floor);
        newestShownRef.current = null;
        stateTrimsRef.current += 1;
        shownRef.current = events;
        update({ events, pending, exhausted: false, trims: stateTrimsRef.current });
      } else {
        update({ events: shown, pending });
      }
      // 見えている行だけを聞く一覧（NoteList）がつないでいるときは、そちらが聞く
      if ((!same || restored) && !statsWindowRef.current) watchStats(events, meRef.current);
      restored = false;
    };
    // いま一覧に出ている中で一番新しい時刻（これより新しいものだけを「新着」として溜める）。
    // 届くたびに全部を見直さないよう、覚えておいて、溜めた新着を出したときだけ数え直す
    newestShownRef.current = null;
    const newestShown = () => {
      if (newestShownRef.current === null) {
        let t = 0;
        for (const e of map.values()) if (!buffer.has(e.id)) t = Math.max(t, e.created_at ?? 0);
        newestShownRef.current = t;
      }
      return newestShownRef.current;
    };
    /**
     * 同じ id の、署名の違う写し：先に入れた写しがまだ本物とわかっていなければ確かめ、本物なら差し替える。
     * NDK は購読ごとに id で重なりを除くので、署名だけ壊した写しが先に届くと、本物の写しは onEventDup にしか来ず、
     * 一覧は偽の写しを持ったまま（確かめたあとは隠したまま）だった
     */
    const replaceCopy = (raw: NDKEvent | NostrEvent, relay?: NDKRelay) => {
      const held = raw.id ? map.get(raw.id) : undefined;
      void checkOtherCopy(raw, held, relay)?.then((copy) => {
        if (!copy || !alive || map.get(copy.id) !== held || held?.signatureVerified === true) return;
        map.set(copy.id, copy);
        if (!timerRef.current) timerRef.current = setTimeout(flush, flushDelay());
      });
    };
    const add = (event: NDKEvent, older = false) => {
      if (!alive) return;
      // ほかの購読（さかのぼる読み込み・作り直し）が先に届けた写しと、署名が違うとき
      if (map.has(event.id)) return replaceCopy(event, event.relay);
      // 読んでいるあいだに届いた本当の新着だけを溜める。遅れてつながったリレーから届いた古い投稿は、そのまま差し込む
      const at = event.created_at ?? 0;
      // 一覧に出す下限より古いもの（遅れて届いた古い投稿）は持たない。出さないのに、溜まっていく一方になる
      if (!older && cursorRef.current !== null && at < cursorRef.current) return;
      if (frozenRef.current && !older && at > newestShown()) buffer.add(event.id);
      else if (newestShownRef.current !== null && at > newestShownRef.current) newestShownRef.current = at;
      map.set(event.id, event);
      if (!timerRef.current) timerRef.current = setTimeout(flush, flushDelay());
    };

    // 決まったリレーだけから読むフィード（日本語など）
    const urls = relaysRef.current?.map((u) => {
      try {
        return normalizeRelayUrl(u);
      } catch {
        return u;
      }
    });
    // リレーは上の effect がつないでおく（作り直しのたびに手放さない）
    const chosen = urls && urls.length > 0 ? NDKRelaySet.fromRelayUrls(urls, ndk) : undefined;
    // 書き手を決めない読み（スレッドの返信・タグ・ids など）は、ふだん読むリレーにだけ聞く（10-75 章の決まり）。
    // relaySet を渡さないと、NDK は「使うと決めたリレー」全部（DM 用リレー・NIP-29・検索リレーなど）に送り、
    // 読むのに認証が要る DM 用リレーには、投稿を開くたびに断られて送り直していた（2026-11-03）
    const relaySet = chosen ?? (!f.authors && !f.search ? readRelaySet("general") : undefined);
    const fromChosenRelay = (relay?: NDKRelay) => !relay || !urls || urls.length === 0 || urls.includes(relay.url);
    relaySetRef.current = relaySet;

    // 全文検索（NIP-50）は端末のキャッシュでは絞り込めない（search を無視して全部返す）ので、リレーだけに聞く。
    // リレーを決めて読む全体のフィードも、端末のキャッシュ（ほかのリレーで見た投稿）を混ぜない
    const relayScoped = chosen && !f.authors && !f.ids;
    const cacheUsage =
      f.search || relayScoped ? NDKSubscriptionCacheUsage.ONLY_RELAY : NDKSubscriptionCacheUsage.PARALLEL;
    // つながらないリレー・断られたリレーがあると EOSE が来ないので、時間が来たら読み込み中の表示をやめる
    // EOSE の来ないリレーがあるあいだも、届いたものを 0.08 秒ごとに描き直し続けない（ふだんの間にする）
    const refreshTimer = setTimeout(() => {
      eosed = true;
      update({ eose: true, refreshing: false });
    }, REFRESH_TIMEOUT_MS);
    // リレーから届いた投稿のうち一番古い時刻。ここから下はリレーから続けて読めている
    let relayOldest = Infinity;
    // リレーごとに返ってきた数と古さ（いっぱいに返したリレーより前は、まだ読めていない）
    const relayPages: RelayPages = new Map();
    // 引っぱって更新・裏から戻ったとき：前に見た一番新しい投稿から後を、まとめて取る
    // （新しい 1 ページだけを取ると、離れていた間の投稿が途中で抜ける）
    let newestSeen = 0;
    for (const e of map.values()) newestSeen = Math.max(newestSeen, e.created_at ?? 0);
    // 先の時刻の投稿（15 分先までは受け取る）があっても、「いま」より先からは聞かない。先の時刻から聞くと、
    // 離れていたあいだの投稿がまるごと抜け、下へ読んでも埋まらなかった
    newestSeen = Math.min(newestSeen, Math.floor(Date.now() / 1000));
    // 条件が変わったときは、新しく加わった人の投稿も出るよう 1 ページ取り直す（取得済みの投稿は残る）
    const resuming = newestSeen > 0 && !refiltered;
    const limit = resuming ? Math.max(CATCH_UP, pageSizeRef.current) : pageSizeRef.current;
    const paged = pagedRef.current;
    const sub = ndk.subscribe(
      resuming ? { ...f, since: newestSeen - 60, limit } : { ...f, limit },
      {
        relaySet,
        closeOnEose: false,
        // 画面に出すときに確かめる一覧（verifyShown.ts）。確かめていないものは端末のキャッシュに入れない
        ...lazyOpts(lazyRef.current),
        // 作り直し（引っぱって更新・つなぎ直し）では、もう出ているので端末のキャッシュを読み直さない
        // （iPhone 版のキャッシュは件数の上限なしに全部を読むので、作り直すたびに重い）
        cacheUsage: resuming ? NDKSubscriptionCacheUsage.ONLY_RELAY : cacheUsage,
        // 端末のキャッシュからも 1 ページ分だけ出す（全部出すと、遅くなるうえに途中の抜けた一覧になる）
        cacheUnconstrainFilter: [],
        onEvent: (e: NDKEvent, relay?: NDKRelay) => {
          // リレーを決めて読むフィードに、あとからつながったほかのリレーの投稿を混ぜない
          if (!fromChosenRelay(relay)) return;
          if (relay) relayOldest = Math.min(relayOldest, e.created_at ?? Infinity);
          countPage(relayPages, relay, e.created_at);
          add(e);
        },
        // ほかのリレーが先に届けた投稿も、そのリレーが返した数に数える（いっぱいに返したかを見るため）。
        // 署名の違う写しは、確かめて本物なら差し替える（偽の写しが先に届いても、本物を出す）
        onEventDup: (e: NDKEvent | NostrEvent, relay: NDKRelay | undefined, _t: number, _s: NDKSubscription, fromCache: boolean) => {
          if (!fromCache && relay && fromChosenRelay(relay)) countPage(relayPages, relay, e.created_at);
          if (fromChosenRelay(relay)) replaceCopy(e, relay);
        },
        onEose: () => {
          clearTimeout(refreshTimer);
          eosed = true;
          // 下限を決める：いっぱいに返したリレーがあれば、そのうちいちばん新しい下限（そこより前は、まだそのリレーから読めていない）。
          // なければ、届いたものの中でいちばん古いもの
          const floor = pageFloor(relayPages, limit);
          if (paged && cursorRef.current === null) {
            if (floor !== null) cursorRef.current = floor;
            else if (Number.isFinite(relayOldest)) cursorRef.current = relayOldest;
          }
          // 離れていた間の投稿が多すぎて取りきれなかったリレーがあれば、つながっていない古い分は隠す（途中が抜けないように）
          if (paged && resuming && floor !== null) cursorRef.current = floor;
          update({ eose: true, refreshing: false, exhausted: false });
          if (!timerRef.current) timerRef.current = setTimeout(flush, FIRST_FLUSH_MS);
        },
      },
    );
    addRef.current = add;
    updateRef.current = update;
    flushRef.current = flush;
    // 裏に回って 30 秒たったら、新着の購読だけを止める（さかのぼる読み込みは 10 秒で自分で終わる）。戻ったら作り直す
    pauseRef.current = () => {
      if (!alive || pausedRef.current) return;
      pausedRef.current = true;
      sub.stop();
    };
    // 引っぱって更新で購読し直したとき、直前に届いてまだ出していない投稿も出す
    if (map.size > 0 && !timerRef.current) timerRef.current = setTimeout(flush, FIRST_FLUSH_MS);

    return () => {
      alive = false;
      sub.stop();
      moreSubRef.current?.stop();
      moreSubRef.current = null;
      clearTimeout(refreshTimer);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      addRef.current = null;
      updateRef.current = null;
      flushRef.current = null;
      pauseRef.current = null;
    };
  }, [key, nonce, revision, relaysKey, instance, keepSnapshot]);

  const { loadingMore, exhausted } = state;
  const stateRef = useRef<NDKEvent[]>(state.events);
  useEffect(() => {
    stateRef.current = state.events;
  }, [state.events]);
  const loadMore = useCallback(() => {
    const f = filterRef.current;
    const add = addRef.current;
    const update = updateRef.current;
    const flush = flushRef.current;
    if (!f || !add || !update || !flush || loadingMore || exhausted || mapRef.current.size === 0) return;
    // 一覧に出ている一番下（＝リレーから続けて読めているところ）からさかのぼる
    let oldest = cursorRef.current ?? Infinity;
    if (cursorRef.current === null)
      for (const e of mapRef.current.values()) oldest = Math.min(oldest, e.created_at ?? Infinity);
    if (!Number.isFinite(oldest)) return;

    update({ loadingMore: true });
    let received = 0;
    let pageOldest = Infinity;
    const pages: RelayPages = new Map();
    const pageSize = pageSizeRef.current;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub.stop();
      if (moreSubRef.current === sub) moreSubRef.current = null;
      if (received > 0) {
        // 下限を、今回読めたところまで下げる（キャッシュにあった古い投稿もそこまでは出す）。
        // いっぱいに返したリレーがあれば、そのリレーが返したところまで（その先は、次にさかのぼるときに取る）
        const floor = pageFloor(pages, pageSize);
        cursorRef.current = Math.min(cursorRef.current ?? Infinity, floor ?? pageOldest);
        flush();
      }
      update(received === 0 ? { loadingMore: false, exhausted: true } : { loadingMore: false });
    };
    const sub = ndk.subscribe(
      { ...f, until: oldest - 1, limit: pageSize },
      {
        relaySet: relaySetRef.current,
        closeOnEose: true,
        ...lazyOpts(lazyRef.current),
        // さかのぼるときは端末のキャッシュを読まない。iPhone 版のキャッシュは until を使わずに全部を読んでから
        // 捨てるので、下へ読むほど 1 ページが重くなっていた
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        onEvent: (e: NDKEvent, relay?: NDKRelay) => {
          if (done) return;
          // 端末のキャッシュから先に入っていた（まだ出していない）投稿も、ここまで読めた印として数える
          received += 1;
          pageOldest = Math.min(pageOldest, e.created_at ?? Infinity);
          countPage(pages, relay, e.created_at);
          add(e, true);
        },
        onEventDup: (e: NDKEvent | NostrEvent, relay: NDKRelay | undefined) => {
          if (!done) countPage(pages, relay, e.created_at);
        },
        onEose: finish,
      },
    );
    moreSubRef.current = sub;
    const timer = setTimeout(finish, LOAD_MORE_TIMEOUT_MS);
  }, [loadingMore, exhausted]);

  /** 溜めていた新着を一覧に差し込む */
  const showPending = useCallback(() => {
    if (bufferRef.current.size === 0) return;
    bufferRef.current.clear();
    newestShownRef.current = null;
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
    // 反応の数も取り直す（上のほうだけ・見えている行だけ。全部を一度に取り直すと、リレーに何百もの問い合わせが一度に行く）。
    // 前は忘れるだけで、次に新着が届くまで聞き直していなかった
    const top = statsWindowRef.current ? null : stateRef.current.slice(0, REFRESH_STATS);
    const ids = top ? top.map((e) => e.id) : statsWindowRef.current!();
    forgetWatched(ids);
    watchStats(top ?? ids, meRef.current);
    updateRef.current?.({ refreshing: true });
    setNonce((n) => n + 1);
  }, [showPending]);

  /**
   * 反応の数を、見えている行だけで聞く一覧（NoteList）が、いま見えている投稿の id を返す関数を渡す。
   * 渡しているあいだ、この一覧は全部の投稿の数を聞かない。返すのは外すための関数
   */
  const statsByView = useCallback((getWindow: () => string[]) => {
    statsWindowRef.current = getWindow;
    return () => {
      if (statsWindowRef.current === getWindow) statsWindowRef.current = null;
    };
  }, []);

  // 中身が変わらないときは同じものを返す（#111）。ホームは、ほかのフィード（おすすめの元の 2 本など）に届くたびに描き直されるので、
  // 新しいものを渡すと、見ている一覧（NoteList は memo）まで描き直し、そのたびに FlashList が全部の行の大きさを測り直していた
  const { events, pending, eose, refreshing, trims } = state;
  return useMemo(
    () => ({ key, events, pending, eose, loadMore, loadingMore, exhausted, refreshing, trims, refresh, showPending, setFrozen, statsByView }),
    [key, events, pending, eose, loadMore, loadingMore, exhausted, refreshing, trims, refresh, showPending, setFrozen, statsByView],
  );
}
