// 今日の焚き火（遊び機能 dailyFire。初期オン）：その日の投稿・もらった反応・返信・Zap を 1 枚のカードにまとめる画面。
// 数は端末内の統計（lib/localStats.ts。この端末の Noroshi で上げた投稿と、開いているあいだに届いた通知）だけ。リレーには問い合わせない。
// 入り口はメニューの「遊び場」（lib/play/screens.ts）と、夜の知らせ（lib/play/dailyFire.ts。iPhone・Android）。オフなら読み込まずに知らせる
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { loadLocalStats, todayKey, useLocalStats } from "@/lib/localStats";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { FIRE_LABELS, fireHeat, type FireHeat } from "@/lib/play/reactMath";
import { currentStreak, emptyDay, shiftDay, type DayStats } from "@/lib/statsMath";
import { useAccount } from "@/nostr/account";
import { useSkin, useTheme } from "@/theme/ThemeProvider";

/** さかのぼって見られる日数（今日を入れて） */
const MAX_BACK = 7;

export default function DailyFireScreen() {
  const on = usePlay("dailyFire");
  return (
    <ScreenFrame>
      <Window title={t("今日の焚き火")} onClose={goBack}>
        {on ? (
          <DailyFire />
        ) : (
          <EmptyState
            title={t("今日の焚き火はオフになっています")}
            body={t("設定 →「遊び機能」でオンにすると、ここで見られます")}
            action={{ label: t("遊び機能の設定を開く"), icon: "gear", onPress: () => router.push({ pathname: "/settings", params: { section: "play" } }) }}
          />
        )}
      </Window>
    </ScreenFrame>
  );
}

/** 火の大きさごとの、炎の数と大きさ（動かさない絵） */
const FLAMES: Record<FireHeat, number[]> = { 0: [], 1: [34], 2: [40, 52, 40], 3: [44, 60, 72, 60, 44], 4: [52, 70, 88, 104, 88, 70, 52] };

function DailyFire() {
  const me = useAccount((a) => a.pubkey);
  useEffect(() => loadLocalStats(me), [me]);
  const stats = useLocalStats((s) => (me ? s.byOwner[me] : undefined));
  const today = todayKey();
  const [back, setBack] = useState(0);
  const day = shiftDay(today, -back);
  const counts: DayStats = stats?.days[day] ?? emptyDay();
  const heat = fireHeat(counts);
  const streak = stats ? currentStreak(stats.days, today) : { days: 0, atRisk: false };
  const { colors } = useTheme();
  const { pop, skin, line } = useSkin();
  if (!me) return <EmptyState title={t("ログインすると、その日の焚き火が見られます")} />;
  const cells: { icon: "send" | "heart" | "reply" | "zap"; label: string; value: string }[] = [
    { icon: "send", label: t("投稿"), value: formatNumber(counts.posts) },
    { icon: "heart", label: t("もらった反応"), value: formatNumber(counts.reactions) },
    { icon: "reply", label: t("もらった返信"), value: formatNumber(counts.replies) },
    { icon: "zap", label: t("もらった Zap"), value: t("{n} 回 · {sats} sats", { n: formatNumber(counts.zapsIn), sats: formatNumber(counts.satsIn) }) },
    { icon: "zap", label: t("送った Zap"), value: t("{n} 回 · {sats} sats", { n: formatNumber(counts.zapsOut), sats: formatNumber(counts.satsOut) }) },
  ];
  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" }}>
      <View className="flex-row items-center justify-between">
        <Button size="sm" icon="chevron-left" label={t("前の日")} disabled={back >= MAX_BACK - 1} onPress={() => setBack((b) => Math.min(MAX_BACK - 1, b + 1))} />
        <Txt round className="text-[15px]" testID="daily-fire-day">
          {back === 0 ? t("今日（{day}）", { day }) : back === 1 ? t("きのう（{day}）", { day }) : day}
        </Txt>
        <Button size="sm" icon="chevron-right" label={t("次の日")} disabled={back === 0} onPress={() => setBack((b) => Math.max(0, b - 1))} />
      </View>
      {/* 1 枚のカード：火の絵・大きさの名前・その日の数 */}
      <View
        testID="daily-fire-card"
        accessible
        accessibilityLabel={t("{day} の焚き火：{fire}。投稿 {posts}、反応 {reactions}、返信 {replies}、もらった Zap {zaps} sats", {
          day,
          fire: t(FIRE_LABELS[heat]),
          posts: counts.posts,
          reactions: counts.reactions,
          replies: counts.replies,
          zaps: counts.satsIn,
        })}
        className="items-center gap-[12px] rounded-[22px] px-[18px] py-[20px]"
        style={{ backgroundColor: colors.panel, borderWidth: pop ? line : 1, borderColor: pop ? skin.ink : colors.line, boxShadow: pop ? `4px 4px 0 ${skin.ink}` : undefined }}
      >
        <View className="h-[120px] flex-row items-end justify-center gap-[2px]" testID={`daily-fire-heat-${heat}`}>
          {heat === 0 ? (
            <Txt tone="sub" className="text-[40px]">
              🪵
            </Txt>
          ) : (
            FLAMES[heat].map((size, i) => <Icon key={i} name="flame" size={size} tone={i === Math.floor(FLAMES[heat].length / 2) ? "hot" : "accent"} />)
          )}
        </View>
        <Txt round className="text-[22px]">
          {t(FIRE_LABELS[heat])}
        </Txt>
        <View className="w-full gap-[8px]">
          {cells.map((c) => (
            <View key={c.label} className="flex-row items-center gap-[10px] rounded-[14px] bg-chip px-[12px] py-[9px]">
              <Icon name={c.icon} size={17} tone="accent" />
              <Txt className="flex-1 text-[14px]">{c.label}</Txt>
              <Txt className="text-[15px] font-bold">{c.value}</Txt>
            </View>
          ))}
        </View>
        {back === 0 && streak.days > 0 ? (
          <Txt tone={streak.atRisk ? "hot" : "sub"} className="text-center text-[12.5px] leading-[18px]">
            {streak.atRisk ? t("{n} 日続いています。今日のうちに投稿すると続きます", { n: streak.days }) : t("{n} 日続けて投稿しています", { n: streak.days })}
          </Txt>
        ) : null}
      </View>
      <Txt tone="sub" className="text-[11.5px] leading-[17px]">
        {t("数えているのは、この端末の Noroshi で上げた投稿と、アプリを開いているあいだに届いた反応・Zap だけです（端末の中だけに置いています）。")}
      </Txt>
    </ScrollView>
  );
}
