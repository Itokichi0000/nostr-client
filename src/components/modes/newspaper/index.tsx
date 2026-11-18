// 朝刊モード（modeNewspaper）：きのう（日本時間）の投稿を紙面に。反応（いいね・リポスト・Zap の点）のいちばん多い投稿が一面の大見出し、
// 残りは段組み（スマホは 1 段、広い画面は 2 段）。明朝は端末の書体（fonts.ts の FONT_MINCHO）。
// 自分では購読しない：きのうの分がまだ手元になければ、feed をさかのぼる（8 回まで）。読んでいるあいだは feed を止める
// （先頭の新着で古い投稿が落ちて、きのうの分が消えないように）。押すとスレッド
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { isEnglish, t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { FONT_MINCHO, FONT_MINCHO_BOLD } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { registerViewMode, type ViewModeProps } from "../registry";
import { isPlainNote, modeText, openThread, useModeFilter, useModeStats, useName } from "../modeFeed";
import { firstLine, hnPoints, jstParts, jstYesterday, newspaperLayout } from "../modesMath";

/** 反応を数える投稿の数（きのうの分のうち新しいもの） */
const MAX_CANDIDATES = 150;
/** 紙面に載せる数 */
const MAX_ARTICLES = 24;
/** きのうの分を探してさかのぼる回数 */
const MAX_DIG = 8;

const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"]; // i18n-ignore
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function Byline({ event }: { event: NDKEvent }) {
  const name = useName(event.pubkey);
  return (
    <Txt tone="sub" numberOfLines={1} className="text-[11px]">
      {t("{name} 記", { name })}
    </Txt>
  );
}

function Article({ event, points, front }: { event: NDKEvent; points: number; front?: boolean }) {
  const { colors } = useTheme();
  const text = modeText(event);
  const head = firstLine(text, front ? 40 : 30) || t("（写真の投稿）");
  // 本文は見出しにした 1 行目のあと（見出しが切れたときは全部）
  const lines = text.split("\n");
  const firstAt = lines.findIndex((l) => l.trim().length > 0);
  const restText = head.endsWith("…") ? text : lines.slice(firstAt + 1).join("\n").trim();
  const max = front ? 400 : 140;
  const chars = [...restText];
  const body = chars.length > max ? `${chars.slice(0, max).join("")}…` : restText;
  return (
    <Pressable
      testID={front ? "mode-newspaper-front" : "mode-newspaper-article"}
      accessibilityRole="link"
      accessibilityLabel={t("{head}（{points} 点）。押すと投稿へ", { head, points })}
      onPress={() => openThread(event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, gap: 6, paddingVertical: front ? 12 : 10 })}
    >
      <Text style={{ fontFamily: FONT_MINCHO_BOLD, color: colors.fg, fontSize: front ? 30 : 18, lineHeight: front ? 40 : 25, fontWeight: front ? "700" : "600" }}>{head}</Text>
      <Byline event={event} />
      {body ? <Text style={{ fontFamily: FONT_MINCHO, color: colors.fg, fontSize: front ? 16 : 14, lineHeight: front ? 27 : 23 }}>{body}</Text> : null}
    </Pressable>
  );
}

function NewspaperMode({ feed }: ViewModeProps) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const twoCols = width >= 700;
  const now = useMinuteNow();
  const { start, end } = useMemo(() => jstYesterday(now), [now]);
  const keep = useModeFilter();

  // 読んでいるあいだは、先頭の新着で古い投稿を落とさない（NoteList が下を読んでいるときと同じ）
  const { setFrozen } = feed;
  useEffect(() => {
    setFrozen(true);
    return () => setFrozen(false);
  }, [setFrozen]);

  // きのうの分が手元になければ、さかのぼる
  const [dug, setDug] = useState({ key: feed.key, n: 0 });
  const tries = dug.key === feed.key ? dug.n : 0;
  const oldest = feed.events.length > 0 ? (feed.events[feed.events.length - 1].created_at ?? 0) : Infinity;
  const needMore = feed.eose && !feed.exhausted && oldest >= start && tries < MAX_DIG;
  const { loadMore, loadingMore } = feed;
  useEffect(() => {
    if (!needMore || loadingMore) return;
    const timer = setTimeout(() => {
      setDug((d) => ({ key: feed.key, n: d.key === feed.key ? d.n + 1 : 1 }));
      loadMore();
    }, 0);
    return () => clearTimeout(timer);
  }, [needMore, loadingMore, loadMore, feed.key]);

  const candidates = useMemo(
    () => feed.events.filter((e) => (e.created_at ?? 0) >= start && (e.created_at ?? 0) < end && isPlainNote(e) && keep(e)).slice(0, MAX_CANDIDATES),
    [feed.events, start, end, keep],
  );
  const ids = useMemo(() => candidates.map((e) => e.id), [candidates]);
  const stats = useModeStats(feed, ids);
  // 点の多いものから載せる分だけを確かめる（全部は確かめない）
  const top = useMemo(
    () =>
      candidates
        .map((e) => ({ e, p: hnPoints(stats[e.id]) }))
        .sort((a, b) => b.p - a.p || (b.e.created_at ?? 0) - (a.e.created_at ?? 0))
        .slice(0, MAX_ARTICLES)
        .map((x) => x.e),
    [candidates, stats],
  );
  const checked = useVerifiedOnly(top);
  const { front, rest } = useMemo(
    () => newspaperLayout(checked.map((e) => ({ id: e.id, event: e, points: hnPoints(stats[e.id]), createdAt: e.created_at ?? 0 }))),
    [checked, stats],
  );

  const day = jstParts(start);
  const date = isEnglish()
    ? `${WEEKDAYS_EN[day.wd]}, ${day.y}-${String(day.mo).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`
    : `${day.y}年${day.mo}月${day.d}日（${WEEKDAYS_JA[day.wd]}）`; // i18n-ignore
  const collecting = needMore || (!feed.eose && candidates.length === 0);

  return (
    <ScrollView testID="mode-newspaper" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 110, maxWidth: 900, width: "100%", alignSelf: "center" }}>
      {/* 題字 */}
      <View style={{ borderBottomWidth: 3, borderColor: colors.fg, paddingTop: 14, paddingBottom: 6, alignItems: "center", gap: 2 }}>
        <Text style={{ fontFamily: FONT_MINCHO_BOLD, color: colors.fg, fontSize: 34, lineHeight: 42, fontWeight: "700" }}>{t("のろし新聞")}</Text>
        <Txt tone="sub" className="text-[12px]">
          {t("朝刊　{date}の投稿から", { date })}
        </Txt>
      </View>
      <View style={{ height: 2, backgroundColor: colors.fg, marginTop: 2, marginBottom: 6 }} />
      {front ? (
        <>
          <Article event={front.event} points={front.points} front />
          <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 4 }} />
          <View style={{ flexDirection: twoCols ? "row" : "column", flexWrap: "wrap", columnGap: 20 }}>
            {rest.map((a) => (
              <View key={a.id} style={{ width: twoCols ? "48%" : "100%", borderBottomWidth: 1, borderColor: colors.line }}>
                <Article event={a.event} points={a.points} />
              </View>
            ))}
          </View>
        </>
      ) : collecting ? (
        <View className="items-center gap-[8px] p-[24px]">
          <Loading label={t("きのうの投稿を集めています")} />
        </View>
      ) : (
        <EmptyState title={t("きのうの投稿がありませんでした")} body={t("フォローの人がきのう投稿すると、ここに紙面ができます")} />
      )}
    </ScrollView>
  );
}

registerViewMode({ id: "newspaper", label: "朝刊モード", icon: "article", play: "modeNewspaper", Component: NewspaperMode }); // i18n-ignore
