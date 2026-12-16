import { countRender } from "@/nostr/diagnostics";
import { useProfileValue } from "@nostr-dev-kit/react";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router, useFocusEffect, useIsFocused, useScrollToTop } from "expo-router";
import { createContext, memo, useCallback, useContext, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { FadeEdge } from "@/components/FadeEdge";
import { FeedSwipe, tabNeighbors } from "@/components/home/FeedSwipe";
import { useChipScroll } from "@/hooks/useChipScroll";
import { OfflineGate } from "@/components/NoteList";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { NoteContent } from "@/components/note/NoteContent";
import { ReactionGlyph } from "@/components/note/NoteRow";
import { useMinuteNow } from "@/lib/clock";
import { RelativeTime } from "@/components/note/TimeStamp";
import { glideToTop } from "@/lib/glideTop";
import { useScrollTopSignal } from "@/lib/scrollTopSignal";
import { HoverCardAnchor } from "@/components/hover/HoverCard";
import { feedback } from "@/lib/feedback";
import { useStrangerRule } from "@/nostr/shield";
import { usePrefs } from "@/lib/prefs";
import { displayName, formatNumber, relativeTime, snippet } from "@/lib/format";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import {
  alertSilenced,
  markAlertsSeen,
  refreshAlerts,
  useAlertSilencer,
  useAlertsStore,
  wantAllAlerts,
  useNewAlertCount,
  type AlertItem,
  type AlertType,
} from "@/nostr/alerts";
import { useNote } from "@/nostr/eventCache";
import { openAlertMenu } from "@/components/note/threadMute";
import { ACTION_COLORS } from "@/theme/postLook";
import { mixColor } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { ListGuard } from "@/components/ListGuard";
import { RefreshSmoke, useRefreshTint } from "@/components/RefreshSmoke";
import { Enter, RowPress, staggerDelay } from "@/components/motion";
import { openSheet } from "@/components/overlay/ActionSheet";
import { formatSendTime, untilText } from "@/components/SendTimePicker";
import { removeReminder, usePendingReminders } from "@/nostr/reminders";
import { EXTRA_BADGES, ExtraAlertBody, extraAlertRoute, extraVerb } from "@/components/alerts/AlertExtras";
import { COLLAB_BADGE, CollabAlertActions, useCollabRepostVerb } from "@/components/alerts/CollabAlert";
import { t } from "@/i18n";

/** 高さ 30 の札の押す場所を、上下に広げる（押す場所は 32 四方くらい） */
const CHIP_SLOP = { top: 6, bottom: 6 };

type Filter = "all" | "like" | "reply" | "zap" | "keyword" | "post";
/** 名前は出すところで t() を通す */
const FILTERS: { id: Filter; label: string; icon: IconName }[] = [
  { id: "all", label: "すべて", icon: "bell" }, // i18n-ignore
  { id: "reply", label: "返信・メンション", icon: "reply" }, // i18n-ignore
  { id: "like", label: "リアクション", icon: "smile" }, // i18n-ignore
  { id: "zap", label: "Zap", icon: "zap" },
  { id: "keyword", label: "言葉", icon: "search" }, // i18n-ignore
  { id: "post", label: "投稿", icon: "megaphone" }, // i18n-ignore
];

/**
 * アバターの右下の印の色（リアクションはその絵文字そのもの）。
 * 返信・リポスト・Zap は投稿の下のボタンと同じ色（ACTION_COLORS）にそろえる
 */
const BADGE: Record<Exclude<AlertType, "like">, { icon: IconName; bg: string }> = {
  zap: { icon: "zap-filled", bg: ACTION_COLORS.zap },
  reply: { icon: "reply", bg: ACTION_COLORS.reply },
  repost: { icon: "repost", bg: ACTION_COLORS.repost },
  mention: { icon: "at", bg: "#8a5cf6" },
  quote: { icon: "quote", bg: "#8a5cf6" },
  keyword: { icon: "search", bg: "#ff8a3d" },
  post: { icon: "bell", bg: "#17a2b8" },
  reminder: { icon: "clock", bg: "#e8873a" },
  // バッジ・出欠・投票の答え（components/alerts/AlertExtras.tsx）
  ...EXTRA_BADGES,
  // 共同投稿のお願い（components/alerts/CollabAlert.tsx）
  collab: COLLAB_BADGE,
};

function Name({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <Txt className="font-bold" onPress={() => router.push(`/user/${pubkey}`)} accessibilityRole="link">
      {displayName(profile, pubkey)}
    </Txt>
  );
}

/** 反応された自分の投稿の冒頭 */
function TargetQuote({ id }: { id?: string }) {
  const note = useNote(id);
  const { colors, light } = useTheme();
  if (!id || !note) return null;
  // 引用の記号は付けず、左の細い線で「自分の投稿」を示す（DM の返信先の引用と同じ形）。
  // ダークの未読の地（soft）の上では line がほとんど見えないので、補足の色を混ぜて濃くする
  return (
    <View className="border-l-2 border-line pl-[8px]" style={light ? undefined : { borderLeftColor: mixColor(colors.line, colors.sub, 0.6) }}>
      <Txt tone="sub" className="text-[13px]" numberOfLines={1}>
        {snippet(note.content, 40)}
      </Txt>
    </View>
  );
}

function Badge({ item }: { item: AlertItem }) {
  const { colors } = useTheme();
  if (item.type === "like") {
    const rs = item.reactions ?? [];
    const r = rs[0];
    // いくつも届いたときは、中身を下の並びで見せるので、印はほかと同じ形の ♥（同じスタンプを 2 回出さない）
    if (rs.length > 1) {
      return (
        <View
          className="absolute bottom-[-4px] right-[-4px] h-[22px] w-[22px] items-center justify-center rounded-full"
          style={{ backgroundColor: ACTION_COLORS.react, borderWidth: 2.5, borderColor: colors.panel }}
        >
          <Icon name="heart-filled" size={11} tone="panel" />
        </View>
      );
    }
    // 1 つだけのときは、その絵文字・スタンプをほかの印と同じ位置に
    return (
      <View className="absolute bottom-[-4px] right-[-4px] min-h-[22px] min-w-[22px] items-center justify-center rounded-full bg-panel p-[2px]">
        {r ? <ReactionGlyph label={r.label} url={r.url} size={16} /> : <Txt style={{ fontSize: 14, lineHeight: 18 }}>❤️</Txt>}
      </View>
    );
  }
  const b = BADGE[item.type];
  return (
    <View
      className="absolute bottom-[-4px] right-[-4px] h-[22px] w-[22px] items-center justify-center rounded-full"
      style={{ backgroundColor: b.bg, borderWidth: 2.5, borderColor: colors.panel }}
    >
      <Icon name={b.icon} size={11} tone="panel" weight={2.6} />
    </View>
  );
}

const NO_TAGS: string[][] = [];
const alertKey = (i: AlertItem) => i.key;

/**
 * この時刻より新しい通知は「見ているあいだに届いた」もの（画面を開いた・戻ったとき・読み込み終わったときの、いちばん新しい通知の時刻）。
 * 開く前・読み込み中は Infinity（何も動かさない）
 */
const ArrivalSince = createContext(Infinity);
/** はじめて画面に出した通知（key → そのときの判断）。使い回しで出し直した行・さかのぼった行は動かさない */
const firstShownAlert = new Map<string, { at: number; fresh: boolean; delay: number }>();
let lastFreshAt = 0;
let freshRun = 0;

/**
 * 見はじめた時刻（秒）。いまの時刻と、そのときいちばん新しい通知の時刻の新しいほう。
 * 読み込みのあとに遅れて届いた古い通知（確かめ終わるのが遅れた・遅いリレー）は、これより前に書かれているので動かさない
 */
const watchingSince = (latest: number) => Math.max(latest, Math.floor(Date.now() / 1000) - 1);

/**
 * この通知を、下からふわっと浮かび上がらせて出すか：見ているあいだに届き、はじめて画面に出すときだけ。
 * いくつかまとめて届いたときは、上から順に少しずつ遅らせる（先頭の数件だけ。それより後ろは同時に）
 */
function freshAlert(key: string, createdAt: number, since: number): { fresh: boolean; delay: number } {
  const now = Date.now();
  const hit = firstShownAlert.get(key);
  // 同じ描き直しの中で 2 回聞かれても同じ答え（1.2 秒のあいだ）。それより後に出し直したときは動かさない
  if (hit) return hit.fresh && now - hit.at < 1200 ? hit : { fresh: false, delay: 0 };
  const fresh = createdAt > since;
  let delay = 0;
  if (fresh) {
    freshRun = now - lastFreshAt < 400 ? freshRun + 1 : 0;
    lastFreshAt = now;
    delay = staggerDelay(freshRun);
  }
  firstShownAlert.set(key, { at: now, fresh, delay });
  if (firstShownAlert.size > 2000) firstShownAlert.delete(firstShownAlert.keys().next().value!);
  return { fresh, delay };
}

/** 通知の 1 行。行が使い回されても、中身が同じなら描き直さない（時刻の文字だけが 1 分ごとに変わる） */
const AlertRow = memo(function AlertRow({ item, unread }: { item: AlertItem; unread: boolean }) {
  const profile = useProfileValue(item.actors[0]);
  // 見ているあいだに届いた通知は、はじめて出すときに 1 回だけふわっと浮かび上がる（行は使い回されるので、通知が替わったら決め直す）
  const since = useContext(ArrivalSince);
  const [arrival, setArrival] = useState(() => ({ key: item.key, ...freshAlert(item.key, item.createdAt, since) }));
  if (arrival.key !== item.key) setArrival({ key: item.key, ...freshAlert(item.key, item.createdAt, since) });
  // 本文には投稿の id を付ける（解析した本文・「もっと見る」を投稿ごとに覚えるため。lib/parseCache.ts・lib/noteMemory.ts）。
  // あとで知らせるの文は短く切ったものなので、投稿の id は使わない
  const body = useMemo(
    () => ({ id: item.type === "reminder" ? item.key : (item.openId ?? item.key), content: item.text ?? "", tags: item.tags ?? NO_TAGS }),
    [item],
  );
  const many = item.actors.length > 1;
  // 共同投稿の承認のリポスト（確かめた承認だけ。そうでなければ、ふつうの「リポスト」）
  const collabVerb = useCollabRepostVerb(item);
  const verb =
    collabVerb ??
    extraVerb(item) ??
    (item.type === "like"
      ? item.reactions
        ? t("がリアクション")
        : t("がいいね")
      : item.type === "repost"
        ? t("がリポスト")
        : item.type === "zap"
          ? t("が Zap")
          : item.type === "quote"
            ? t("が引用")
            : item.type === "keyword"
              ? t("が「{word}」について", { word: item.word ?? "" })
            : item.type === "post"
              ? t("が投稿しました")
            : item.type === "reminder"
              ? t("の投稿：あとで見る時間です")
            : item.type === "collab"
              ? t("があなたを共同投稿に誘っています")
            : item.type === "reply"
              ? t("が返信")
              : t("がメンション"));

  // スクリーンリーダー向けに、行の中身を 1 つの文にまとめる（未読・名前・ほか N 人・何をしたか・金額・本文の冒頭）。
  // 「通知」で始めない（下のメニューの「通知」タブと取り違えないように）
  const a11y = [
    unread ? t("未読、") : "",
    displayName(profile, item.actors[0]),
    many ? t(" ほか {n} 人", { n: item.actors.length - 1 }) : "",
    ` ${verb}`,
    item.type === "zap" ? `、${formatNumber(item.sats ?? 0)} sats` : "",
    item.text ? `。${snippet(item.text, 40)}` : "",
    `。${relativeTime(item.createdAt)}`,
  ].join("");

  return (
    <Enter playKey={arrival.fresh ? arrival.key : null} delay={arrival.delay}>
    <RowPress
      // 投稿へのものはスレッドへ、プロフィールへの Zap など投稿がないものは相手のプロフィールへ
      onPress={() => router.push(extraAlertRoute(item) ?? (item.openId ? `/thread/${item.openId}` : `/user/${item.actors[0]}`))}
      onLongPress={() => openAlertMenu(item, displayName(profile, item.actors[0]))}
      delayLongPress={400}
      accessibilityHint={t("長押しで、この会話の通知を切る・ミュート")}
      className={`w-full flex-row gap-[12px] px-[16px] py-[13px] ${unread ? "bg-soft" : ""}`}
      accessibilityRole="button"
      accessibilityLabel={a11y}
    >
      <View className="h-[44px]">
        {/* パソコンではアイコンにマウスを乗せると、小さなプロフィールのカード */}
        <HoverCardAnchor pubkey={item.actors[0]}>
          <Avatar pubkey={item.actors[0]} size={44} />
        </HoverCardAnchor>
        <Badge item={item} />
      </View>
      <View className="flex-1 gap-[6px]">
        <View className="flex-row items-start gap-[6px]">
          <Txt className="flex-1 text-[14.5px] leading-[21px]" numberOfLines={2}>
            <Name pubkey={item.actors[0]} />
            {many ? t(" ほか {n} 人", { n: item.actors.length - 1 }) : ""} {verb}
          </Txt>
          {/* 時刻と「⋯」は 1 行目（高さ 21）の縦の真ん中にそろえる */}
          <View className="min-h-[21px] flex-row items-center gap-[10px]">
            <RelativeTime at={item.createdAt} className="text-[12px]" />
            {/* 長押しと同じメニュー（会話の通知を切る・ミュート）。長押しに気づかない人のための目印 */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("この通知の操作")}
              hitSlop={12}
              onPress={() => openAlertMenu(item, displayName(profile, item.actors[0]))}
            >
              <Icon name="more" size={18} tone="sub" />
            </Pressable>
          </View>
        </View>
        {many ? (
          <View className="flex-row gap-[6px]">
            {item.actors.slice(1, 8).map((p) => (
              <Avatar key={p} pubkey={p} size={24} />
            ))}
          </View>
        ) : null}
        {item.type === "like" && item.reactions && item.reactions.length > 1 ? (
          <View className="flex-row flex-wrap gap-[6px]">
            {item.reactions.slice(0, 8).map((r) => (
              // Misskey と同じく、届いたリアクションを小さな枠に入れて並べる（文字スタンプも読める大きさで）
              <View
                key={r.label}
                className="h-[34px] min-w-[34px] items-center justify-center rounded-[8px] border border-line bg-panel px-[3px]"
              >
                <ReactionGlyph label={r.label} url={r.url} size={/^:[a-zA-Z0-9_+-]+:$/.test(r.label) ? 26 : 18} />
              </View>
            ))}
          </View>
        ) : null}
        {item.type === "zap" ? (
          <Txt className="text-[14.5px] leading-[22px]">
            <Txt round style={{ color: ACTION_COLORS.zap }} className="text-[17px]">
              ⚡ {formatNumber(item.sats ?? 0)} sats
            </Txt>
            {item.text ? ` 「${item.text}」` : ""}
          </Txt>
        ) : null}
        {item.type === "reply" || item.type === "mention" || item.type === "quote" || item.type === "keyword" || item.type === "post" || item.type === "reminder" || item.type === "collab" ? (
          <NoteContent event={body} numberOfLines={3} size="sm" />
        ) : null}
        {item.type !== "reply" && item.type !== "mention" && item.type !== "keyword" && item.type !== "post" && item.type !== "reminder" && item.type !== "collab" ? <TargetQuote id={item.targetId} /> : null}
        <CollabAlertActions item={item} />
        <ExtraAlertBody item={item} />
      </View>
    </RowPress>
    </Enter>
  );
});

/** 待っている「あとで知らせる」。押すと一覧（開く・取り消す） */
function PendingReminders() {
  const pending = usePendingReminders();
  if (pending.length === 0) return null;
  const open = () =>
    openSheet({
      title: t("あとで知らせる"),
      items: pending.map((r) => ({
        label: `${formatSendTime(r.at)}　${r.text || t("（本文なし）")}`,
        icon: "clock" as const,
        hint: untilText(r.at),
        onPress: () =>
          openSheet({
            title: formatSendTime(r.at),
            items: [
              { label: t("投稿を開く"), icon: "quote", onPress: () => router.push(`/thread/${r.id}`) },
              {
                label: t("取り消す"),
                icon: "close",
                tone: "hot",
                onPress: () => {
                  removeReminder(r.id);
                  toast(t("リマインダーを取り消しました"));
                },
              },
            ],
          }),
      })),
    });
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={t("あとで知らせる投稿 {n} 件。次は {time}", { n: pending.length, time: formatSendTime(pending[0].at) })}
      onPress={open}
      radius={14}
      className="mx-[12px] mb-[8px] flex-row items-center gap-[8px] rounded-[14px] bg-soft px-[12px] py-[9px]"
    >
      <Icon name="clock" size={15} tone="accent" />
      <Txt className="flex-1 text-[13px]" numberOfLines={1}>
        {t("あとで知らせる {n} 件・次は {time}", { n: pending.length, time: formatSendTime(pending[0].at) })}
      </Txt>
      <Icon name="chevron-right" size={14} tone="sub" />
    </RowPress>
  );
}

/** 通知を「今日・昨日・この 1 週間・それより前」に分ける（見出しの名前は出すところで t() を通す） */
function bucketOf(at: number, now: number): string {
  const start = new Date(now * 1000);
  start.setHours(0, 0, 0, 0);
  const today = start.getTime() / 1000;
  if (at >= today) return "今日"; // i18n-ignore
  if (at >= today - 86400) return "昨日"; // i18n-ignore
  if (at >= today - 6 * 86400) return "この 1 週間"; // i18n-ignore
  return "それより前"; // i18n-ignore
}

/** その日の 0 時（端末の時刻）。見出しを分けるのは日が変わったときだけでよい */
function dayStart(now: number): number {
  const d = new Date(now * 1000);
  d.setHours(0, 0, 0, 0);
  return d.getTime() / 1000;
}

/** 区切り線が見る、見出しの位置と、開いた時点の既読の位置 */
const SeparatorInfo = createContext<{ sections: Map<string, string>; seenAtOpen: number }>({ sections: new Map(), seenAtOpen: 0 });

/** 行の間の線（見出しの前には引かない）。一覧に渡す部品は変えない（その場で作ると、描くたびに線が全部作り直しになる） */
function AlertSeparator({ leadingItem, trailingItem }: { leadingItem?: AlertItem; trailingItem?: AlertItem }) {
  const { sections, seenAtOpen } = useContext(SeparatorInfo);
  if (trailingItem && sections.has(trailingItem.key)) return null;
  return <DashedLine inset={72} tinted={!!leadingItem && !!trailingItem && leadingItem.createdAt > seenAtOpen && trailingItem.createdAt > seenAtOpen} />;
}

/** 中身が同じなら前の配列のまま（安全の設定の見直しなどで作り直しても、一覧に新しいものとして渡さない） */
function useSameList<T>(next: T[]): T[] {
  const [kept, setKept] = useState(next);
  const same = kept === next || (kept.length === next.length && kept.every((x, i) => x === next[i]));
  if (!same) setKept(next);
  return same ? kept : next;
}

function SectionLabel({ label }: { label: string }) {
  return (
    <View className="flex-row items-center gap-[8px] px-[16px] pb-[4px] pt-[12px]">
      <Txt round tone="sub" className="text-[12px]">
        {t(label)}
      </Txt>
      <View className="h-px flex-1 bg-line" />
    </View>
  );
}

export default function AlertsScreen() {
  countRender("AlertsScreen");
  const items = useAlertsStore((s) => s.items);
  const lastSeen = useAlertsStore((s) => s.lastSeen);
  const ready = useAlertsStore((s) => s.ready);
  const catchingUp = useAlertsStore((s) => s.catchingUp === true);
  // はじめの読み込みがリレーの返事なしで時間切れになった（「まだありません」と言い切らない）
  const timedOut = useAlertsStore((s) => s.timedOut);
  const newCount = useNewAlertCount();
  // 安全の設定で「たたむ」にした知らない人の通知は、下の「見る」で出す
  const [showStrangers, setShowStrangers] = useState(false);
  const silence = useAlertSilencer({ showStrangers });
  const silenceWithStrangers = useAlertSilencer({ showStrangers: true });
  const strangerRuleNow = useStrangerRule();
  const followingOnly = usePrefs((s) => s.alertsFollowingOnly);
  const toggleFollowingOnly = useCallback(() => {
    const on = usePrefs.getState().alertsFollowingOnly;
    usePrefs.getState().setAlertsFollowingOnly(!on);
    toast(on ? t("すべての人からの通知を出します") : t("フォローしている人からの通知だけにしました（Zap は出します）"));
  }, []);
  const [filter, setFilter] = useState<Filter>("all");
  // 「言葉」の絞り込みは、キーワード通知を使っているときだけ出す
  const hasWords = usePrefs((s) => s.alertWords.length > 0);
  // 「投稿」の絞り込みは、投稿を知らせる人がいるときだけ出す
  const hasPostAlerts = usePrefs((s) => s.postAlerts.length > 0);
  const filters = useMemo(
    () => FILTERS.filter((f) => (f.id !== "keyword" || hasWords) && (f.id !== "post" || hasPostAlerts)),
    [hasWords, hasPostAlerts],
  );
  const { colors } = useTheme();
  const listRef = useRef<FlashListRef<AlertItem>>(null);
  // タブの押し直しで先頭へ：遠いときは近くまで一気に移ってからすべらせる（lib/glideTop.ts）
  const tabTopRef = useRef({ scrollToTop: () => glideToTop(listRef.current) });
  // 引っぱって更新したときだけくるくるを出す（開いた直後の読み込みでは出さない）
  const [pulled, setPulled] = useState(false);
  const refreshTintColor = useRefreshTint(colors.accent, colors.sub, pulled && !ready);
  useScrollToTop(tabTopRef);
  // パソコンの左のメニューで「通知」をもう一度押したら先頭へ
  useScrollTopSignal(() => glideToTop(listRef.current));
  // 開いた時点の既読位置で色分けし、見終わったら既読にする
  const [seenAtOpen, setSeenAtOpen] = useState(lastSeen);

  useFocusEffect(
    useCallback(() => {
      // 読んだ通知も確かめて出す（開くまでは後回しにしている。alerts.ts の wantAllAlerts）
      wantAllAlerts();
      setSeenAtOpen(useAlertsStore.getState().lastSeen);
      return () => markAlertsSeen();
    }, []),
  );

  // ref に渡すものは分けて受ける（まとめた入れものごと ref だと lint が読む）
  const { attach: attachChips, onLayout: onChipsLayout, measure: measureChip } = useChipScroll(filter);
  const filterIds = useMemo(() => filters.map((f) => f.id), [filters]);
  const swipe = tabNeighbors(filterIds, filter, setFilter);
  const filtered = useMemo(
    () =>
      Object.values(items)
        .filter((i) => !alertSilenced(i, silence))
        .filter((i) =>
          filter === "all" ? true : filter === "reply" ? i.type === "reply" || i.type === "mention" || i.type === "quote" || i.type === "collab" : i.type === filter,
        )
        .sort((a, b) => b.createdAt - a.createdAt),
    [items, filter, silence],
  );
  const list = useSameList(filtered);
  // 見ているあいだに届いた通知だけを動かす：画面が見えていて読み込み終わったときより新しいもの
  // （ほかのタブにいたあいだに届いたものは、戻ったときに動かさない。淡い地で新着とわかる）
  const focused = useIsFocused();
  const latest = useMemo(() => Object.values(items).reduce((m, i) => Math.max(m, i.createdAt), 0), [items]);
  const watching = focused && ready;
  const [gate, setGate] = useState(() => ({ watching, since: watchingSince(latest) }));
  if (gate.watching !== watching) setGate({ watching, since: watchingSince(latest) });
  const arrivalSince = gate.watching ? gate.since : Infinity;
  // たたんでいる知らない人の通知の数
  const foldedStrangers = useMemo(
    () =>
      strangerRuleNow !== "fold" || showStrangers
        ? 0
        : Object.values(items).filter((i) => alertSilenced(i, silence) && !alertSilenced(i, silenceWithStrangers)).length,
    [items, silence, silenceWithStrangers, strangerRuleNow, showStrangers],
  );

  // まとまりの最初の通知の上に、見出しを出す。見出しの位置が変わったときだけ作り直す
  // （作り直すと全部の行を描き直す。前は描くたびに作り直していた）
  const today = dayStart(useMinuteNow());
  const headsKey = useMemo(() => {
    const out: string[] = [];
    let last = "";
    for (const i of list) {
      const b = bucketOf(i.createdAt, today);
      if (b !== last) out.push(`${i.key}\t${b}`);
      last = b;
    }
    return out.join("\n");
  }, [list, today]);
  const sections = useMemo(() => new Map(headsKey ? headsKey.split("\n").map((x) => x.split("\t") as [string, string]) : []), [headsKey]);
  const separatorInfo = useMemo(() => ({ sections, seenAtOpen }), [sections, seenAtOpen]);
  const renderItem = useCallback(
    ({ item }: { item: AlertItem }) => (
      <>
        {sections.has(item.key) ? <SectionLabel label={sections.get(item.key)!} /> : null}
        <AlertRow item={item} unread={item.createdAt > seenAtOpen} />
      </>
    ),
    [sections, seenAtOpen],
  );

  return (
    <View className="flex-1">
      <Window title={newCount > 0 ? t("通知（新着 {n}）", { n: newCount }) : t("通知")}>
        <FadeEdge>
          <ScrollView
            ref={attachChips}
            onLayout={onChipsLayout}
            scrollsToTop={false}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 10 }}
          >
            {filters.map((f) => (
              <View key={f.id} onLayout={measureChip(f.id)}>
                <Button
                  label={t(f.label)}
                  icon={f.icon}
                  size="sm"
                  variant={filter === f.id ? "selected" : "outline"}
                  accessibilityState={{ selected: filter === f.id }}
                  // 高さ 30 の札なので、押す場所を上下に広げる
                  hitSlop={CHIP_SLOP}
                  onPress={() => {
                    if (filter !== f.id) feedback.tap();
                    setFilter(f.id);
                  }}
                />
              </View>
            ))}
            <View className="mx-[2px] my-[6px] w-px bg-line" />
            {/* X の「フォローしている人から」：知らない人の反応・返信を出さない（Zap は残す） */}
            <Button
              label={t("フォロー中だけ")}
              icon="users"
              size="sm"
              variant={followingOnly ? "selected" : "outline"}
              accessibilityLabel={followingOnly ? t("フォローしている人からの通知だけを出しています。押すと全部出す") : t("フォローしている人からの通知だけにする")}
              accessibilityState={{ selected: followingOnly }}
              hitSlop={CHIP_SLOP}
              onPress={toggleFollowingOnly}
            />
          </ScrollView>
        </FadeEdge>
        <PendingReminders />
        {/* 「フォロー中だけ」の札は列の最後で画面の外になる。オンのあいだは、見えるところに帯で知らせる */}
        {followingOnly ? (
          <RowPress
            accessibilityRole="button"
            accessibilityLabel={t("フォロー中だけをやめて全部出す")}
            onPress={toggleFollowingOnly}
            radius={14}
            className="mx-[12px] mb-[8px] flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[9px]"
          >
            <Icon name="users" size={14} tone="sub" />
            <Txt tone="sub" className="flex-1 text-[12.5px] font-bold" numberOfLines={2}>
              {t("フォローしている人からの通知だけを出しています")}
            </Txt>
            <Txt tone="accent" className="text-[12.5px] font-bold">
              {t("全部出す")}
            </Txt>
          </RowPress>
        ) : null}
        <DashedLine />
        {/* 一覧を横にはらうと、となりの種類（すべて・いいね・返信…）へ */}
        <FeedSwipe enabled motionKey={filter} {...swipe}>
        <View className="flex-1">
          <ListGuard>
            <ArrivalSince.Provider value={arrivalSince}>
            <SeparatorInfo.Provider value={separatorInfo}>
            <FlashList
              maxItemsInRecyclePool={RECYCLE_POOL}
              ref={listRef}
              data={list}
              maintainVisibleContentPosition={{ disabled: true }}
              refreshControl={
                <RefreshControl
                  refreshing={pulled && !ready}
                  onRefresh={() => {
                    feedback.refresh();
                    setPulled(true);
                    refreshAlerts();
                    // 読み終わったら（または 10 秒たったら）印を戻す。戻さないと、裏から戻ったときの読み直しでもくるくるが出る。
                    // リレーが応えないまま時間切れになったときは、そのことを知らせる
                    let unsubscribe = () => {};
                    const failed = () => toast(t("通知を読み込めませんでした（リレーにつながっていないかもしれません）"), "error");
                    const timer = setTimeout(() => {
                      done();
                      failed();
                    }, 10_000);
                    const done = () => {
                      unsubscribe();
                      clearTimeout(timer);
                      setPulled(false);
                    };
                    unsubscribe = useAlertsStore.subscribe((st) => {
                      if (!st.ready) return;
                      done();
                      if (st.timedOut) failed();
                    });
                    if (useAlertsStore.getState().ready) done();
                  }}
                  tintColor={refreshTintColor}
                />
              }
              keyExtractor={alertKey}
              extraData={sections}
              renderItem={renderItem}
              ItemSeparatorComponent={AlertSeparator}
              ListFooterComponent={
                foldedStrangers > 0 || showStrangers ? (
                  <RowPress
                    accessibilityRole="button"
                    accessibilityLabel={showStrangers ? t("知らない人の通知をたたむ") : t("知らない人からの通知 {n} 件を見る", { n: foldedStrangers })}
                    onPress={() => {
                      feedback.tap();
                      setShowStrangers(!showStrangers);
                    }}
                    radius={14}
                    className="m-[12px] flex-row items-center gap-[10px] rounded-[14px] bg-chip px-[14px] py-[11px]"
                  >
                    <Icon name="shield" size={16} tone="sub" />
                    <Txt tone="sub" className="flex-1 text-[12.5px] font-bold">
                      {showStrangers ? t("知らない人の通知も出しています") : t("知らない人からの通知 {n} 件をたたんでいます", { n: foldedStrangers })}
                    </Txt>
                    <Txt tone="accent" className="text-[12.5px] font-bold">
                      {showStrangers ? t("たたむ") : t("見る")}
                    </Txt>
                  </RowPress>
                ) : null
              }
              ListEmptyComponent={
                !ready || catchingUp ? (
                  <SkeletonRows count={6} />
                ) : (
                  // つながっているかは小さな部品だけが見る（画面ごと読むと、接続の出入りのたびに通知の画面を全部描き直していた）
                  <OfflineGate>
                  {timedOut ? (
                  // 見出しに「通知」が入ると、のろしくんが「まだ来てないよ」と言うので場面を決めておく
                  <EmptyState
                    scene="loading"
                    title={t("通知を読み込めませんでした")}
                    body={t("リレーから返事がありませんでした。もう一度ためしてください")}
                    action={{ label: t("もう一度読み込む"), icon: "repost", onPress: () => refreshAlerts() }}
                  />
                ) : (
                  <EmptyState
                    title={
                      followingOnly && filter !== "keyword" && filter !== "post" && filter !== "zap"
                        ? t("条件に合う通知がありません")
                        : filter === "all"
                          ? t("通知はまだありません")
                          : t("この種類の通知はまだありません")
                    }
                    body={
                      filter === "keyword"
                        ? t("設定の「キーワード通知」の言葉を含む投稿が上がると、ここに出ます")
                        : filter === "post"
                          ? t("プロフィールの「⋯」→「投稿したら知らせる」にした人が投稿すると、ここに出ます")
                          : filter === "like"
                            ? t("投稿にリアクションが付くと、ここに出ます")
                            : filter === "zap"
                              ? t("Zap を受け取ると、ここに出ます")
                              : filter === "reply"
                                ? t("返信・メンション・引用が届くと、ここに出ます")
                                : t("いいね・返信・リポスト・Zap が届くと、ここに並びます。まずは人をフォローしたり投稿したりすると、反応が届きやすくなります")
                    }
                    action={
                      filter === "keyword"
                        ? { label: t("設定で言葉を足す"), icon: "gear", onPress: () => router.push({ pathname: "/settings", params: { section: "keyword" } }) }
                        : followingOnly && filter !== "post" && filter !== "zap"
                          ? { label: t("全部出す"), icon: "users", onPress: toggleFollowingOnly }
                          : filter === "all"
                            ? { label: t("人をさがす"), icon: "search", onPress: () => router.push("/discover") }
                            : undefined
                    }
                  />
                  )}
                  </OfflineGate>
                )
              }
            />
            </SeparatorInfo.Provider>
            </ArrivalSince.Provider>
          </ListGuard>
          <RefreshSmoke refreshing={pulled && !ready} />
        </View>
        </FeedSwipe>
      </Window>
    </View>
  );
}

