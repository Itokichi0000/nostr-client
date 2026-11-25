// イベントの予定（NIP-52 kind 31922 / 31923）：フォローの人が作ったものと、自分が招かれたもの。これからのものを近い順に。
// ここから自分の予定を作れる（Amethyst・記事と予定）
import { useFollows } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { FlatList, Pressable, View } from "react-native";

import { DirectoryState } from "@/components/DirectoryState";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { CalendarCard } from "@/components/note/AddressableCards";
import { explainReadonly } from "@/components/note/noteMenu";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { dayKey, eventDays, monthGrid, shiftMonth, shiftPicked } from "@/lib/calendarMonth";
import { useNow } from "@/lib/clock";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { useWithoutCancelled } from "@/nostr/addressDeletions";
import { coordOf, useAddressables } from "@/nostr/addressable";
import { DATE_EVENT, parseCalendar, TIME_EVENT, type CalendarInfo } from "@/nostr/calendar";
import { useGoingCounts } from "@/nostr/calendarEdit";
import { getLang, t, tc } from "@/i18n";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"]; // i18n-ignore（出すところで tc("weekday", …) を通す）

/** 月の表（その月の予定のある日に印、日を押すとその日の予定を下に） */
function MonthView({ items, going }: { items: { e: NDKEvent; info: CalendarInfo }[]; going: Map<string, number> }) {
  const today = new Date();
  const [ym, setYm] = useState({ year: today.getFullYear(), month: today.getMonth() });
  const [picked, setPicked] = useState<string>(dayKey(today));
  const weeks = useMemo(() => monthGrid(ym.year, ym.month), [ym]);
  const days = useMemo(() => eventDays(items.map((x) => x.info)), [items]);
  const todayKey = dayKey(today);
  const onDay = (days.get(picked) ?? []).map((i) => items[i]).sort((a, b) => a.info.start - b.info.start);
  const title = getLang() === "en" ? `${new Date(ym.year, ym.month, 1).toLocaleString("en", { month: "long" })} ${ym.year}` : `${ym.year}年 ${ym.month + 1}月`; // i18n-ignore
  // 月を移したら、選んだ日も同じ日付で移す（表は次の月なのに、下が前の月の予定のままにならないように）
  const go = (by: number) => {
    const next = shiftMonth(ym.year, ym.month, by);
    setYm(next);
    setPicked(shiftPicked(picked, next.year, next.month));
  };
  return (
    <View className="gap-[10px]">
      <View className="flex-row items-center gap-[8px]">
        <Pressable accessibilityRole="button" accessibilityLabel={t("前の月")} hitSlop={8} onPress={() => go(-1)} className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip">
          <Icon name="chevron-left" size={16} tone="fg" />
        </Pressable>
        <Txt accessibilityRole="header" className="flex-1 text-center text-[16px] font-bold">{title}</Txt>
        <Pressable accessibilityRole="button" accessibilityLabel={t("次の月")} hitSlop={8} onPress={() => go(1)} className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip">
          <Icon name="chevron-right" size={16} tone="fg" />
        </Pressable>
      </View>
      <View className="rounded-[16px] border border-line bg-panel p-[6px]">
        <View className="flex-row">
          {WEEKDAYS.map((w, i) => (
            <Txt key={w} tone={i === 0 ? "hot" : "sub"} className="flex-1 text-center text-[11px] font-bold">{tc("weekday", w)}</Txt>
          ))}
        </View>
        {weeks.map((week) => (
          <View key={week[0].key} className="flex-row">
            {week.map((c) => {
              const n = days.get(c.key)?.length ?? 0;
              const on = c.key === picked;
              return (
                <Pressable
                  key={c.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={n > 0 ? t("{day} 日：予定 {n} 件", { day: c.day, n }) : t("{day} 日", { day: c.day })}
                  onPress={() => setPicked(c.key)}
                  className={`h-[44px] flex-1 items-center justify-center rounded-[10px] ${on ? "bg-accent" : ""}`}
                  style={{ opacity: c.inMonth ? 1 : 0.35 }}
                >
                  <Txt tone={on ? "panel" : c.key === todayKey ? "accent" : "fg"} className={`text-[14px] ${c.key === todayKey ? "font-bold" : ""}`}>{c.day}</Txt>
                  <View className="h-[6px] flex-row gap-[2px]">
                    {n > 0 ? Array.from({ length: Math.min(n, 3) }, (_, i) => <View key={i} className={`h-[5px] w-[5px] rounded-full ${on ? "bg-panel" : "bg-accent"}`} />) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
      <Txt tone="sub" className="text-[12px] font-bold">{t("{date} の予定", { date: picked })}</Txt>
      {onDay.length === 0 ? (
        <Txt tone="sub" className="text-[12.5px]">{t("この日の予定はありません")}</Txt>
      ) : (
        onDay.map((x) => <CalendarCard key={x.e.id} event={x.e} going={going.get(coordOf(x.e))} />)
      )}
    </View>
  );
}

export default function EventsScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const followSet = useFollows();
  const authors = useMemo(() => [...new Set([...(me ? [me] : []), ...followSet])].slice(0, 300), [followSet, me]);
  const filters = useMemo(
    () => [
      { kinds: [DATE_EVENT, TIME_EVENT], authors, limit: 200 },
      ...(me ? [{ kinds: [DATE_EVENT, TIME_EVENT], "#p": [me], limit: 50 }] : []),
    ],
    [authors, me],
  );
  // 自分で作った・書き直した予定がすぐ出るよう、開いているあいだ聞き続ける
  const { events: all, loading, failed, reload } = useAddressables(authors.length > 0 ? filters : null, `events:${me}:${authors.join(",")}`, true);
  const events = useWithoutCancelled(all);
  const now = useNow();
  const upcoming = useMemo(
    () =>
      events
        .map((e) => ({ e, info: parseCalendar(e) }))
        // 終わっていないもの（終わりがなければ始まりから 1 日）
        .filter((x) => x.info && (x.info.end ?? x.info.start + 86400) > now)
        .sort((a, b) => a.info!.start - b.info!.start)
        .map((x) => x.e),
    [events, now],
  );
  // 月の表は、過ぎた予定も出す（その月のもの）
  const dated = useMemo(
    () => events.map((e) => ({ e, info: parseCalendar(e) })).filter((x): x is { e: NDKEvent; info: CalendarInfo } => !!x.info),
    [events],
  );
  const [view, setView] = useState<"list" | "month">("list");
  const datedEvents = useMemo(() => dated.map((x) => x.e), [dated]);
  const going = useGoingCounts(view === "month" ? datedEvents : upcoming);
  return (
    <ScreenFrame>
      <Window
        title={t("イベント")}
        onClose={goBack}
        right={
          <Button size="sm" variant="primary" icon="plus" label={t("作る")} compact maxFontSizeMultiplier={1.1} accessibilityLabel={t("予定を作る")} hitSlop={6} onPress={canSign ? () => router.push("/event-new") : explainReadonly} />
        }
      >
        <View className="flex-row gap-[6px] px-[14px] pt-[10px]">
          {(["list", "month"] as const).map((v) => (
            <Pressable
              key={v}
              accessibilityRole="tab"
              accessibilityState={{ selected: view === v }}
              aria-selected={view === v}
              accessibilityLabel={v === "list" ? t("予定の一覧") : t("月の表示")}
              onPress={() => setView(v)}
              className={`h-[32px] flex-row items-center gap-[5px] rounded-full px-[12px] ${view === v ? "bg-accent" : "bg-chip"}`}
            >
              <Icon name={v === "list" ? "list" : "calendar"} size={14} tone={view === v ? "panel" : "fg"} />
              <Txt tone={view === v ? "panel" : "fg"} className="text-[12.5px] font-bold">{v === "list" ? t("一覧") : t("カレンダー")}</Txt>
            </Pressable>
          ))}
        </View>
        {view === "month" ? (
          <FlatList data={[0]} keyExtractor={() => "month"} contentContainerStyle={{ padding: 14 }} renderItem={() => dated.length > 0 ? <MonthView items={dated} going={going} /> : <DirectoryState loading={loading} failed={failed} reload={reload}><MonthView items={dated} going={going} /></DirectoryState>} />
        ) : (
        <FlatList
          data={upcoming}
          keyExtractor={(e) => e.id}
          contentContainerStyle={{ padding: 14, gap: 12 }}
          ListHeaderComponent={
            <View className="flex-row items-start gap-[8px] pb-[2px]">
              <Icon name="calendar" size={14} tone="sub" />
              <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
                {t("フォローの人の予定と、あなたが招かれた予定。参加にすると、始まる前に「通知」で知らせます")}
              </Txt>
            </View>
          }
          renderItem={({ item }) => <CalendarCard event={item} going={going.get(coordOf(item))} />}
          ListEmptyComponent={
            <DirectoryState loading={loading} failed={failed} reload={reload}>
              <EmptyState
                title={t("これからの予定はありません")}
                body={t("フォローの人が予定を作ると、ここに出ます。勉強会・集まりの予定を、自分で作ることもできます")}
                action={{ label: t("予定を作る"), icon: "plus", onPress: canSign ? () => router.push("/event-new") : explainReadonly }}
              />
            </DirectoryState>
          }
        />
        )}
      </Window>
    </ScreenFrame>
  );
}
