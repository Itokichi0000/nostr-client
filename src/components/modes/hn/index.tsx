// Hacker News モード（modeHN）：番号つきの 1 行の一覧。タイトル＝本文の 1 行目、点＝反応（いいね・リアクション・リポスト）＋Zap、
// 書いた人・時刻・返信の数。並びは点と新しさ（modesMath.ts の hnOrder）。押すとスレッド
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useMemo } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { relativeTime } from "@/lib/format";
import { registerViewMode, type ViewModeProps } from "../registry";
import { useLiveFeed } from "../modes2Feed";
import { modeText, openThread, useModeNotes, useModeStats, useName } from "../modeFeed";
import { firstLine, hasMoreLines, hnOrder, hnPoints } from "../modesMath";

type Row = { event: NDKEvent; rank: number; points: number; replies: number };

const HnRow = memo(function HnRow({ row }: { row: Row }) {
  const name = useName(row.event.pubkey);
  const text = modeText(row.event);
  const title = firstLine(text, 90) || t("（写真・リンクだけの投稿）");
  const more = hasMoreLines(text);
  return (
    <Pressable
      testID="mode-hn-row"
      accessibilityRole="link"
      accessibilityLabel={t("{rank}. {title}（{points} 点・{name}）", { rank: row.rank, title, points: row.points, name })}
      onPress={() => openThread(row.event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="flex-row gap-[8px] px-[12px] py-[8px]"
    >
      <Txt tone="sub" className="w-[30px] text-right text-[14px] leading-[20px]">
        {row.rank}.
      </Txt>
      <View className="min-w-0 flex-1 gap-[2px]">
        <Txt numberOfLines={2} className="text-[15px] leading-[20px]">
          <Txt tone="accent" inherit>▲ </Txt>
          {title}
          {more ? <Txt tone="sub" inherit>{t(" （続き）")}</Txt> : null}
        </Txt>
        <Txt tone="sub" numberOfLines={1} className="text-[12px]">
          {t("{points} 点 · {name} · {time} · 返信 {replies}", { points: row.points, name, time: relativeTime(row.event.created_at), replies: row.replies })}
        </Txt>
      </View>
    </Pressable>
  );
});

function HnMode({ feed }: ViewModeProps) {
  // 開いているあいだも新着を入れる（タイムラインは外れるときに feed を止めるので、そのままだと新着が溜まるだけだった）
  useLiveFeed(feed);
  const now = useMinuteNow();
  const { shown, more } = useModeNotes(feed, { step: 30 });
  const ids = useMemo(() => shown.map((e) => e.id), [shown]);
  const stats = useModeStats(feed, ids);
  const rows = useMemo<Row[]>(() => {
    const byId = new Map(shown.map((e) => [e.id, e]));
    const pts = shown.map((e) => ({ id: e.id, points: hnPoints(stats[e.id]), createdAt: e.created_at ?? 0 }));
    const point = new Map(pts.map((p) => [p.id, p.points]));
    return hnOrder(pts, now).map((id, i) => ({ event: byId.get(id)!, rank: i + 1, points: point.get(id) ?? 0, replies: stats[id]?.replies ?? 0 }));
  }, [shown, stats, now]);
  return (
    <FlatList
      testID="mode-hn"
      data={rows}
      keyExtractor={(r) => r.event.id}
      renderItem={({ item }) => <HnRow row={item} />}
      ItemSeparatorComponent={Separator}
      contentContainerStyle={{ paddingBottom: 100 }}
      onEndReached={more}
      onEndReachedThreshold={1.5}
      ListEmptyComponent={feed.eose ? <EmptyState title={t("投稿がありません")} /> : <View className="p-[16px]"><Loading /></View>}
    />
  );
}

function Separator() {
  return <View className="mx-[12px] h-px bg-line" />;
}

registerViewMode({ id: "hn", label: "Hacker News モード", icon: "trending", play: "modeHN", Component: HnMode }); // i18n-ignore
