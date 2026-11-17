// 実績バッジ（遊び機能 achievements）：解いた実績と、まだの実績（進みぐあい）の一覧。
// 実績は端末内の統計（lib/localStats.ts）から決まり、端末の中だけで解く（公開しない。自分で自分に出すバッジは意味がうすいため）。
// 解いたときの知らせと紙吹雪は components/collect/collectWatch.ts。計算は lib/play/collectMath.ts
import { useEffect, useMemo } from "react";
import { ScrollView, View } from "react-native";

import { PlayOff } from "@/components/collect/PlayOff";
import { Icon, type IconName } from "@/components/icons/Icon";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { formatNumber, fullTime } from "@/lib/format";
import { loadLocalStats, useLocalStats } from "@/lib/localStats";
import { goBack } from "@/lib/nav";
import { ACHIEVEMENTS, isUnlocked, progressOf, totalsOf, type Achievement, type Totals } from "@/lib/play/collectMath";
import { useUnlocked } from "@/lib/play/collectStore";
import { usePlay } from "@/lib/play/flags";
import { useAccount } from "@/nostr/account";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";

function Row({ a, totals, at }: { a: Achievement; totals: Totals; at: number | undefined }) {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  // 記録が消えても、解いた実績は残る（at があれば解いている）
  const done = at !== undefined || isUnlocked(a, totals);
  const p = done ? 1 : progressOf(a, totals);
  const have = Math.min(totals[a.metric] ?? 0, a.goal);
  return (
    <View
      testID={`achievement-${a.id}`}
      accessible
      accessibilityLabel={done ? t("{name}：解いた", { name: t(a.label) }) : t("{name}：まだ（{have} / {goal}）", { name: t(a.label), have: formatNumber(have), goal: formatNumber(a.goal) })}
      className="flex-row items-center gap-[12px] rounded-[18px] bg-panel px-[14px] py-[12px]"
      style={pop ? { borderWidth: chipLine, borderColor: skin.ink } : { borderWidth: 1.5, borderColor: colors.line }}
    >
      <View className="h-[42px] w-[42px] items-center justify-center rounded-full" style={{ backgroundColor: done ? withAlpha(colors.accent, 0.18) : colors.chip, opacity: done ? 1 : 0.6 }}>
        <Icon name={(done ? a.icon : "lock") as IconName} size={20} tone={done ? "accent" : "sub"} />
      </View>
      <View className="flex-1 gap-[3px]">
        <Txt round className="text-[15px] font-bold" tone={done ? "fg" : "sub"}>
          {t(a.label)}
        </Txt>
        <Txt tone="sub" className="text-[12px] leading-[17px]">
          {t(a.desc)}
        </Txt>
        {done ? (
          at ? (
            <Txt tone="sub" className="text-[11px]">
              {t("解いた日：{when}", { when: fullTime(at) })}
            </Txt>
          ) : null
        ) : (
          <View className="mt-[2px] flex-row items-center gap-[8px]">
            <View className="h-[6px] flex-1 overflow-hidden rounded-full bg-chip">
              <View style={{ width: `${Math.round(p * 100)}%`, height: "100%", backgroundColor: colors.accent }} />
            </View>
            <Txt tone="sub" className="text-[11px]">
              {formatNumber(have)} / {formatNumber(a.goal)}
            </Txt>
          </View>
        )}
      </View>
    </View>
  );
}

export default function AchievementsScreen() {
  const on = usePlay("achievements");
  const me = useAccount((s) => s.pubkey);
  useEffect(() => (on ? loadLocalStats(me) : undefined), [on, me]);
  const days = useLocalStats((s) => (me ? s.byOwner[me]?.days : undefined));
  const unlocked = useUnlocked(me);
  const totals = useMemo(() => totalsOf(days ?? {}), [days]);
  const doneCount = ACHIEVEMENTS.filter((a) => Object.hasOwn(unlocked, a.id) || isUnlocked(a, totals)).length;
  // 解いたものを上に（解いた日の新しい順）、まだのものは進みぐあいの大きい順
  const sorted = useMemo(
    () =>
      [...ACHIEVEMENTS].sort((x, y) => {
        const dx = Object.hasOwn(unlocked, x.id) || isUnlocked(x, totals);
        const dy = Object.hasOwn(unlocked, y.id) || isUnlocked(y, totals);
        if (dx !== dy) return dx ? -1 : 1;
        if (dx) return (unlocked[y.id] ?? 0) - (unlocked[x.id] ?? 0);
        return progressOf(y, totals) - progressOf(x, totals);
      }),
    [unlocked, totals],
  );
  return (
    <ScreenFrame>
      <Window title={t("実績バッジ")} onClose={goBack}>
        {!on ? (
          <PlayOff name={t("実績バッジ")} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 14, gap: 10, maxWidth: 620, width: "100%", alignSelf: "center" }}>
            <Txt round testID="achievements-count" className="text-[22px] font-bold">
              {t("{done} / {all} 解いた", { done: doneCount, all: ACHIEVEMENTS.length })}
            </Txt>
            <Txt tone="sub" className="text-[12.5px] leading-[18px]">
              {t("この端末の Noroshi で数えた記録から決まります。実績は端末の中だけにあり、ほかの人には見えません")}
            </Txt>
            {sorted.map((a) => (
              <Row key={a.id} a={a} totals={totals} at={Object.hasOwn(unlocked, a.id) ? unlocked[a.id] : undefined} />
            ))}
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
