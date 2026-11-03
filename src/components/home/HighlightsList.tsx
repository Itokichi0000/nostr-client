// 今日のハイライト：フォローの人のこの 24 時間の投稿を、反応の多い順に 10 件。
// ホームのタブ（フィードの「ハイライト」）と、パソコンの左のメニューから開く画面（app/highlights.tsx）で使う
import { getReplyTag, NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { useMemo, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import { DashedLine } from "@/components/DashedLine";
import { Enter } from "@/components/Enter";
import { staggerDelay } from "@/components/motionTokens";
import { Icon } from "@/components/icons/Icon";
import { NoteRow } from "@/components/note/NoteRow";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { useMinuteNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { hashList } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { useMuteFilter } from "@/nostr/mute";
import { heat, useStatsStore } from "@/nostr/stats";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { useTheme } from "@/theme/ThemeProvider";

const DAY = 24 * 60 * 60;
const TOP = 10;
/** 上位を出す前に確かめる数（偽物で減っても TOP 件出せるように少し多めに） */
const TOP_CHECK = 14;
/** さかのぼって読む数（この中から反応の多いものを選ぶ） */
export const HIGHLIGHTS_LIMIT = 500;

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
  return useNoteFeed(
    enabled && authors.length > 0 ? { kinds: [NDKKind.Text], authors } : null,
    // 使わないあいだは別の key（同じ key のまま null から条件に替わっても、読み始めない）
    enabled ? `highlights:${me ?? ""}` : "highlights:off",
    undefined,
    // 500 件を読んでも、出すのは上位の 10 件だけ。届いたものを全部は確かめず、出す分だけを確かめる（verifyShown.ts）
    { paged: false, limit: HIGHLIGHTS_LIMIT, revision: hashList(authors), verifyOnShow: true },
  );
}

export function HighlightsList({ feed }: { feed: NoteFeed }) {
  const { colors } = useTheme();
  const now = useMinuteNow();
  const visible = useMuteFilter();
  const candidates = useMemo(() => feed.events.filter((e) => (e.created_at ?? 0) >= now - DAY && isRoot(e) && visible(e)), [feed.events, now, visible]);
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
          フォローの人がこの 24 時間に上げたのろしのうち、いいね・リポスト・返信・Zap が多かったもの
        </Txt>
      </View>
      <DashedLine />
      {!feed.eose && top.length === 0 ? (
        <SkeletonRows />
      ) : top.length === 0 ? (
        <Enter playKey={waited ? "empty" : null} kind="fade">
          <EmptyState title="今日はまだ静かです" body="フォローの人の投稿に反応が集まると、ここに並びます" />
        </Enter>
      ) : (
        top.map(({ event }, i) => (
          <Enter key={event.id} playKey={waited ? event.id : null} delay={firstTop ? staggerDelay(Math.max(0, firstTop.indexOf(event.id))) : 0}>
            {i > 0 ? <DashedLine /> : null}
            <View className="flex-row items-center gap-[8px] px-[14px] pt-[10px]">
              <RankBadge rank={i + 1} />
              {i === 0 ? (
                <Txt round tone="accent" className="text-[12px] font-bold">
                  きょういちばんの狼煙
                </Txt>
              ) : null}
            </View>
            <NoteRow event={event} />
          </Enter>
        ))
      )}
    </ScrollView>
  );
}
