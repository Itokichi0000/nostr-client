import { getReplyTag, NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { useMemo } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { NoteRow } from "@/components/note/NoteRow";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useNow } from "@/lib/clock";
import { hashList } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { useMuteFilter } from "@/nostr/mute";
import { useStatsStore, type NoteStats } from "@/nostr/stats";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useTheme } from "@/theme/ThemeProvider";

const DAY = 24 * 60 * 60;
const TOP = 10;

/** 盛り上がりの点。Zap は額が大きくても点が伸びすぎないように平方根にする */
export function heat(s: NoteStats | undefined): number {
  if (!s) return 0;
  return s.likes + s.reposts * 2 + s.replies + Math.sqrt(s.zapSats) / 3;
}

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

/** 今日のハイライト：フォローの人のこの 24 時間の投稿を、反応の多い順に 10 件 */
export default function HighlightsScreen() {
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const authors = useMemo(() => [...new Set([...(me ? [me] : []), ...follows])].sort(), [me, follows]);
  const feed = useNoteFeed(
    authors.length > 0 ? { kinds: [NDKKind.Text], authors } : null,
    `highlights:${me ?? ""}`,
    undefined,
    { paged: false, limit: 500, revision: hashList(authors) },
  );
  const byId = useStatsStore((s) => s.byId);
  const now = useNow();
  const visible = useMuteFilter();
  const top = useMemo(
    () =>
      feed.events
        .filter((e) => (e.created_at ?? 0) >= now - DAY && isRoot(e) && visible(e))
        .map((e) => ({ event: e, score: heat(byId[e.id]) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, TOP),
    [feed.events, byId, now, visible],
  );

  return (
    <ScreenFrame>
      <Window title="今日のハイライト" onClose={goBack}>
        <ScrollView
          refreshControl={
            <RefreshControl
              refreshing={feed.refreshing}
              onRefresh={feed.refresh}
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
            <EmptyState title="今日はまだ静かです" body="フォローの人の投稿に反応が集まると、ここに並びます" />
          ) : (
            top.map(({ event }, i) => (
              <View key={event.id}>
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
              </View>
            ))
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
