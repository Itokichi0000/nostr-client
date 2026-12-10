import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router, useFocusEffect, useScrollToTop } from "expo-router";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactElement, type ReactNode } from "react";
import { AppState, Platform, Pressable, RefreshControl, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

import { useAnyRelayConnected } from "@/hooks/useRelayCount";
import { plainKey, useScreenWebKeys } from "@/hooks/useWebKeys";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { registerLayoutList } from "@/lib/layoutMotion";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { ENTRANCE, STAGGER, staggerDelay } from "./motionTokens";
import { useAccount } from "@/nostr/account";
import { countRender } from "@/nostr/diagnostics";
import { useDeleted } from "@/nostr/actions";
import { useMuteFilter } from "@/nostr/mute";
import { useShield } from "@/nostr/shield";
import { FoldedRow } from "./note/FoldedRow";
import { loadReadMark, saveReadMark } from "@/nostr/readMark";
import { reviveRelays } from "@/nostr/relayHealth";
import type { NoteFeed } from "@/nostr/useNoteFeed";
import { useTheme } from "@/theme/ThemeProvider";
import { usePostLook } from "@/theme/usePostLook";
import { withAlpha } from "@/theme/themes";
import { Avatar } from "./Avatar";
import { Button } from "./Button";
import { Enter } from "./Enter";
import { Kick, useIncreases } from "./Flair";
import { SoftPresence, useHeld } from "./SoftPresence";
import { Vanish } from "./Vanish";
import { Squish } from "./motion";
import { Loading } from "./Cursor";
import { Icon, type IconName } from "./icons/Icon";
import { NoteRow } from "./note/NoteRow";
import { PostFrame } from "./note/PostFrame";
import { BlockLineAbove, useSceneRows } from "./scene/BlockLines";
import { Wallpaper } from "./scene2/Wallpaper";
import { useWindOn, WindDriver, WindMailAbove } from "./scene2/WindMail";
import { toast } from "./overlay/Toast";
import { EmptyState, SkeletonRows } from "./Placeholders";
import { Txt } from "./Txt";
import { expirationOf, foreignLangOf } from "./note/NoteExtras";
import { autoTranslate, canAutoTranslate } from "@/lib/translate";
import { useTranslatePrefs } from "@/lib/translatePrefs";
import { useMinuteNow } from "@/lib/clock";
import { ListGuard } from "@/components/ListGuard";
import { RefreshSmoke, useRefreshTint } from "@/components/RefreshSmoke";
import { glideToTop } from "@/lib/glideTop";
import { imagesOf } from "@/lib/parseCache";
import { trimStats, watchStats } from "@/nostr/stats";
import { verifyShown } from "@/nostr/verifyShown";
import { onMemoryPressure } from "@/lib/memoryTrim";
import { warmImages } from "./note/Gallery";
// 細かい動き：フィードごとの読んでいた位置・先頭へ戻るボタン・たたむときに投稿の頭へ戻る
import { loadFeedPosition, saveFeedPosition, type FeedPosition } from "@/lib/feedPositions";
import { useScrollTopSignal } from "@/lib/scrollTopSignal";
import { RevealTopContext } from "./note/listScroll";
import { SCROLL_TOP_AFTER, ScrollTopButton } from "./ScrollTopButton";
import { t } from "@/i18n";

/** これより下にスクロールしているあいだは、新着を差し込まずに溜める */
const FREEZE_OFFSET = 48;

/**
 * 反応の数（いいね・リポスト・返信・Zap）は、見えている行と、その下のこれだけの行の分だけ聞く。
 * 前は一覧に読み込んだ投稿（ホームは 300 件まで）を全部聞いていて、裏から戻ったときなどに、見ない投稿の反応まで
 * 何千件も取りに行っていた（Amethyst も、画面に出ている投稿の分だけ聞く：EventFinderFilterAssemblerSubscription.kt）
 */
const STATS_AHEAD = 5;
/** 見えている行がまだわからないとき（開いた直後）に、上から何行を見えているものとするか */
const FIRST_ROWS = 6;
/** 画像を先に読んでおく行（見えている行の下）と、そのうち大きさも先に調べる行 */
const PREFETCH_AHEAD = 4;
/** 1 つの投稿で先に読む画像の数（Gallery が一覧に出すのは 4 枚まで） */
const PREFETCH_PER_NOTE = 4;
const MEASURE_AHEAD = 2;
/**
 * 見えた（1 割以上が 0.2 秒出ていた）行だけを数える。すばやく流しているあいだに通り過ぎた行の分は聞かない。
 * FlashList は途中で差し替えると受け取らないので、決まったものを渡す
 */
const VIEWABILITY = { itemVisiblePercentThreshold: 10, minimumViewTime: 200 };

/**
 * メモリが足りないとき（lib/memoryTrim.ts）：反応の数の記録を、いま見えている行（どの一覧でも）の分だけ残して忘れる。
 * 忘れた投稿は、見えたときにまた聞く
 */
const statWindows = new Set<() => string[]>();
onMemoryPressure((level) => {
  if (level !== "hard") return;
  const keep = new Set<string>();
  for (const w of [...statWindows]) for (const id of w()) keep.add(id);
  trimStats(keep);
});

/** フィードを切り替えて戻ったとき、読んでいた投稿が届くのを待つ長さ（それを過ぎたら先頭から読む） */
const RESTORE_GIVE_UP_MS = 12_000;

/** fold：安全の設定でたたむわけ（たたまないときは undefined）。reposts：1 行にまとめたほかのリポスト（reposters の名前の元。確かめるため） */
type Item = { event: NDKEvent; reposters: string[]; fold?: string[]; reposts?: NDKEvent[] };

const isRepost = (e: NDKEvent) => e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost;

/**
 * 同じ投稿が何度も並ばないようにまとめる（新しい順の一覧が前提）。
 * - 同じ投稿へのリポストは 1 行にして「A、B がリポスト」にする
 * - 元の投稿より新しいリポストが並んでいれば、元の投稿の行は出さない
 */
function collapse(events: NDKEvent[]): Item[] {
  const out: Item[] = [];
  const byTarget = new Map<string, Item>();
  for (const event of events) {
    const repost = isRepost(event);
    const target = repost ? event.tagValue("e") : event.id;
    if (!target) {
      out.push({ event, reposters: [] });
      continue;
    }
    const existing = byTarget.get(target);
    if (existing) {
      if (repost && isRepost(existing.event) && !existing.reposters.includes(event.pubkey)) {
        existing.reposters.push(event.pubkey);
        (existing.reposts ??= []).push(event);
      }
      continue;
    }
    const item = { event, reposters: repost ? [event.pubkey] : [] };
    byTarget.set(target, item);
    out.push(item);
  }
  return out;
}

/**
 * 前に作った行（投稿ごと）。まとめ方が同じなら前と同じものを渡す。
 * FlashList は行が同じものなら描き直さないので、新着が届くたびに見えている行を全部描き直さずに済む
 */
const itemCache = new WeakMap<NDKEvent, Item>();
const sameList = <T,>(a?: readonly T[], b?: readonly T[]) => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));
function reuseItem(fresh: Item): Item {
  const old = itemCache.get(fresh.event);
  if (old && sameList(old.reposters, fresh.reposters) && sameList(old.reposts, fresh.reposts) && sameList(old.fold, fresh.fold)) return old;
  itemCache.set(fresh.event, fresh);
  return fresh;
}
const itemKey = (i: Item) => i.event.id;
/** 自分の投稿の行（消せる行。リポストの行は除く） */
const ownRow = (i: Item, me: string | null | undefined) => !!me && i.event.pubkey === me && !isRepost(i.event);

/** 「ここまで読んだ」の上の件数（印の行だけが読む。数が変わっても、ほかの行は描き直さない） */
const MarkCount = createContext(0);

/** 前に開いたときに、ここまで読んでいた（ここから上が、そのあとに上がったのろし） */
function ReadMarkDivider() {
  const count = useContext(MarkCount);
  return (
    <View className="flex-row items-center gap-[8px] px-[16px] py-[10px]">
      <View className="h-[1.5px] flex-1 rounded-full bg-accent" style={{ opacity: 0.5 }} />
      <View className="flex-row items-center gap-[5px] rounded-full bg-soft px-[10px] py-[4px]">
        <Icon name="bookmark" size={13} tone="accent" />
        <Txt tone="accent" className="text-[12px] font-bold">
          {t("ここまで読んだ · この上に {n} 件", { n: count })}
        </Txt>
      </View>
      <View className="h-[1.5px] flex-1 rounded-full bg-accent" style={{ opacity: 0.5 }} />
    </View>
  );
}

/** ここから上が、いま差し込んだ新しい投稿 */
function NewDivider() {
  return (
    <View className="flex-row items-center gap-[8px] px-[16px] py-[8px]">
      <View className="h-px flex-1 bg-accent" style={{ opacity: 0.35 }} />
      <Icon name="flame" size={13} tone="accent" />
      <Txt tone="accent" className="text-[12px] font-bold">
        {t("ここから新しいのろし")}
      </Txt>
      <View className="h-px flex-1 bg-accent" style={{ opacity: 0.35 }} />
    </View>
  );
}

/**
 * 「↑ 新しいのろし N 件」の札（X・Bluesky・Threads のように）。上からすとんと落ちて少し弾み、書いた人の顔を 3 人まで重ねて並べる。
 * 読んでいるあいだに新しい投稿が増えると、ぽんと弾む（続けて届くときは 3 秒に 1 回）。押すと沈んで、先頭へ。
 * 押して新着を入れたら（数が 0 になったら）、少し縮みながら薄くなって消える（消えるあいだは前の数・顔のまま）
 */
function NewPostsPill({ count: liveCount, faces: liveFaces, onPress }: { count: number; faces: string[]; onPress: () => void }) {
  const shown = liveCount > 0;
  const count = useHeld(shown, liveCount);
  const faces = useHeld(shown, liveFaces);
  return (
    <View pointerEvents="box-none" className="absolute left-0 right-0 top-[10px] items-center">
      <SoftPresence visible={shown} kind="drop">
        <PillFace count={count} faces={faces} onPress={onPress} />
      </SoftPresence>
    </View>
  );
}

/** 札の中身（出てきたときに置く。出てきた直後は弾ませないので、置いたときから数える） */
function PillFace({ count, faces, onPress }: { count: number; faces: string[]; onPress: () => void }) {
  const { colors } = useTheme();
  // 次々に届くときは 3 秒に 1 回まで（弾み続けないように）。出てきた直後も弾ませない（すとんと落ちる動きと重ねない）
  const ups = useIncreases(count, 3000, true);
  return (
    <Kick fire={ups} kind="bump">
      <Squish
        accessibilityRole="button"
        accessibilityLabel={t("新しい投稿 {n}件。押すと先頭へ", { n: count })}
        onPress={onPress}
        faceStyle={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          height: 36,
          paddingLeft: faces.length > 0 ? 5 : 14,
          paddingRight: 14,
          borderRadius: 18,
          backgroundColor: pressed ? colors.deep : colors.accent,
          boxShadow: `0 4px 14px ${withAlpha(colors.accent, 0.35)}`,
        })}
      >
        {faces.length > 0 ? (
          <View testID="new-posts-faces" className="flex-row">
            {faces.map((pk, i) => (
              <View key={pk} style={{ marginLeft: i === 0 ? 0 : -9, borderRadius: 14, borderWidth: 2, borderColor: colors.accent, zIndex: faces.length - i }}>
                <Avatar pubkey={pk} size={24} />
              </View>
            ))}
          </View>
        ) : null}
        <Icon name="arrow-up" size={16} tone="panel" weight={2.4} />
        <Txt tone="panel" className="text-[13px] font-bold">
          {t("新しいのろし {n} 件", { n: count })}
        </Txt>
      </Squish>
    </Kick>
  );
}

/** リレーに 1 つもつながっていないときの表示。「つなぎ直す」で切れているリレーをすぐにつなぎ直す */
export function NoRelayState({ onReconnect }: { onReconnect?: () => void } = {}) {
  return (
    <EmptyState
      title={t("リレーにつながっていません")}
      body={t("通信が戻るのを待つか、つなぎ直してください")}
      action={{
        label: t("つなぎ直す"),
        icon: "repost",
        onPress: () => {
          reviveRelays(true);
          onReconnect?.();
          toast(t("つなぎ直しています…"));
        },
      }}
    />
  );
}

/**
 * つながっていなければ NoRelayState、つながっていれば children。リレーのつながりはこの小さな部品だけが見る
 * （一覧の画面ごと読むと、接続が切れる・つながるたびに画面全体を描き直して、押すのが遅れる。10-113 章）
 */
export function OfflineGate({ children, onReconnect }: { children: ReactNode; onReconnect?: () => void }) {
  return useAnyRelayConnected() ? children : <NoRelayState onReconnect={onReconnect} />;
}

/** 一覧が空のとき：読み込み中の影 → 「投稿がありません」か「つながっていません」。つながりはここだけが見る */
function EmptyBody({ loading, empty }: { loading: boolean; empty: ReactNode }) {
  const online = useAnyRelayConnected();
  const kind = loading ? null : online ? "empty" : "offline";
  return (
    <Enter playKey={kind} kind="fade">
      {kind === "offline" ? <NoRelayState /> : kind === "empty" ? empty : <SkeletonRows />}
    </Enter>
  );
}

type Props = {
  feed: NoteFeed;
  header?: ReactElement;
  emptyText?: string;
  /** さらに絞り込む条件（日本語フィードなど） */
  only?: (e: NDKEvent) => boolean;
  /** 右下のボタンなどにかぶらないよう、一覧の下にあける余白 */
  bottomInset?: number;
  /** 何もないときに出すボタン（「人を探す」など） */
  emptyAction?: { label: string; icon?: IconName; onPress: () => void };
  /** 空のときの、2 つ目のボタン（ほかの見方への入り口） */
  emptySecondary?: { label: string; icon?: IconName; onPress: () => void };
  /** スクロールした位置（ホームの空を縮めるのに使う） */
  onScrolled?: (y: number) => void;
  /** ミュートした人の投稿も出す（ミュート中の人のプロフィールで「表示する」を押したとき） */
  ignoreMute?: boolean;
  /** 「ここまで読んだ」の印を覚える名前（フォローのタイムラインなど。アカウントごとに分ける） */
  readMarkId?: string;
  /** リポストを非表示にした人でも、この人のリポストは出す（その人のプロフィール） */
  showRepostsOf?: string;
  /** フィードを切り替えても、それぞれの読んでいた位置を覚えて戻す（ホーム。覚える名前の頭） */
  rememberPosition?: string;
  /**
   * 行の上に出す小さな部品（ホームの「おすすめ」の、なぜ出たかの札）。行の id だけを渡すので、部品は自分の分だけを置き場から読む
   * （いつも同じ部品を渡す。変えると見えている行を全部描き直す）
   */
  aboveRow?: ComponentType<{ id: string }>;
};

/**
 * 投稿の一覧。行の間は line の破線。下までスクロールすると古い投稿を読み込む。
 * 先頭にいるときは新着をそのまま上に足し、読み進めているあいだは「↑ N new」で知らせる
 */
/** ほかの画面から戻ったとき、溜めていた新着を出すまで待つ時間（戻る動きが終わってから描く） */
const RETURN_SETTLE_MS = 320;

/** フィードごとに、はじめて投稿を描いた時刻（初回の読み込みで、先頭の数件だけふわっと出す） */
const firstArrival = new Map<string, number>();

/**
 * このフィードの初回の読み込みのあいだか（はじめて投稿を描いてから ENTRANCE.initialWindowMs）。リレーの返事が遅くても、
 * 投稿が届いてから数える。同じフィードは、アプリを開いているあいだ 1 回だけ（戻ってきたときにまた動かさない）
 */
function inFirstArrival(key: string): boolean {
  const now = Date.now();
  let at = firstArrival.get(key);
  if (at === undefined) {
    at = now;
    firstArrival.set(key, at);
    if (firstArrival.size > 200) firstArrival.delete(firstArrival.keys().next().value!);
  }
  return now - at < ENTRANCE.initialWindowMs;
}

/**
 * 渡すものが同じなら描き直さない（#111）。ホームは、見ていないフィードに投稿が届くたびにも描き直されるので、そのたびに一覧を描き直すと、
 * FlashList が描くたびに一覧と全部の行の大きさを測り直し（見た目の計算をその場でさせる）、タブを切り替えたあとの数秒が重かった
 */
export const NoteList = memo(NoteListView);

function NoteListView({ feed, header, emptyText, only, bottomInset = 0, emptyAction, emptySecondary, onScrolled, ignoreMute, readMarkId, showRepostsOf, rememberPosition, aboveRow: AboveRow }: Props) {
  countRender("NoteList");
  const { colors } = useTheme();
  const frame = usePostLook().frame;
  const refreshTintColor = useRefreshTint(colors.accent, colors.sub, feed.refreshing);
  // ミュートした人・言葉を含む投稿、この端末で消した投稿は出さない
  const visible = useMuteFilter();
  const deleted = useDeleted((s) => s.ids);
  const me = useAccount((s) => s.pubkey);
  // 自分で消した投稿は、少し縮みながら薄くなってから一覧から外す（Soft Dismiss。Vanish）。消し終わる（リレーが受け取る）まで
  // 一覧はそのまま。動かすのは自分の投稿の行だけ（自分の投稿の行だけを Vanish で包み、行の種類も分ける。ほかの人の行には何も足さない）
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const [seenDeleted, setSeenDeleted] = useState(deleted);
  if (seenDeleted !== deleted) {
    setSeenDeleted(deleted);
    const gone = Object.keys(deleted).filter((id) => !seenDeleted[id] && feed.events.some((e) => e.id === id && e.pubkey === me && !isRepost(e)));
    if (gone.length > 0) setLeaving(new Set([...leaving, ...gone]));
  }
  const [dropLeaving] = useState(() => (id: string) =>
    setLeaving((l) => {
      const next = new Set(l);
      next.delete(id);
      return next;
    }),
  );
  // リポストを非表示にした人（X の「リポストを非表示」）。その人の投稿は出す
  const hideRepostsOf = usePrefs((p) => p.hideRepostsOf);
  const hiddenReposters = useMemo(() => new Set(hideRepostsOf.filter((p) => p !== showRepostsOf)), [hideRepostsOf, showRepostsOf]);
  // 消える投稿（NIP-40）は、時刻を過ぎたら出さない。「いま」は分にそろえる（描くたびに変わる秒を使うと、
  // 新着が届くたびに一覧の絞り込み・まとめ直しを全部やり直していた）
  const now = useMinuteNow();
  // 安全の設定：スパムらしいもの・フォローしている人が通報したものは、たたむか出さない
  const shield = useShield("feed");
  const keep = useCallback(
    (e: NDKEvent) => {
      const exp = expirationOf(e);
      if ((e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost) && hiddenReposters.has(e.pubkey)) return false;
      if (!ignoreMute && shield(e)?.mode === "hide") return false;
      return (!deleted[e.id] || leaving.has(e.id)) && (exp === undefined || exp > now) && (ignoreMute || visible(e)) && (!only || only(e));
    },
    [deleted, leaving, visible, only, ignoreMute, now, hiddenReposters, shield],
  );
  const items = useMemo(
    () =>
      collapse(feed.events.filter(keep)).map((it) => {
        const v = ignoreMute ? null : shield(it.event);
        return reuseItem(v ? { ...it, fold: v.reasons } : it);
      }),
    [feed.events, keep, shield, ignoreMute],
  );
  // たたんだ投稿のうち「見る」を押したもの
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  // 新しい投稿の数と、書いた人（新しい順に 3 人まで。「↑ 新しいのろし」の札に顔を並べる）
  const { newCount, newFaces } = useMemo(() => {
    const fresh = feed.pending.filter(keep);
    const faces: string[] = [];
    for (const e of fresh) {
      if (!faces.includes(e.pubkey)) faces.push(e.pubkey);
      if (faces.length >= 3) break;
    }
    return { newCount: fresh.length, newFaces: faces };
  }, [feed.pending, keep]);

  // 絞り込みで 1 件も残らないときは、空と決める前にさかのぼって探す（プロフィールの「返信」タブなど）。6 回まで
  const [dig, setDig] = useState({ key: feed.key, n: 0 });
  const tries = dig.key === feed.key ? dig.n : 0;
  // 1 件も届いていない一覧は、さかのぼるところがない（loadMore は何もしない）。前はここで待ち続けて、作ったばかりのアカウントの
  // マイページ・投稿のない人のプロフィールが、ずっと読み込み中の影のままだった
  const digging = !!only && items.length === 0 && feed.events.length > 0 && feed.eose && !feed.exhausted && tries < 6;
  const { loadMore, loadingMore } = feed;
  useEffect(() => {
    if (!digging || loadingMore) return;
    const t = setTimeout(() => {
      setDig((d) => ({ key: feed.key, n: d.key === feed.key ? d.n + 1 : 1 }));
      loadMore();
    }, 0);
    return () => clearTimeout(t);
  }, [digging, loadingMore, loadMore, feed.key]);

  const listRef = useRef<FlashListRef<Item>>(null);
  // 自分の操作で行が消えたとき（消した・ミュートした）、まわりの行がすっと詰まるように（lib/layoutMotion.ts）
  useEffect(() => registerLayoutList(() => listRef.current), []);
  // フィードごとの読んでいた位置：いまの一覧の名前と、戻している途中の位置
  const posKeyRef = useRef<string | null>(null);
  const restoreRef = useRef<{ key: string; pos: FeedPosition; tries: number; started: number } | null>(null);
  /** 読んでいた位置へ送り直す予定（行の高さが決まるまで、少しあけてもう一度送る） */
  const restoreTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  /**
   * 先頭へ戻る（「先頭へ戻る」・「↑ 新しいのろし」・パソコンの左のメニュー）。読んでいた位置へ戻している途中なら、その送り直しを
   * 取りやめる（取りやめないと、先頭へすべっている途中で、あとの送り直しが読んでいた位置へ引き戻していた）
   */
  const [scrollToTop] = useState(() => () => {
    restoreTimers.current.forEach(clearTimeout);
    restoreTimers.current = [];
    restoreRef.current = null;
    // 遠いときは近くまで一気に移ってからすべらせる（lib/glideTop.ts）
    glideToTop(listRef.current);
  });
  /** タブの押し直し（useScrollToTop）も、同じ戻り方にする */
  const [tabTopRef] = useState(() => ({ current: { scrollToTop: () => scrollToTop() } }));

  // 「ここまで読んだ」：開いたときの印（このあいだは動かさない）と、見えたいちばん新しい投稿の時刻
  const [mark, setMark] = useState(() => ({ id: readMarkId, at: readMarkId ? loadReadMark(readMarkId) : 0 }));
  if (mark.id !== readMarkId) setMark({ id: readMarkId, at: readMarkId ? loadReadMark(readMarkId) : 0 });
  const seenMaxRef = useRef(0);
  const readMarkRef = useRef(readMarkId);
  useEffect(() => {
    readMarkRef.current = readMarkId;
  }, [readMarkId]);
  const markIndex = useMemo(() => {
    if (!mark.at) return -1;
    const i = items.findIndex((it) => (it.event.created_at ?? 0) <= mark.at);
    // 上にあるのが自分の投稿だけなら、印は出さない（投稿したすぐあとに「この上に 1 件」と出ていた）
    if (i > 0 && items.slice(0, i).every((it) => it.event.pubkey === me)) return -1;
    return i > 0 ? i : -1;
  }, [items, mark.at, me]);
  const [jumped, setJumped] = useState(false);
  const [markSeen, setMarkSeen] = useState(false);
  const markIndexRef = useRef(markIndex);
  useEffect(() => {
    markIndexRef.current = markIndex;
  }, [markIndex]);
  // 見えている行（反応の数を聞く・画像を先に読む）。FlashList は行の番号で知らせるので、番号で覚えて、いまの一覧から引く
  const viewRef = useRef({ first: 0, last: -1 });
  const itemsRef = useRef(items);
  const meRef = useRef(me);
  useEffect(() => {
    itemsRef.current = items;
    meRef.current = me;
  });
  /** 見えている行と、その下 STATS_AHEAD 行の投稿の id（リポストは中の投稿） */
  const [windowIds] = useState(() => (): string[] => {
    const list = itemsRef.current;
    const { first, last } = viewRef.current;
    const end = Math.min(list.length, (last < 0 ? FIRST_ROWS : last + 1) + STATS_AHEAD);
    const ids: string[] = [];
    for (let i = Math.max(0, first); i < end; i++) {
      const e = list[i].event;
      ids.push(isRepost(e) ? (e.tagValue("e") ?? e.id) : e.id);
    }
    return ids;
  });
  /** 見えている行の投稿 → 書いた人（反応の数を、ふだんのリレーにない投稿は書いた人の受け取りリレーにも聞くため。stats.ts） */
  const [windowAuthors] = useState(() => (): Map<string, string> => {
    const list = itemsRef.current;
    const { first, last } = viewRef.current;
    const end = Math.min(list.length, (last < 0 ? FIRST_ROWS : last + 1) + STATS_AHEAD);
    const out = new Map<string, string>();
    for (let i = Math.max(0, first); i < end; i++) {
      const e = list[i].event;
      if (isRepost(e)) {
        const id = e.tagValue("e");
        const author = e.tagValue("p");
        if (id && author) out.set(id, author);
      } else out.set(e.id, e.pubkey);
    }
    return out;
  });
  /**
   * 見えている行の id を、わかるものは投稿そのものにする（Zap の受領の受け取った人が作者かを確かめる。stats.ts）。
   * リポストの中の投稿は、リポストの行（NoteRow）が投稿ごと渡す
   */
  const [windowPosts] = useState(() => (ids: string[]): (string | NDKEvent)[] => {
    const want = new Set(ids);
    const found = new Map<string, NDKEvent>();
    for (const it of itemsRef.current) {
      if (want.has(it.event.id)) found.set(it.event.id, it.event);
      if (found.size === want.size) break;
    }
    return ids.map((id) => found.get(id) ?? id);
  });
  /** 反応の数を聞き、次に出てくる行の画像を先に読む */
  const [lookAhead] = useState(() => () => {
    const ids = windowIds();
    if (ids.length > 0) watchStats(windowPosts(ids), meRef.current, windowAuthors());
    const list = itemsRef.current;
    // 署名を確かめるのは、見えている行とその下 STATS_AHEAD 行だけ（verifyShown.ts。届いた投稿を全部は確かめない一覧のため。
    // 確かめ済みのものは何もしない）。リポストは、まとめた人の分も（名前を出すので）
    {
      const { first, last } = viewRef.current;
      const end = Math.min(list.length, (last < 0 ? FIRST_ROWS : last + 1) + STATS_AHEAD);
      const shown: NDKEvent[] = [];
      for (let i = Math.max(0, first); i < end; i++) shown.push(list[i].event, ...(list[i].reposts ?? []));
      verifyShown(shown);
    }
    // 自動翻訳（設定でオンのとき）：見えている行だけ。端末の中で訳せるとき、または翻訳サーバーで自動で訳すを
    // 自分でオンにしたときだけ（lib/translate.ts の canAutoTranslate。1 つの投稿は 1 回だけ）
    {
      const tp = useTranslatePrefs.getState();
      const { first, last } = viewRef.current;
      if (canAutoTranslate() && last >= 0) {
        for (let i = Math.max(0, first); i <= last && i < list.length; i++) {
          const e = list[i].event;
          const from = foreignLangOf(e, meRef.current, tp.never);
          if (from) autoTranslate(e.id, e.content, from);
        }
      }
    }
    const { last } = viewRef.current;
    if (last < 0) return;
    // 「画像を押すまで読まない」なら先に読まない（通信を減らす設定）
    if (usePrefs.getState().imagesOnTap) return;
    for (let i = last + 1; i <= last + PREFETCH_AHEAD && i < list.length; i++) {
      const e = list[i].event;
      if (isRepost(e) || (list[i].fold && list[i].fold!.length > 0)) continue;
      // 閲覧注意で隠している投稿の画像は読まない（開くまで出さないもの）
      if (e.tags.some((t) => t[0] === "content-warning")) continue;
      // 一覧に出るのは先頭の数枚だけ（「+N」の先・折りたたんだ先の画像まで読んでいた）
      const imgs = imagesOf(e).slice(0, PREFETCH_PER_NOTE);
      if (imgs.length > 0) warmImages(imgs, i <= last + MEASURE_AHEAD);
    }
  });
  // 自動翻訳をオンにしたら、いま見えている行から訳す
  const autoTranslateOn = useTranslatePrefs((s) => (s.backend === "device" ? s.auto : s.backend !== "external" && s.autoServer));
  useEffect(() => {
    if (autoTranslateOn) lookAhead();
  }, [autoTranslateOn, lookAhead]);
  // 別のフィードに切り替えたら、見えている行は先頭から数え直す（前のフィードの行の番号を使わない）
  useEffect(() => {
    viewRef.current = { first: 0, last: -1 };
  }, [feed.key]);
  // この一覧が見えている行の分だけを聞くので、フィードには全部を聞かせない
  const { statsByView } = feed;
  useEffect(() => statsByView(windowIds), [statsByView, windowIds]);
  useEffect(() => {
    statWindows.add(windowIds);
    return () => {
      statWindows.delete(windowIds);
    };
  }, [windowIds]);
  // 一覧が変わった（新着を上に足した・取り直した）・アカウントを切り替えたときも、見えている行の分を聞く
  useEffect(() => {
    lookAhead();
  }, [items, me, lookAhead]);

  // 一覧に渡す関数は変えない（FlashList は途中で差し替えると受け取らない）
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: { item: Item; index: number | null }[] }) => {
    let first = Infinity;
    let last = -1;
    for (const v of viewableItems) {
      if (v.index !== null) {
        first = Math.min(first, v.index);
        last = Math.max(last, v.index);
      }
      if (!readMarkRef.current) continue;
      const at = v.item?.event.created_at ?? 0;
      if (at > seenMaxRef.current) seenMaxRef.current = at;
      if (v.index !== null && markIndexRef.current >= 0 && v.index >= markIndexRef.current) setMarkSeen(true);
    }
    if (last >= 0) {
      viewRef.current = { first, last };
      lookAhead();
    }
    // フィードごとに、いちばん上に見えている投稿を覚える（戻しているあいだは覚え直さない）。先頭を見ていたら忘れる
    const posKey = posKeyRef.current;
    if (posKey && !restoreRef.current && last >= 0) {
      const top = viewableItems.find((v) => v.index === first)?.item;
      const atTop = (listRef.current?.getAbsoluteLastScrollOffset() ?? 0) <= FREEZE_OFFSET;
      if (top) saveFeedPosition(posKey, atTop ? null : { anchor: top.event.id, at: top.event.created_at ?? 0 });
    }
  });
  const saveMark = useCallback(() => {
    if (readMarkId && seenMaxRef.current) saveReadMark(readMarkId, seenMaxRef.current);
  }, [readMarkId]);
  // 画面を離れたとき・アプリを裏に回したときに覚える
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => st !== "active" && saveMark());
    const onHide = () => saveMark();
    if (Platform.OS === "web" && typeof window !== "undefined") window.addEventListener("pagehide", onHide);
    return () => {
      saveMark();
      sub.remove();
      if (Platform.OS === "web" && typeof window !== "undefined") window.removeEventListener("pagehide", onHide);
    };
  }, [saveMark]);
  const jumpToMark = () => {
    if (markIndex < 0) return;
    feedback.tap();
    setJumped(true);
    listRef.current?.scrollToIndex({ index: markIndex, animated: true, viewPosition: 0.08 });
  };
  // いま開いているタブをもう一度押したら先頭へ
  useScrollToTop(tabTopRef);

  const { setFrozen, showPending } = feed;
  // 「↑ N 件」で新着を差し込んだとき、それまで先頭だった投稿の上に「ここから新しいのろし」の区切りを出す
  const [seenTop, setSeenTop] = useState<{ key: string; id: string } | null>(null);
  const boundary = seenTop?.key === feed.key ? seenTop.id : null;
  // フィードが切り替わったら一覧の先頭へ戻す
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [feed.key]);
  // 前にこのフィードを読んでいたなら、その位置を戻す（覚えていた投稿が届いたら、そこまで一覧を送る）
  const posKey = rememberPosition ? `${rememberPosition}|${feed.key}` : null;
  useEffect(() => {
    posKeyRef.current = posKey;
    const pos = posKey ? loadFeedPosition(posKey) : null;
    restoreRef.current = posKey && pos ? { key: posKey, pos, tries: 0, started: Date.now() } : null;
  }, [posKey]);
  const { eose: feedEose, exhausted: feedExhausted } = feed;
  useEffect(() => {
    const r = restoreRef.current;
    if (!r || r.key !== posKey) return;
    // 見つからないまま時間がたったら、あきらめて先頭から読む
    if (Date.now() - r.started > RESTORE_GIVE_UP_MS) {
      restoreRef.current = null;
      return;
    }
    if (items.some((it) => it.event.id === r.pos.anchor)) {
      restoreRef.current = null;
      // 行の高さが決まるまで位置がずれるので、少しあけてもう一度送る
      const jump = () => {
        if (posKeyRef.current !== r.key) return;
        const index = itemsRef.current.findIndex((it) => it.event.id === r.pos.anchor);
        if (index >= 0) void listRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0 });
      };
      restoreTimers.current.forEach(clearTimeout);
      restoreTimers.current = [60, 320].map((ms) => setTimeout(jump, ms));
      return;
    }
    if (!feedEose || items.length === 0 || loadingMore) return;
    // 届いた投稿より古い位置を読んでいたなら、さかのぼって探す（4 回まで）。消された・ミュートした投稿なら、あきらめる
    const oldest = items[items.length - 1].event.created_at ?? 0;
    if (oldest > r.pos.at && !feedExhausted && r.tries < 4) {
      r.tries += 1;
      loadMore();
    } else restoreRef.current = null;
  }, [items, posKey, feedEose, feedExhausted, loadingMore, loadMore]);
  // Web では、ほかの画面を開いているあいだ一覧が隠れ、ブラウザが読んでいた位置を忘れる。
  // 離れるときの位置を覚えておき、戻ってきたら元の位置へ戻す
  const offsetRef = useRef(0);
  const savedRef = useRef(0);
  // 遊び機能（タイムラインの景色）：ブロック高の時刻表示のための見張りと、ホームの一覧の新ブロックの区切り線（scene/BlockLines.tsx。
  // rememberPosition を渡すのはホームだけ）。読んでいるあいだは、見えている行とその上の線を変えない（読んでいる位置をずらさない）
  const [lockedRows] = useState(() => () => (offsetRef.current > FREEZE_OFFSET ? viewRef.current.last : -1));
  const blockLines = useSceneRows(rememberPosition ? items : null, lockedRows);
  // 遊び機能（初期オフ）：ホームの「フォロー」に、フォローの外の投稿をときどき 1 件まぜる（scene2/WindMail.tsx。行の上に付ける）
  const windMail = useWindOn(!!rememberPosition && feed.key === "follow");
  // 先頭へ戻るボタン（ある程度下まで読んだら出す）
  const [showTop, setShowTop] = useState(false);
  // 戻している途中の位置（実際にその位置に着いたら null）
  const restoringRef = useRef<number | null>(null);
  /** 戻している途中なら、覚えておいた位置へ戻す（一覧が見えるようになったときにも呼ぶ） */
  const restore = useCallback(() => {
    const y = restoringRef.current;
    if (y !== null) listRef.current?.scrollToOffset({ offset: y, animated: false });
  }, []);

  useFocusEffect(
    useCallback(() => {
      const timers: ReturnType<typeof setTimeout>[] = [];
      // 溜めていた新着を出す（描く）のは、戻る動き（投稿の画面が閉じる）が終わってから。戻った瞬間にまとめて描くと、
      // そのあいだ投稿の画面が閉じきらず、押してから数秒「投稿できない」ように見えていた（新着の多いときほど長い）
      // （下のほうを読んでいた一覧は、読んでいた位置のまま。自分の投稿も「新しいのろし」に入る。10-27 章）
      timers.push(
        setTimeout(() => {
          if (offsetRef.current <= FREEZE_OFFSET) setFrozen(false);
        }, RETURN_SETTLE_MS),
      );
      if (Platform.OS === "web" && savedRef.current > 0) {
        // 戻ってきた直後は一覧がまだ隠れていて、位置を変えても効かない。見えるようになるまで何度か戻し直す
        const y = savedRef.current;
        restoringRef.current = y;
        for (const ms of [0, 60, 160, 320, 600, 1000, 1600, 2400]) {
          timers.push(setTimeout(restore, ms));
        }
        timers.push(setTimeout(() => (restoringRef.current = null), 3000));
      }
      return () => {
        timers.forEach(clearTimeout);
        restoringRef.current = null;
        savedRef.current = offsetRef.current;
        // ほかの画面を開いているあいだは、読んでいた位置を動かさず、隠れた一覧を描き直さない（届いた新着は溜める）
        setFrozen(true);
        saveMark();
      };
    }, [restore, saveMark, setFrozen]),
  );
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      // 隠れた瞬間（高さ 0）に届く「位置 0」は、読んでいた位置として扱わない。
      // これで「先頭にいる」と思って新着をそのまま上に足していたため、投稿画面などから戻ると
      // 足した分だけ位置がずれ、隠れているあいだに測れなかった行が重なって、一覧が崩れていた
      if (e.nativeEvent.layoutMeasurement.height <= 0) return;
      offsetRef.current = y;
      if (restoringRef.current !== null && Math.abs(y - restoringRef.current) < 4) restoringRef.current = null;
      setFrozen(y > FREEZE_OFFSET);
      setShowTop(y > e.nativeEvent.layoutMeasurement.height * SCROLL_TOP_AFTER);
      onScrolled?.(y);
    },
    [setFrozen, onScrolled],
  );
  // パソコンの左のメニューで、いま開いている画面をもう一度押したら先頭へ（スマホは下のメニューの useScrollToTop）
  useScrollTopSignal(scrollToTop);
  /** 長い投稿を「閉じる」でたたむとき、頭が画面より上に隠れていたら、頭まで一覧を戻す */
  const [revealTop] = useState(() => (id: string) => {
    const list = listRef.current;
    const index = itemsRef.current.findIndex((it) => it.event.id === id || (isRepost(it.event) && it.event.tagValue("e") === id));
    if (!list || index < 0) return;
    const layout = list.getLayout(index);
    if (layout && layout.y + list.getFirstItemOffset() >= list.getAbsoluteLastScrollOffset() - 1) return;
    // この行は描画済みなので位置がわかる。scrollToIndex は animated: false でも
    // 複数フレームで位置を探すため、たたむ処理と競合する。既知の位置へ直接戻す。
    if (layout) list.scrollToOffset({ offset: layout.y + list.getFirstItemOffset(), animated: false });
  });

  // パソコンでは J / K で次・前の投稿へ、O か Enter で開く（ボタン・リンクの上の Enter はそちらを押す）
  const onControl = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    return !!el && (el.tagName === "BUTTON" || el.tagName === "A" || el.getAttribute("role") === "button" || el.getAttribute("role") === "link");
  };
  const [selected, setSelected] = useState<string | null>(null);
  useScreenWebKeys((e) => {
    if (items.length === 0) return;
    const at = selected ? items.findIndex((i) => i.event.id === selected) : -1;
    let next = at;
    if (plainKey(e, "j")) next = Math.min(items.length - 1, at + 1);
    else if (plainKey(e, "k")) next = Math.max(0, at - 1);
    else if ((plainKey(e, "o") || (e.key === "Enter" && !onControl(e))) && at >= 0) {
      const item = items[at].event;
      const target = isRepost(item) ? item.tagValue("e") : item.id;
      if (target) router.push(`/thread/${target}`);
      return true;
    } else return;
    const id = items[next].event.id;
    setSelected(id);
    listRef.current?.scrollToIndex({ index: next, animated: true, viewPosition: 0.15 });
    return true;
  });

  // 行を描く関数は、印の位置・選んだ行などが変わったときだけ作り直す（作り直すと、見えている行を全部描き直す）。
  // 印は行の番号でなく投稿の id で見る（新着が上に足されると番号がずれ、そのたびに作り直しになる）
  const markId = markIndex > 0 ? (items[markIndex]?.event.id ?? null) : null;
  const boundaryId = boundary && items[0]?.event.id !== boundary ? boundary : null;
  const renderItem = useCallback(
    ({ item, index }: { item: Item; index: number }) => {
      // 新しく入った投稿（はじめの読み込み・↑ N 件で入れた分）は、上から順に少しずつ遅らせて浮かべる（下の行は待たせない）
      const frameRow = (
        <PostFrame
          frame={frame}
          pubkey={item.event.pubkey}
          enterKey={item.event.id}
          enterAt={item.event.created_at}
          enterInitial={index < ENTRANCE.initialRows && inFirstArrival(feed.key)}
          enterDelay={index < STAGGER.maxSteps ? staggerDelay(index) : 0}
        >
          <NoteRow event={item.event} reposters={item.reposters} selected={item.event.id === selected} />
        </PostFrame>
      );
      return (
        <>
          {blockLines ? <BlockLineAbove id={item.event.id} /> : null}
          {windMail ? <WindMailAbove id={item.event.id} /> : null}
          {item.event.id === boundaryId ? <NewDivider /> : null}
          {item.event.id === markId ? <ReadMarkDivider /> : null}
          {/* 区切りの下、投稿のすぐ上（その投稿の札とわかるように） */}
          {AboveRow ? <AboveRow id={item.event.id} /> : null}
          {item.fold && !revealed.has(item.event.id) ? (
            <FoldedRow reasons={item.fold} onShow={() => setRevealed((r) => new Set(r).add(item.event.id))} />
          ) : ownRow(item, me) ? (
            // 自分の投稿の行だけ、消すときに縮みながら薄くなる入れものに入れる（行の種類 "mine" で、ほかの行と使い回さない）
            <Vanish gone={leaving.has(item.event.id)} onGone={() => dropLeaving(item.event.id)}>
              {frameRow}
            </Vanish>
          ) : (
            frameRow
          )}
        </>
      );
    },
    [boundaryId, markId, revealed, frame, selected, feed.key, me, leaving, dropLeaving, blockLines, windMail, AboveRow],
  );
  const getItemType = useCallback(
    (i: Item) => (i.fold && !revealed.has(i.event.id) ? "folded" : isRepost(i.event) ? "repost" : ownRow(i, me) ? "mine" : "note"),
    [revealed, me],
  );

  // 「前回の続きへ」（消えていくあいだは、前の件数のまま）
  const markShown = markIndex >= 3 && !jumped && !markSeen;
  const markCount = useHeld(markShown, markIndex);
  // 何もないときに出すもの（読み込み中の影・つながっていない・投稿がない）。つながっているかは EmptyBody が見る
  const emptyLoading = !(feed.eose && !digging && !(only && loadingMore));

  const jumpToTop = () => {
    feedback.tap();
    if (items[0]) setSeenTop({ key: feed.key, id: items[0].event.id });
    showPending();
    scrollToTop();
  };

  return (
    <View className="flex-1" style={{ backgroundColor: frame === "flat" ? colors.panel : colors.page }} onLayout={(e) => e.nativeEvent.layout.height > 0 && restore()}>
      {/* 遊び機能（初期オフ）：ホームの一覧の地に模様をうすく敷く */}
      {rememberPosition ? <Wallpaper /> : null}
      {windMail ? <WindDriver rows={items} locked={lockedRows} /> : null}
      <ListGuard>
        <RevealTopContext.Provider value={revealTop}>
        <MarkCount.Provider value={markIndex}>
        <FlashList
          maxItemsInRecyclePool={RECYCLE_POOL}
          // 古い方をまとめて落としたときは作り直す（FlashList は一度に大きく減ると、描いている途中で落ちる）
          key={feed.trims}
          ref={listRef}
          data={items}
          keyExtractor={itemKey}
          // 上の欄（さがすの入力など）を打っているときも、人・投稿を 1 回で押せるように。すべらせるとキーボードをしまう
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={renderItem}
          extraData={`${boundaryId}:${selected}:${markId}:${frame}:${revealed.size}:${leaving.size}:${blockLines}:${windMail}`}
          // 反応の数を見えている行だけ聞くため、いつも渡す（「ここまで読んだ」の印も、これで覚える）
          onViewableItemsChanged={onViewable}
          viewabilityConfig={VIEWABILITY}
          getItemType={getItemType}
          // カードの枠のときは、カードのあいだをあけるので線を引かない
          ListHeaderComponent={header}
          // 位置の固定は自前で行う（FlashList の既定だと、開いた直後に新着が画面の上へ押し出される）
          maintainVisibleContentPosition={{ disabled: true }}
          onScroll={onScroll}
          scrollEventThrottle={100}
          onEndReached={feed.loadMore}
          onEndReachedThreshold={0.8}
          refreshControl={
            <RefreshControl
              refreshing={feed.refreshing}
              onRefresh={() => {
                feedback.refresh();
                feed.refresh();
              }}
              tintColor={refreshTintColor}
              colors={[colors.accent]}
              progressBackgroundColor={colors.panel}
            />
          }
          ListEmptyComponent={
            // 読み込み中の影から「投稿がありません」「つながっていません」に替わるときは、ふわっと入れ替える（ぱっと替えない）。
            // 影はそのまま出す（開いたときに待たせない）
            <EmptyBody
              loading={emptyLoading}
              empty={
                <EmptyState title={emptyText ?? t("投稿がありません")} action={emptyAction}>
                  {emptySecondary ? <Button label={emptySecondary.label} icon={emptySecondary.icon} onPress={emptySecondary.onPress} /> : null}
                </EmptyState>
              }
            />
          }
          ListFooterComponent={
            <View className="p-[12px]" style={{ paddingBottom: 12 + bottomInset }}>
              {items.length > 0 ? (
                feed.loadingMore ? (
                  <Loading label={t("さかのぼって読み込み中")} className="self-center text-[11px]" />
                ) : (
                  <Txt tone="sub" className="text-center text-[11px]">
                    {feed.exhausted ? t("これより前の投稿はありません") : " "}
                  </Txt>
                )
              ) : null}
            </View>
          }
        />
        </MarkCount.Provider>
        </RevealTopContext.Provider>
      </ListGuard>
      <RefreshSmoke refreshing={feed.refreshing} />
      <ScrollTopButton visible={showTop && newCount === 0} bottom={16 + bottomInset} onPress={scrollToTop} />
      {/* 前回の続きが下のほうにあるときは、そこへ飛べるボタンを下に出す（押した・そこまで読んだら、すっと消える） */}
      <View pointerEvents="box-none" className="absolute bottom-[16px] left-0 right-0 items-center" style={{ marginBottom: bottomInset }}>
        <SoftPresence visible={markShown}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("前回の続きへ。この上に新しい投稿 {n}件", { n: markCount })}
            onPress={jumpToMark}
            className="h-[34px] flex-row items-center gap-[6px] rounded-full border border-line bg-panel px-[14px]"
            style={{ boxShadow: "0 4px 14px rgba(60,30,90,0.14)" }}
          >
            <Icon name="bookmark" size={14} tone="accent" />
            <Txt className="text-[13px] font-bold">{t("前回の続きへ")}</Txt>
            <Txt tone="sub" className="text-[12px]">
              {t("↓ {n} 件あと", { n: markCount })}
            </Txt>
          </Pressable>
        </SoftPresence>
      </View>
      <NewPostsPill count={newCount} faces={newFaces} onPress={jumpToTop} />
    </View>
  );
}
