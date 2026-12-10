// 今日のハイライト：フォローの人のこの 24 時間の投稿を、反応の多い順に 10 件。
// ホームのタブ（フィードの「ハイライト」）と、パソコンの左のメニューから開く画面（app/highlights.tsx）で使う。
// ホームの「人気」も同じ並べ方（大きなリレーの最近の投稿から。mode="popular"）
import { getReplyTag, NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

import { DashedLine } from "@/components/DashedLine";
import { Enter } from "@/components/Enter";
import { staggerDelay } from "@/components/motionTokens";
import { Icon } from "@/components/icons/Icon";
import { NoteRow } from "@/components/note/NoteRow";
import { PostFrame } from "@/components/note/PostFrame";
import { NoRelayState } from "@/components/NoteList";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { useAnyRelayConnected } from "@/hooks/useRelayCount";
import { t, useLang } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { hashList } from "@/lib/format";
import { detectLang } from "@/lib/langDetect";
import { useAccount } from "@/nostr/account";
import { useMuteFilter } from "@/nostr/mute";
import { heat, useStatsStore } from "@/nostr/stats";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { useTheme } from "@/theme/ThemeProvider";
import { usePostLook } from "@/theme/usePostLook";

const DAY = 24 * 60 * 60;
const TOP = 10;
/** 上位を出す前に確かめる数（偽物で減っても TOP 件出せるように少し多めに） */
const TOP_CHECK = 14;
/** さかのぼって読む数（この中から反応の多いものを選ぶ） */
export const HIGHLIGHTS_LIMIT = 500;
/** 人気：1 つのリレーから読む数（大きなリレー 6 つから読むので、ハイライトより少なく） */
const POPULAR_LIMIT = 100;

/** この 24 時間の下限（秒） */
const daySince = () => Math.floor(Date.now() / 1000) - DAY;

/** ほかの人への返信はハイライトに出さない（自分への返信＝連投は残す） */
const isRoot = (e: NDKEvent) => {
  if (!getReplyTag(e)) return true;
  return e.tags.filter((t) => t[0] === "p" && t[1]).every((t) => t[1] === e.pubkey);
};

function RankBadge({ rank }: { rank: number }) {
  const { colors } = useTheme();
  const podium = rank <= 3;
  return (
    <View
      className="h-[26px] min-w-[26px] items-center justify-center rounded-full px-[6px]"
      style={{ backgroundColor: podium ? colors.accent : colors.chip }}
    >
      <Txt round className="text-[13px] font-extrabold" style={{ color: podium ? colors.page : colors.sub }}>
        {rank}
      </Txt>
    </View>
  );
}

/** 自分とフォローの人の、さかのぼって読む投稿（ハイライトの元） */
export function useHighlightsFeed(enabled = true): NoteFeed {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const authors = useMemo(() => [...new Set([...(me ? [me] : []), ...follows])].sort(), [me, follows]);
  // 出すのはこの 24 時間の投稿だけなので、それより前は聞かない（前は 1 つのリレーから 500 件を、何日分でも受け取っていた）。
  // 下限は読み始めるときに決める（時計を読むと、ホームが 1 分ごとに描き直される）。読み始めたあとは聞き直さない
  const since = useMemo(() => (enabled ? daySince() : 0), [enabled]);
  return useNoteFeed(
    enabled && authors.length > 0 ? { kinds: [NDKKind.Text], authors, since } : null,
    // 使わないあいだは別の key（同じ key のまま null から条件に替わっても、読み始めない）
    enabled ? `highlights:${me ?? ""}` : "highlights:off",
    undefined,
    // 500 件を読んでも、出すのは上位の 10 件だけ。届いたものを全部は確かめず、出す分だけを確かめる（verifyShown.ts）
    { paged: false, limit: HIGHLIGHTS_LIMIT, revision: hashList(authors), verifyOnShow: true },
  );
}

/** 人気：大きなリレーの最近の投稿（だれのものでも） */
export function usePopularFeed(enabled: boolean, relays: string[]): NoteFeed {
  return useNoteFeed(
    enabled ? { kinds: [NDKKind.Text] } : null,
    enabled ? "popular" : "popular:off",
    relays,
    // 出すのは上位の 10 件だけ。届いたものを全部は確かめず、出す分だけを確かめる
    { paged: false, limit: POPULAR_LIMIT, verifyOnShow: true },
  );
}

/** 人気の言葉の絞り込み：すべて・画面の言葉だけ */
function LangChoice({ mine, onChange }: { mine: boolean; onChange: (mine: boolean) => void }) {
  const lang = useLang();
  const choices: { mine: boolean; label: string }[] = [
    { mine: false, label: t("すべての言葉") },
    // 言葉の名前は、その言葉のまま出す
    { mine: true, label: lang === "en" ? "English" : "日本語" }, // i18n-ignore
  ];
  return (
    <View className="flex-row gap-[6px] px-[16px] pb-[10px]">
      {choices.map((c) => {
        const on = c.mine === mine;
        return (
          <Pressable
            key={c.label}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            aria-checked={on}
            accessibilityLabel={t("言葉：{name}", { name: c.label })}
            onPress={() => {
              if (!on) feedback.tap();
              onChange(c.mine);
            }}
            className={`h-[30px] items-center justify-center rounded-full px-[12px] ${on ? "bg-accent" : "bg-chip"}`}
          >
            <Txt tone={on ? "panel" : "sub"} className="text-[12.5px] font-bold">
              {c.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 何も並ばないとき：静かです／つながっていません。リレーのつながりはここだけが見る（一覧ごと読むと、接続の出入りのたびに描き直していた） */
function QuietOrOffline({ waited, popular, refresh }: { waited: boolean; popular: boolean; refresh: () => void }) {
  // 1 つもつながっていないときは「静かです」と言わず、つなぎ直す入り口を出す
  const online = useAnyRelayConnected();
  return (
    <Enter key={online ? "empty" : "offline"} playKey={waited ? (online ? "empty" : "offline") : null} kind="fade">
      {!online ? (
        <NoRelayState />
      ) : (
        <EmptyState
          title={popular ? t("まだ反応の多い投稿がありません") : t("今日はまだ静かです")}
          body={popular ? t("最近の投稿に反応が集まると、ここに並びます") : t("フォローの人の投稿に反応が集まると、ここに並びます")}
          action={{ label: t("もう一度"), icon: "repost", onPress: refresh }}
        />
      )}
    </Enter>
  );
}

export function HighlightsList({
  feed,
  mode = "highlights",
  onScrolled,
}: {
  feed: NoteFeed;
  mode?: "highlights" | "popular";
  /** すべらせた位置（ホームが Kemuri の列をたたむ・投稿のボタンを沈めるのに使う） */
  onScrolled?: (y: number) => void;
}) {
  const { colors } = useTheme();
  // 投稿の並べ方（カード・区切り線のリスト）は、ホームのほかのタブと同じ形に
  const { frame } = usePostLook();
  const lang = useLang();
  const now = useMinuteNow();
  const visible = useMuteFilter();
  const popular = mode === "popular";
  const [onlyMine, setOnlyMine] = useState(false);
  const candidates = useMemo(
    () =>
      feed.events.filter(
        (e) => (e.created_at ?? 0) >= now - DAY && isRoot(e) && visible(e) && (!popular || !onlyMine || detectLang(e.content, e.tags) === lang),
      ),
    [feed.events, now, visible, popular, onlyMine, lang],
  );
  // 反応が届くたびに（1 秒に何度も）並びを作り直して描き直すと重いので、上位の id が変わったときだけ描き直す（右の列と同じ形）
  const key = useStatsStore((s) =>
    candidates
      .map((e) => ({ id: e.id, score: heat(s.byId[e.id]) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, TOP_CHECK)
      .map((x) => x.id)
      .join(","),
  );
  const ranked = useMemo(() => {
    if (!key) return [];
    const byId = new Map(candidates.map((e) => [e.id, e]));
    return key.split(",").map((id) => byId.get(id)).filter((e): e is NDKEvent => !!e);
  }, [key, candidates]);
  // 届いた投稿は出すときに確かめる一覧なので、上位のものだけを確かめてから出す
  const checked = useVerifiedOnly(ranked);
  const top = useMemo(() => checked.slice(0, TOP).map((event) => ({ event })), [checked]);
  // 開いたときは読み込み中だった（影を出していた）なら、並んだ投稿を上から順にふわっと浮かべる（影から中身へ）。
  // はじめから並べられたときは動かさない。あとから上位に入った投稿は、入ったときに 1 回だけ浮かぶ
  const [waited] = useState(() => top.length === 0);
  // 順に出す遅れは、はじめて並んだときの順で決めて変えない（反応が届いて並びが替わっても、動きの途中でずらさない）
  const [firstTop, setFirstTop] = useState<string[] | null>(null);
  if (waited && firstTop === null && top.length > 0) setFirstTop(top.map((t) => t.event.id));

  return (
    <ScrollView
      style={{ backgroundColor: frame === "flat" ? colors.panel : colors.page }}
      onScroll={
        onScrolled
          ? (e: NativeSyntheticEvent<NativeScrollEvent>) => {
              // 隠れているあいだ（高さ 0）に届く「位置 0」は知らせない
              if (e.nativeEvent.layoutMeasurement.height > 0) onScrolled(e.nativeEvent.contentOffset.y);
            }
          : undefined
      }
      scrollEventThrottle={32}
      refreshControl={
        <RefreshControl
          refreshing={feed.refreshing}
          onRefresh={() => {
            feedback.refresh();
            feed.refresh();
          }}
          tintColor={colors.accent}
          colors={[colors.accent]}
          progressBackgroundColor={colors.panel}
        />
      }
    >
      <View className="flex-row items-center gap-[8px] px-[16px] pb-[10px] pt-[12px]">
        <Icon name="flame" size={16} tone="accent" />
        <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
          {popular
            ? t("大きなリレーに最近流れたのろしのうち、いいね・リポスト・返信・Zap が多かったもの")
            : t("フォローの人がこの 24 時間に上げたのろしのうち、いいね・リポスト・返信・Zap が多かったもの")}
        </Txt>
      </View>
      {popular ? <LangChoice mine={onlyMine} onChange={setOnlyMine} /> : null}
      <DashedLine />
      {!feed.eose && top.length === 0 ? (
        <SkeletonRows />
      ) : top.length === 0 ? (
        <QuietOrOffline waited={waited} popular={popular} refresh={feed.refresh} />
      ) : (
        top.map(({ event }, i) => (
          <Enter key={event.id} playKey={waited ? event.id : null} delay={firstTop ? staggerDelay(Math.max(0, firstTop.indexOf(event.id))) : 0}>
            {/* 枠は一覧（NoteList）と同じものを通す。区切りは枠に任せる（リストは下線、カードはすき間） */}
            <PostFrame frame={frame} pubkey={event.pubkey}>
              <View className="flex-row items-center gap-[8px] px-[14px] pt-[10px]">
                <RankBadge rank={i + 1} />
                {i === 0 ? (
                  <Txt round tone="accent" className="text-[12px] font-bold">
                    {popular ? t("いまいちばんの狼煙") : t("きょういちばんの狼煙")}
                  </Txt>
                ) : null}
              </View>
              <NoteRow event={event} />
            </PostFrame>
          </Enter>
        ))
      )}
    </ScrollView>
  );
}
