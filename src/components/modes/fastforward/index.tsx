// 早送りモード（modeFastForward）：きょう（端末の日付）の 0 時からいままでの投稿を、時刻の順に 1 分で流す（再生・止める・速さ・最初から）。
// 流すのは 1 件ずつ（いまの時計までに書かれたいちばん新しい投稿を 1 枚）。時計を進めるタイマーは、再生しているあいだ・画面が見えていて
// アプリが前にあるあいだだけ動かす。きょうの分が手元になければ feed をさかのぼる（開いているあいだは feed を止める）。押すとスレッド
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Enter } from "@/components/Enter";
import { Loading } from "@/components/Cursor";
import { Avatar } from "@/components/Avatar";
import { EmptyState } from "@/components/Placeholders";
import { BodyText, Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { registerViewMode, type ViewModeProps } from "../registry";
import { isPlainNote, modeText, openThread, useModeFilter, useName } from "../modeFeed";
import { useDigFeed, useScreenLive } from "../modes2Feed";
import { ffClock, ffIndex, ffProgress, FF_DAY_MS, hhmm, localDayRange } from "../modes2Math";

const SPEEDS = [0.5, 1, 2] as const;
const TICK_MS = 200;

function Card({ event }: { event: NDKEvent }) {
  const name = useName(event.pubkey);
  return (
    <Pressable
      testID="mode-ff-card"
      accessibilityRole="link"
      accessibilityLabel={t("{name}：{time}。押すと投稿へ", { name, time: hhmm(event.created_at ?? 0) })}
      onPress={() => openThread(event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      className="gap-[8px] rounded-[14px] border border-line bg-panel p-[14px]"
    >
      <View className="flex-row items-center gap-[8px]">
        <Avatar pubkey={event.pubkey} size={32} />
        <View className="min-w-0 flex-1">
          <Txt round numberOfLines={1} className="text-[14px]">
            {name}
          </Txt>
          <Txt tone="sub" className="text-[11px]">
            {hhmm(event.created_at ?? 0)}
          </Txt>
        </View>
      </View>
      <BodyText numberOfLines={10}>{modeText(event)}</BodyText>
    </Pressable>
  );
}

function FastForwardMode({ feed }: ViewModeProps) {
  const live = useScreenLive();
  const keep = useModeFilter();
  const now = useMinuteNow();
  const { start } = useMemo(() => localDayRange(now), [now]);
  const digging = useDigFeed(feed, start);
  // きょうの投稿（古い順）
  const today = useMemo(
    () =>
      feed.events
        .filter((e) => isPlainNote(e) && keep(e) && (e.created_at ?? 0) >= start)
        .sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)),
    [feed.events, keep, start],
  );
  const times = useMemo(() => today.map((e) => e.created_at ?? 0), [today]);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  // 流す範囲：きょうの 0 時から、再生を始めた時刻まで（流しているあいだに伸びないように、始めたときに決める）
  const [end, setEnd] = useState(() => Math.floor(Date.now() / 1000));
  const clock = ffClock(start, end, elapsed, speed);
  const done = elapsed > 0 && clock >= end;
  // 再生しているあいだだけ、時計を進める
  const ticking = playing && live && !done;
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setElapsed((v) => v + TICK_MS), TICK_MS);
    return () => clearInterval(timer);
  }, [ticking]);
  const index = elapsed > 0 ? ffIndex(times, clock) : -1;
  // 出すのは 1 件と、その次の 2 件（先に確かめておく）
  const from = Math.max(0, index);
  const near = useMemo(() => today.slice(from, from + 3), [today, from]);
  const checked = useVerifiedOnly(near);
  const current = index >= 0 ? checked.find((e) => e.id === today[index]?.id) : undefined;
  const progress = ffProgress(start, end, clock);
  const toggle = () => {
    feedback.tap();
    if (done) {
      setElapsed(0);
      setEnd(Math.floor(Date.now() / 1000));
      setPlaying(true);
      return;
    }
    if (!playing && elapsed === 0) setEnd(Math.floor(Date.now() / 1000));
    setPlaying((p) => !p);
  };
  const restart = () => {
    feedback.tap();
    setElapsed(0);
    setEnd(Math.floor(Date.now() / 1000));
  };
  const seconds = Math.round(FF_DAY_MS / speed / 1000);
  return (
    <ScrollView testID="mode-ff" contentContainerStyle={{ padding: 14, gap: 14, paddingBottom: 110, maxWidth: 720, width: "100%", alignSelf: "center" }}>
      <View className="items-center gap-[4px]">
        <Txt testID="mode-ff-clock" round className="text-[44px] leading-[52px]">
          {hhmm(elapsed > 0 ? clock : start)}
        </Txt>
        <Txt tone="sub" className="text-[12px]">
          {t("きょうの 0:00 からいままでの {n} 件を、{s} 秒で流します", { n: today.length, s: seconds })}
        </Txt>
      </View>
      <View className="h-[6px] overflow-hidden rounded-full bg-chip">
        <View className="h-full bg-accent" style={{ width: `${Math.round(progress * 100)}%` }} />
      </View>
      <View className="flex-row flex-wrap items-center justify-center gap-[8px]">
        <Button label={done ? t("もう一度") : playing ? t("止める") : t("再生")} icon={playing && !done ? "pause" : "play"} variant="primary" onPress={toggle} disabled={today.length === 0} />
        <Button label={t("最初から")} size="sm" onPress={restart} disabled={elapsed === 0} />
        <View className="flex-row gap-[4px]" accessibilityRole="radiogroup" accessibilityLabel={t("速さ")}>
          {SPEEDS.map((s) => {
            const selected = s === speed;
            return (
              <Pressable
                key={s}
                accessibilityRole="radio"
                accessibilityLabel={t("速さ：{n} 倍", { n: s })}
                accessibilityState={{ checked: selected }}
                aria-checked={selected}
                onPress={() => {
                  feedback.tap();
                  // 速さを変えても、いまの時計の位置は変えない
                  setElapsed((v) => (v * speed) / s);
                  setSpeed(s);
                }}
                className={`h-[30px] justify-center rounded-full px-[10px] ${selected ? "bg-accent" : "bg-chip"}`}
              >
                <Txt round tone={selected ? "panel" : "sub"} className="text-[12px]">
                  {`×${s}`}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      </View>
      {current ? (
        <Enter playKey={current.id} kind="fade">
          <Card event={current} />
        </Enter>
      ) : today.length === 0 ? (
        digging ? (
          <Loading label={t("きょうの投稿を集めています")} />
        ) : (
          <EmptyState title={t("きょうの投稿はまだありません")} />
        )
      ) : (
        <Txt tone="sub" className="text-center text-[13px]">
          {elapsed === 0 ? t("「再生」を押すと、きょうの投稿が時刻の順に流れます") : t("まだだれも投稿していない時刻です")}
        </Txt>
      )}
      {done ? (
        <Txt testID="mode-ff-done" tone="sub" className="text-center text-[12px]">
          {t("いままでの投稿を流し終えました")}
        </Txt>
      ) : null}
    </ScrollView>
  );
}

registerViewMode({ id: "fastforward", label: "早送りモード", icon: "play", play: "modeFastForward", Component: FastForwardMode }); // i18n-ignore
