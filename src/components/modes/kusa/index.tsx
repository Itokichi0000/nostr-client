// 草モード（modeKusa）：日ごとの投稿の数を、GitHub の草のようなマス目に（列が週、上が日曜。右の列が今週）。
// 数えるのは「このフィード」（手元の投稿。開いているあいだは feed を止め、1 週間前までさかのぼる）か「自分」（のろしの記録と同じ useDiary）。
// 日を押すと、その日の投稿の一覧（このフィードは手元の投稿から、自分はその日の分を 1 回読む）。押すとスレッド
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useMemo, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { BodyText, Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { setPlayOpt, usePlayOpt } from "@/lib/play/opts";
import { useAccount } from "@/nostr/account";
import { useDiary } from "@/nostr/diary";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { useTheme } from "@/theme/ThemeProvider";
import { registerViewMode, type ViewModeProps } from "../registry";
import { isPlainNote, modeText, openThread, useModeFilter, useName } from "../modeFeed";
import { useDayPosts, useDigFeed } from "../modes2Feed";
import { countByDay, hhmm, kusaGrid, localDayKey, type KusaCell } from "../modes2Math";

/** 草の色（GitHub と同じ緑。絵の色なので着せ替えの色にしない） */
const GRASS = ["", "#9be9a8", "#40c463", "#30a14e", "#216e39"] as const;
/** のろしの記録（プロフィールの名刺）と同じ期間にして、同じ読み込みを使い回す */
const DIARY_DAYS = 140;
const DIARY_PAGES = 3;
const DAY_MAX = 60;
const CELL = 13;
const GAP = 3;

type Source = "feed" | "me";

const dayLabel = (key: string) => {
  const [, mo, d] = key.split("-");
  return `${Number(mo)}/${Number(d)}`;
};

const Cell = memo(function Cell({ cell, selected, onPress }: { cell: KusaCell; selected: boolean; onPress: (key: string) => void }) {
  const { colors } = useTheme();
  if (cell.future) return <View style={{ width: CELL, height: CELL }} />;
  return (
    <Pressable
      testID="mode-kusa-day"
      accessibilityRole="button"
      accessibilityLabel={t("{date}：{n} 投稿", { date: dayLabel(cell.key), n: cell.n })}
      accessibilityState={{ selected }}
      onPress={() => onPress(cell.key)}
      hitSlop={1}
      style={{
        width: CELL,
        height: CELL,
        borderRadius: 3,
        backgroundColor: cell.level === 0 ? colors.chip : GRASS[cell.level],
        borderWidth: selected ? 2 : 0,
        borderColor: colors.fg,
      }}
    />
  );
});

const DayRow = memo(function DayRow({ event }: { event: NDKEvent }) {
  const name = useName(event.pubkey);
  return (
    <Pressable
      testID="mode-kusa-post"
      accessibilityRole="link"
      accessibilityLabel={t("{name}：{time}。押すと投稿へ", { name, time: hhmm(event.created_at ?? 0) })}
      onPress={() => openThread(event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="gap-[2px] border-b border-line px-[14px] py-[10px]"
    >
      <Txt tone="sub" numberOfLines={1} className="text-[11px]">
        {`${hhmm(event.created_at ?? 0)} · ${name}`}
      </Txt>
      <BodyText size="sm" numberOfLines={4}>
        {modeText(event)}
      </BodyText>
    </Pressable>
  );
});

/** このフィードのその日の投稿（手元の投稿から。出す分だけ確かめる） */
function FeedDay({ events }: { events: NDKEvent[] }) {
  const shown = useVerifiedOnly(events);
  if (shown.length === 0) return <EmptyState title={t("この日の投稿はありません")} />;
  return (
    <>
      {shown.map((e) => (
        <DayRow key={e.id} event={e} />
      ))}
    </>
  );
}

function MyDay({ me, day }: { me: string; day: string }) {
  const { events, loading } = useDayPosts(me, day);
  if (loading) return <View className="p-[16px]"><Loading /></View>;
  if (events.length === 0) return <EmptyState title={t("この日の投稿はありません")} />;
  return (
    <>
      {events.map((e) => (
        <DayRow key={e.id} event={e} />
      ))}
    </>
  );
}

type Counted = { counts: ReadonlyMap<string, number>; loading: boolean; notes?: NDKEvent[] };

/** このフィード：手元の投稿を数える（1 週間前までさかのぼる。開いているあいだは feed を止める） */
function FeedKusa({ feed, me }: { feed: ViewModeProps["feed"]; me: string | null }) {
  const now = useMinuteNow();
  const keep = useModeFilter();
  const digging = useDigFeed(feed, now - 7 * 86400, 4);
  const notes = useMemo(() => feed.events.filter((e) => isPlainNote(e) && keep(e)), [feed.events, keep]);
  const counts = useMemo(() => countByDay(notes.map((e) => e.created_at ?? 0)), [notes]);
  return <KusaView source="feed" me={me} counted={{ counts, loading: digging && notes.length === 0, notes }} feed={feed} />;
}

/** 自分：のろしの記録と同じ数え方（useDiary） */
function MeKusa({ feed, me }: { feed: ViewModeProps["feed"]; me: string }) {
  const diary = useDiary(me, DIARY_DAYS, DIARY_PAGES);
  return <KusaView source="me" me={me} counted={{ counts: diary.counts, loading: diary.loading }} feed={feed} />;
}

function KusaMode({ feed }: ViewModeProps) {
  const me = useAccount((s) => s.pubkey);
  const savedSource = usePlayOpt<string>("modeKusa", "source", "feed");
  return savedSource === "me" && me ? <MeKusa feed={feed} me={me} /> : <FeedKusa feed={feed} me={me} />;
}

function KusaView({ source, me, counted, feed }: { source: Source; me: string | null; counted: Counted; feed: ViewModeProps["feed"] }) {
  const { colors } = useTheme();
  const now = useMinuteNow();
  const { width } = useWindowDimensions();
  const weeks = Math.max(8, Math.min(width >= 700 ? 30 : 20, Math.floor((Math.min(width, 900) - 40) / (CELL + GAP))));
  const [day, setDay] = useState<string | null>(null);
  const { counts, loading, notes } = counted;
  const grid = useMemo(() => kusaGrid(counts, now, weeks), [counts, now, weeks]);
  const total = useMemo(() => grid.reduce((n, col) => n + col.reduce((m, c) => m + c.n, 0), 0), [grid]);
  const dayEvents = useMemo(() => (day && notes ? notes.filter((e) => localDayKey(e.created_at ?? 0) === day).slice(0, DAY_MAX) : []), [day, notes]);
  const pickSource = (s: Source) => {
    feedback.tap();
    setPlayOpt("modeKusa", "source", s);
  };
  const pickDay = (key: string) => {
    feedback.tap();
    setDay((d) => (d === key ? null : key));
  };
  return (
    <ScrollView testID="mode-kusa" contentContainerStyle={{ paddingBottom: 110 }}>
      <View className="flex-row gap-[6px] px-[12px] pt-[10px]" accessibilityRole="radiogroup" accessibilityLabel={t("数える投稿")}>
        {(["feed", "me"] as const).map((s) => {
          const selected = s === source;
          if (s === "me" && !me) return null;
          return (
            <Pressable
              key={s}
              accessibilityRole="radio"
              accessibilityLabel={t("数える投稿：{name}", { name: s === "feed" ? t("このフィード") : t("自分") })}
              accessibilityState={{ checked: selected }}
              aria-checked={selected}
              onPress={() => pickSource(s)}
              className={`h-[30px] justify-center rounded-full px-[12px] ${selected ? "bg-accent" : "bg-chip"}`}
            >
              <Txt round tone={selected ? "panel" : "sub"} className="text-[12px]">
                {s === "feed" ? t("このフィード") : t("自分")}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      <View className="gap-[8px] px-[12px] pt-[12px]">
        <Txt round className="text-[14px]">
          {source === "me" ? t("自分の草（{n} 投稿）", { n: total }) : t("このフィードの草（{n} 投稿）", { n: total })}
        </Txt>
        <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }}>
          <View testID="mode-kusa-grid" style={{ flexDirection: "row", gap: GAP }}>
            {grid.map((col, i) => (
              <View key={i} style={{ gap: GAP }}>
                {col.map((c) => (
                  <Cell key={c.key} cell={c} selected={c.key === day} onPress={pickDay} />
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
        <View className="flex-row items-center gap-[4px]">
          <Txt tone="sub" className="text-[10px]">
            {t("少ない")}
          </Txt>
          {[0, 1, 2, 3, 4].map((lv) => (
            <View key={lv} style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: lv === 0 ? colors.chip : GRASS[lv] }} />
          ))}
          <Txt tone="sub" className="text-[10px]">
            {t("多い")}
          </Txt>
          {loading ? <Loading className="ml-[8px]" label={t("数えています")} /> : null}
        </View>
        {source === "feed" ? (
          <Txt tone="sub" className="text-[11px] leading-[16px]">
            {t("このフィードの手元にある投稿だけを数えます（下の「さかのぼる」で古い分も）")}
          </Txt>
        ) : null}
      </View>
      <View className="pt-[12px]">
        {day ? (
          <>
            <Txt round className="px-[12px] pb-[6px] text-[14px]">
              {t("{date} の投稿", { date: dayLabel(day) })}
            </Txt>
            {source === "me" && me ? <MyDay me={me} day={day} /> : <FeedDay events={dayEvents} />}
          </>
        ) : (
          <Txt tone="sub" className="px-[12px] text-[12px]">
            {t("マス目の日を押すと、その日の投稿が出ます")}
          </Txt>
        )}
        {source === "feed" && !feed.exhausted ? (
          <Pressable accessibilityRole="button" onPress={feed.loadMore} disabled={feed.loadingMore} className="mx-[12px] mt-[12px] h-[36px] items-center justify-center rounded-full bg-chip">
            <Txt tone="sub" className="text-[12px]">
              {feed.loadingMore ? t("読み込み中") : t("さかのぼる")}
            </Txt>
          </Pressable>
        ) : null}
      </View>
    </ScrollView>
  );
}

registerViewMode({ id: "kusa", label: "草モード", icon: "grid", play: "modeKusa", Component: KusaMode }); // i18n-ignore
