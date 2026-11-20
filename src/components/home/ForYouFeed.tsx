// ホームの「おすすめ」（あなたへのおすすめ）：フォローのフォローの人の最近の投稿と、世界・日本語のリレーの最近の投稿を集め、
// 端末の中だけで点数を付けて並べる（lib/forYouMath.ts。何もどこにも送らない）。
//
// 読み込み（2 本だけ。行ごとに購読しない）：
// - フォローのフォロー：数の多い FOF_AUTHORS 人の投稿（kind 1）を、ふだん読むリレー（general）から。フォローの人の書き込みリレーへは広げない
// - 世界：日本語のリレーと世界の大きなリレー（GLOBAL_RELAYS。英語の画面では世界のリレーだけ）の新しい投稿を WORLD_LIMIT 件ずつ
// どちらも useNoteFeed の verifyOnShow（届いたものを全部は確かめず、NoteList が見えている行を確かめる。10-77 章）。
//
// 並びは、読み始めたら勝手に入れ替えない。開いた直後（読み込み中）だけ並べ直し、そのあとに見つけたもののうち点数の高いものは
// 「新しいのろし」の札（pending）で知らせ、押したら上に足す。さかのぼって読んだ分は下に足す。引っぱって更新で並べ直す。
// 反応の数は、NoteList が見えている行の分だけ聞く（statsByView）。並べるときに分かっている数だけを使う
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { getReplyTag, NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { create } from "zustand";

import { Icon, type IconName } from "@/components/icons/Icon";
import { NoteList } from "@/components/NoteList";
import { Txt } from "@/components/Txt";
import { DEV_RELAY_URL, GLOBAL_RELAYS, JAPANESE_RELAYS } from "@/config/relays";
import { t, useLang } from "@/i18n";
import { hashList } from "@/lib/format";
import {
  diversify,
  myTagWeights,
  qualifyScore,
  rankForYou,
  scoreCandidate,
  splitArrivals,
  topFof,
  hashtagsOf,
  wordsOf,
  type ForYouCandidate,
  type ForYouReason,
  type ForYouSignals,
  type ScoredItem,
} from "@/lib/forYouMath";
import { useUsedHashtags } from "@/lib/hashtagHistory";
import { detectLang } from "@/lib/langDetect";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { useActivity, useFof } from "@/nostr/forYouSignals";
import { useFollowedTags } from "@/nostr/lists";
import { useMuteFilter } from "@/nostr/mute";
import { relaysFor } from "@/nostr/relayUse";
import { useStatsStore } from "@/nostr/stats";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";

/** 投稿を読むフォローのフォローの人数 */
const FOF_AUTHORS = 150;
/** フォローのフォローの投稿を 1 つのリレーから読む数 */
const FOF_LIMIT = 100;
/** 世界のリレーから 1 つのリレーにつき読む数 */
const WORLD_LIMIT = 40;
/** 1 回に並べる数 */
const RANK_LIMIT = 200;
/** 「新しいのろし」に溜める数 */
const MAX_PENDING = 60;
/** 覚えておく候補の数（超えたら、並べていない古いものから忘れる） */
const MAX_KNOWN = 1000;
/** 開いてから、読み込みが終わっていなくても並びを決めるまで */
const SETTLE_MS = 7000;
/** 手がかりがそろわなくても、並びを決めるまで */
const SETTLE_MAX_MS = 15_000;
/** 読み込み中に並べ直す間（届くたびに並べ直さない） */
const RERANK_MS = 500;
/** これより長くほかのタブにいたら、戻ったときに並べ直す */
const STALE_MS = 10 * 60_000;
/** 先の時刻の投稿として受け取る幅 */
const FUTURE_SEC = 15 * 60;
/** 同じ人の数を数える、上・下の並びの数 */
const NEIGHBORS = 20;

// ─── なぜ出たか（行の上の小さな札。NoteList の aboveRow） ─────────────

/** 投稿の id → なぜ出たか。おすすめの一覧に並べたものだけ */
export const useForYouReasons = create<{ byId: Record<string, ForYouReason> }>()(() => ({ byId: {} }));

function reasonText(r: ForYouReason): { icon: IconName; text: string } {
  switch (r.code) {
    case "liked":
      return { icon: "heart", text: t("よくいいねする人") };
    case "talked":
      return { icon: "reply", text: t("よくやりとりする人") };
    case "tag":
      return { icon: "pin", text: `#${r.tag}` };
    case "fof":
      return { icon: "users", text: t("フォローの {n} 人がフォロー", { n: r.n }) };
    case "popular":
      return { icon: "flame", text: t("よく反応されています") };
    case "word":
      return { icon: "search", text: t("「{word}」の話題", { word: r.word }) };
  }
}

/** 行の上に出す、なぜ出たかの札（控えめに、1 行だけ） */
export const ForYouReasonAbove = memo(function ForYouReasonAbove({ id }: { id: string }) {
  const reason = useForYouReasons((s) => (Object.hasOwn(s.byId, id) ? s.byId[id] : undefined));
  if (!reason) return null;
  const { icon, text } = reasonText(reason);
  return (
    <View testID="foryou-reason" className="flex-row items-center gap-[5px] px-[16px] pt-[8px]" accessibilityLabel={t("おすすめの理由：{text}", { text })}>
      <Icon name={icon} size={12} tone="sub" weight={2.2} />
      <Txt tone="sub" className="flex-1 text-[11.5px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {text}
      </Txt>
    </View>
  );
});

// ─── 候補 ─────────────

/** 投稿ごとの、点数に使う形（本文の言葉の取り出しは 1 回だけ） */
type Features = { tags: string[]; words: string[]; lang: string | null; isReply: boolean };
const featureMemo = new WeakMap<NDKEvent, Features>();
function featuresOf(e: NDKEvent): Features {
  let f = featureMemo.get(e);
  if (!f) {
    // ほかの人への返信か（自分への返信＝連投は返信として扱わない）
    const reply = !!getReplyTag(e) && e.tags.some((t) => t[0] === "p" && t[1] && t[1] !== e.pubkey);
    f = { tags: hashtagsOf(e.tags), words: wordsOf(e.content), lang: detectLang(e.content, e.tags), isReply: reply };
    featureMemo.set(e, f);
  }
  return f;
}

type Ctx = {
  me: string | null;
  follows: ReadonlySet<string>;
  signals: ForYouSignals;
  visible: (e: NDKEvent) => boolean;
};

/** 候補にするか、点数の形にする（自分の投稿・ミュート・空の本文・遠い先の時刻・知らない人のほかの人への返信は除く） */
function candidateOf(e: NDKEvent, ctx: Ctx, nowSec: number): ForYouCandidate | null {
  if (e.kind !== NDKKind.Text || e.pubkey === ctx.me || !e.content.trim()) return null;
  const at = e.created_at ?? 0;
  if (at > nowSec + FUTURE_SEC || !ctx.visible(e)) return null;
  const f = featuresOf(e);
  // 知らない人の、ほかの人への返信は前後がわからないので出さない（やりとりのある人・フォローのフォローの返信は弱めて出す）
  if (f.isReply && !ctx.signals.authors.has(e.pubkey) && !ctx.signals.fof.has(e.pubkey) && !ctx.follows.has(e.pubkey)) return null;
  const s = Object.hasOwn(useStatsStore.getState().byId, e.id) ? useStatsStore.getState().byId[e.id] : undefined;
  return {
    id: e.id,
    pubkey: e.pubkey,
    createdAt: at,
    tags: f.tags,
    words: f.words,
    lang: f.lang,
    isReply: f.isReply,
    followed: ctx.follows.has(e.pubkey),
    engagement: s ? { likes: s.likes, reposts: s.reposts, replies: s.replies, zapSats: s.zapSats } : undefined,
  };
}

// ─── 並べる ─────────────

type Engine = {
  owner: string | null;
  byId: Map<string, NDKEvent>;
  shown: NDKEvent[];
  shownIds: Set<string>;
  pending: Map<string, ScoredItem>;
  /** 並べた・溜めた・出さないと決めたもの（同じものを何度も点数にしない） */
  decided: Set<string>;
  reasons: Map<string, ForYouReason>;
  threshold: number;
  settled: boolean;
  rankedAt: number;
};

const newEngine = (owner: string | null): Engine => ({
  owner,
  byId: new Map(),
  shown: [],
  shownIds: new Set(),
  pending: new Map(),
  decided: new Set(),
  reasons: new Map(),
  threshold: -Infinity,
  settled: false,
  rankedAt: 0,
});

const authorCounts = (events: readonly NDKEvent[]) => {
  const m = new Map<string, number>();
  for (const e of events) m.set(e.pubkey, (m.get(e.pubkey) ?? 0) + 1);
  return m;
};

/** 全部を並べ直す（開いた直後・引っぱって更新） */
function fullRank(en: Engine, ctx: Ctx) {
  const now = Math.floor(Date.now() / 1000);
  const cands: ForYouCandidate[] = [];
  for (const e of en.byId.values()) {
    const c = candidateOf(e, ctx, now);
    if (c) cands.push(c);
  }
  const ranked = rankForYou(cands, ctx.signals, now, { limit: RANK_LIMIT });
  en.shown = ranked.map((r) => en.byId.get(r.id)!).filter(Boolean);
  en.shownIds = new Set(en.shown.map((e) => e.id));
  en.pending.clear();
  en.decided = new Set(en.byId.keys());
  en.reasons.clear();
  for (const r of ranked) if (r.reason) en.reasons.set(r.id, r.reason);
  en.threshold = qualifyScore(ranked.map((r) => r.score));
  en.rankedAt = Date.now();
}

/** 並びを決めたあとに届いたものを分ける（古いものは下へ、点数の高い新しいものは「新しいのろし」へ） */
function placeArrivals(en: Engine, ctx: Ctx, fresh: NDKEvent[]) {
  const now = Math.floor(Date.now() / 1000);
  const items: ScoredItem[] = [];
  for (const e of fresh) {
    en.decided.add(e.id);
    const c = candidateOf(e, ctx, now);
    if (!c) continue;
    const { score, reason } = scoreCandidate(c, ctx.signals, now);
    items.push({ id: c.id, pubkey: c.pubkey, createdAt: c.createdAt, score, reason });
  }
  if (items.length === 0) return false;
  const oldest = en.shown.length > 0 ? Math.min(...en.shown.slice(-NEIGHBORS).map((e) => e.created_at ?? 0)) : 0;
  const { older, newer } = splitArrivals(items, oldest, en.threshold);
  let changed = false;
  if (older.length > 0) {
    const add = diversify(older, authorCounts(en.shown.slice(-NEIGHBORS)));
    for (const it of add) {
      const e = en.byId.get(it.id);
      if (!e || en.shownIds.has(it.id)) continue;
      en.shown = [...en.shown, e];
      en.shownIds.add(it.id);
      if (it.reason) en.reasons.set(it.id, it.reason);
      changed = true;
    }
  }
  for (const it of newer) {
    if (en.shownIds.has(it.id)) continue;
    en.pending.set(it.id, it);
    changed = true;
  }
  // 溜めすぎない（点数の低いものから捨てる）
  if (en.pending.size > MAX_PENDING) {
    const keep = [...en.pending.values()].sort((a, b) => b.score - a.score).slice(0, MAX_PENDING);
    en.pending = new Map(keep.map((it) => [it.id, it]));
  }
  return changed;
}

/** 並びはそのまま、なぜ出たかの札だけを付け直す（手がかりがあとから届いたとき）。変わったら true */
function refreshReasons(en: Engine, ctx: Ctx): boolean {
  const now = Math.floor(Date.now() / 1000);
  let changed = false;
  for (const e of en.shown) {
    const c = candidateOf(e, ctx, now);
    const r = c ? scoreCandidate(c, ctx.signals, now).reason : null;
    const prev = en.reasons.get(e.id);
    if (JSON.stringify(prev ?? null) === JSON.stringify(r)) continue;
    if (r) en.reasons.set(e.id, r);
    else en.reasons.delete(e.id);
    changed = true;
  }
  return changed;
}

/** 溜めた「新しいのろし」を上に足す */
function releasePending(en: Engine) {
  if (en.pending.size === 0) return false;
  const add = diversify([...en.pending.values()], authorCounts(en.shown.slice(0, NEIGHBORS)));
  const top: NDKEvent[] = [];
  for (const it of add) {
    const e = en.byId.get(it.id);
    if (!e || en.shownIds.has(it.id)) continue;
    top.push(e);
    en.shownIds.add(it.id);
    if (it.reason) en.reasons.set(it.id, it.reason);
  }
  en.pending.clear();
  if (top.length === 0) return false;
  en.shown = [...top, ...en.shown];
  return true;
}

/** 覚えすぎない：並べていない・溜めていない古いものから忘れる */
function trimKnown(en: Engine) {
  if (en.byId.size <= MAX_KNOWN) return;
  const drop = [...en.byId.values()]
    .filter((e) => !en.shownIds.has(e.id) && !en.pending.has(e.id))
    .sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0))
    .slice(0, en.byId.size - MAX_KNOWN);
  for (const e of drop) en.byId.delete(e.id);
}

type ViewState = { events: NDKEvent[]; pending: NDKEvent[]; settled: boolean };
const EMPTY_VIEW: ViewState = { events: [], pending: [], settled: false };

const sameList = (a: readonly NDKEvent[], b: readonly NDKEvent[]) => a.length === b.length && a.every((e, i) => e === b[i]);

/** なぜ出たかの置き場を、並べたもの・溜めたものの分だけにする（変わらなければ書かない） */
function publishReasons(en: Engine) {
  const next: Record<string, ForYouReason> = {};
  for (const e of en.shown) {
    const r = en.reasons.get(e.id);
    if (r) next[e.id] = r;
  }
  for (const it of en.pending.values()) if (it.reason) next[it.id] = it.reason;
  const prev = useForYouReasons.getState().byId;
  const keys = Object.keys(next);
  if (keys.length === Object.keys(prev).length && keys.every((k) => Object.hasOwn(prev, k) && prev[k] === next[k])) return;
  useForYouReasons.setState({ byId: next });
}

const NOOP_UNSUB = () => {};

/**
 * おすすめの一覧（NoteFeed の形。NoteList にそのまま渡せる）。enabled のあいだだけ読む。
 * 並びはほかのタブに移っても覚えておき、STALE_MS より長く離れていたら、戻ったときに並べ直す
 */
export function useForYouFeed(enabled: boolean): NoteFeed {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const lang = useLang();
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const followedTags = useFollowedTags();
  const usedTags = useUsedHashtags((s) => s.tags);
  const visible = useMuteFilter();

  const { activity, ready: activityReady } = useActivity(me, enabled);
  const fof = useFof(me, follows, activity.authors, enabled);
  const fofAuthors = useMemo(() => topFof(fof.counts, FOF_AUTHORS), [fof.counts]);

  // フォローのフォローの投稿：ふだん読むリレーから（その人たちの書き込みリレーへ広げない＝つなぐリレーを増やさない）
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 読むリレーは、開いたとき・開発リレーを切り替えたときに決める
  const generalRelays = useMemo(() => (enabled ? relaysFor("general") : []), [enabled, devMode]);
  const fofOn = enabled && fofAuthors.length > 0;
  const fofSource = useNoteFeed(fofOn ? { kinds: [NDKKind.Text], authors: fofAuthors } : null, fofOn ? "foryou:fof" : "foryou:fof:off", fofOn ? generalRelays : undefined, {
    revision: hashList(fofAuthors),
    limit: FOF_LIMIT,
    verifyOnShow: true,
  });
  // 世界：日本語のリレーと世界の大きなリレー（英語の画面では世界のリレーだけ）
  const worldRelays = useMemo(() => (devMode ? [DEV_RELAY_URL] : lang === "en" ? GLOBAL_RELAYS : [...JAPANESE_RELAYS, ...GLOBAL_RELAYS]), [devMode, lang]);
  const worldSource = useNoteFeed(enabled ? { kinds: [NDKKind.Text] } : null, enabled ? `foryou:world:${lang}` : "foryou:world:off", worldRelays, {
    limit: WORLD_LIMIT,
    verifyOnShow: true,
  });

  const signals = useMemo<ForYouSignals>(
    () => ({
      authors: activity.authors,
      myTags: myTagWeights(usedTags),
      followedTags: new Set(followedTags),
      likedTags: activity.likedTags,
      likedWords: activity.likedWords,
      uiLang: lang,
      fof: fof.counts,
    }),
    [activity, usedTags, followedTags, lang, fof.counts],
  );

  // 並べるしくみ（描くときには読まない。効果・操作の中だけで使う）
  const engine = useRef<Engine>(newEngine(null));
  const [view, setView] = useState<ViewState>(EMPTY_VIEW);
  const ctxRef = useRef<Ctx>({ me: null, follows: new Set(), signals, visible });
  useEffect(() => {
    ctxRef.current = { me, follows, signals, visible };
  });

  const emit = useCallback(() => {
    const en = engine.current;
    publishReasons(en);
    const pending = [...en.pending.keys()].map((id) => en.byId.get(id)).filter((e): e is NDKEvent => !!e);
    setView((v) => {
      const events = sameList(v.events, en.shown) ? v.events : en.shown;
      const p = sameList(v.pending, pending) ? v.pending : pending;
      return events === v.events && p === v.pending && v.settled === en.settled ? v : { events, pending: p, settled: en.settled };
    });
  }, []);

  // アカウントが替わった・長く離れていたら、並べ直す
  useEffect(() => {
    if (!enabled) return;
    const en = engine.current;
    if (en.owner !== me || (en.rankedAt > 0 && Date.now() - en.rankedAt > STALE_MS)) {
      engine.current = newEngine(me);
      emit();
    }
  }, [enabled, me, emit]);

  // 届いたものを取り込む（読み込み中は RERANK_MS ごとに全部を並べ直し、並びを決めたあとは新しいものだけを分ける）
  const dirty = useRef(false);
  const lastRun = useRef(0);
  const process = useCallback(
    (lists: readonly (readonly NDKEvent[])[]) => {
      lastRun.current = Date.now();
      const en = engine.current;
      const ctx = ctxRef.current;
      const fresh: NDKEvent[] = [];
      for (const list of lists)
        for (const e of list)
          if (!en.byId.has(e.id)) {
            en.byId.set(e.id, e);
            fresh.push(e);
          }
      if (!en.settled) {
        if (fresh.length === 0 && !dirty.current) return;
        dirty.current = false;
        fullRank(en, ctx);
      } else {
        const undecided = fresh.filter((e) => !en.decided.has(e.id));
        if (undecided.length === 0) return;
        placeArrivals(en, ctx, undecided);
      }
      trimKnown(en);
      emit();
    },
    [emit],
  );
  const { events: fofEvents, pending: fofPending } = fofSource;
  const { events: worldEvents, pending: worldPending } = worldSource;
  useEffect(() => {
    if (!enabled) return;
    // 読み込み中は RERANK_MS に 1 回まで（届くたびに待ち直すと、新着が流れ続けるあいだ一度も並べられない）
    const wait = engine.current.settled ? 0 : Math.max(0, RERANK_MS - (Date.now() - lastRun.current));
    const id = setTimeout(() => process([fofEvents, fofPending, worldEvents, worldPending]), wait);
    return () => clearTimeout(id);
  }, [enabled, process, fofEvents, fofPending, worldEvents, worldPending]);
  // 手がかりが届いたら：読み込み中なら並べ直す。並びを決めたあとなら、並びは変えずに「なぜ出たか」の札だけ付け直す
  useEffect(() => {
    if (!enabled) return;
    const id = setTimeout(() => {
      const en = engine.current;
      if (!en.settled) {
        dirty.current = true;
        process([]);
      } else if (refreshReasons(en, ctxRef.current)) emit();
    }, RERANK_MS);
    return () => clearTimeout(id);
  }, [enabled, signals, process, emit]);

  // 並びを決める：読み込みが終わったら（手がかりも）。終わらなくても SETTLE_MS で
  const settle = useCallback(() => {
    const en = engine.current;
    if (en.settled || en.shown.length === 0) return;
    en.settled = true;
    emit();
  }, [emit]);
  const refreshing = fofSource.refreshing || worldSource.refreshing;
  const loaded = activityReady && fof.ready && (!fofOn || fofSource.eose) && worldSource.eose && !refreshing;
  // 開いた・引っぱって更新した回（決めるまでの時間を数え直す）
  const [round, setRound] = useState(0);
  const [timedOut, setTimedOut] = useState({ round: -1 });
  useEffect(() => {
    if (!enabled || !loaded) return;
    // 最後に届いた分を並べ終えてから決める
    const id = setTimeout(settle, RERANK_MS + 100);
    return () => clearTimeout(id);
  }, [enabled, loaded, settle, view.events]);
  // 読み込みが終わらなくても、手がかり（自分のやりとり・フォローのフォロー）がそろっていれば SETTLE_MS で、そろわなくても SETTLE_MAX_MS で決める
  const hinted = activityReady && fof.ready;
  useEffect(() => {
    if (!enabled) return;
    const id = setTimeout(() => {
      if (hinted) settle();
      setTimedOut({ round });
    }, SETTLE_MS);
    return () => clearTimeout(id);
  }, [enabled, settle, round, hinted]);
  useEffect(() => {
    if (!enabled) return;
    const id = setTimeout(settle, SETTLE_MAX_MS);
    return () => clearTimeout(id);
  }, [enabled, settle, round]);

  const { setFrozen: setFofFrozen, statsByView: fofStats, loadMore: fofMore, refresh: fofRefresh } = fofSource;
  const { setFrozen: setWorldFrozen, statsByView: worldStats, loadMore: worldMore, refresh: worldRefresh } = worldSource;

  const setFrozen = useCallback(
    (frozen: boolean) => {
      // 読みはじめたら（下へ・ほかの画面へ）、並びを決める
      if (frozen) settle();
      setFofFrozen(frozen);
      setWorldFrozen(frozen);
    },
    [settle, setFofFrozen, setWorldFrozen],
  );
  const showPending = useCallback(() => {
    if (releasePending(engine.current)) emit();
  }, [emit]);
  const refresh = useCallback(() => {
    const en = engine.current;
    fullRank(en, ctxRef.current);
    en.settled = false;
    emit();
    setRound((r) => r + 1);
    fofRefresh();
    worldRefresh();
  }, [emit, fofRefresh, worldRefresh]);
  const loadMore = useCallback(() => {
    if (!engine.current.settled) return;
    if (fofOn) fofMore();
    worldMore();
  }, [fofOn, fofMore, worldMore]);
  const statsByView = useCallback(
    (getWindow: () => string[]) => {
      if (!enabled) return NOOP_UNSUB;
      const a = fofStats(getWindow);
      const b = worldStats(getWindow);
      return () => {
        a();
        b();
      };
    },
    [enabled, fofStats, worldStats],
  );

  const loadingMore = fofSource.loadingMore || worldSource.loadingMore;
  const exhausted = (!fofOn || fofSource.exhausted) && worldSource.exhausted;
  const waitedEnough = loaded || timedOut.round === round;
  return useMemo<NoteFeed>(
    () => ({
      key: "foryou",
      events: view.events,
      pending: view.pending,
      // 何も見つからないときも、読み終わった（時間がたった）ら「ない」と出す
      eose: view.settled || (waitedEnough && view.events.length === 0),
      loadMore,
      loadingMore,
      exhausted,
      refreshing,
      trims: 0,
      refresh,
      showPending,
      setFrozen,
      statsByView,
    }),
    [view, waitedEnough, loadMore, loadingMore, exhausted, refreshing, refresh, showPending, setFrozen, statsByView],
  );
}

/** おすすめの一覧の上の、ひとことの説明 */
function ForYouHeader() {
  return (
    <View className="flex-row items-center gap-[8px] px-[16px] pb-[2px] pt-[10px]">
      <Icon name="target" size={14} tone="accent" weight={2.2} />
      <Txt tone="sub" className="flex-1 text-[12px] leading-[17px]" numberOfLines={2}>
        {t("フォローのフォローと世界のリレーから、この端末の中だけで選んでいます（どこにも送りません）")}
      </Txt>
    </View>
  );
}

const HEADER = <ForYouHeader />;

/** ホームの「おすすめ」のタブ */
export function ForYouList({ feed, onScrolled, rememberPosition }: { feed: NoteFeed; onScrolled?: (y: number) => void; rememberPosition?: string }) {
  return (
    <NoteList
      feed={feed}
      header={HEADER}
      aboveRow={ForYouReasonAbove}
      onScrolled={onScrolled}
      rememberPosition={rememberPosition}
      emptyText={t("おすすめできる投稿がまだ見つかりません。人をフォローしたり、いいねしたりすると選びやすくなります")}
    />
  );
}
