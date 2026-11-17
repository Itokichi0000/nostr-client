// プロフィールの遊びのカード（まとまり collect7）：育つ焚き火（growingFire）と gm ストリーク（gmStreak）。どちらも自分のプロフィールだけ。
// もとは端末内の統計（lib/localStats.ts）。この端末の Noroshi で数えたものだけで、ほかの人には見えない（何も送らない）。
// 焚き火の絵は止まった SVG（一覧の中に置くので、動き続けない）。計算は lib/play/collectMath.ts
import { router } from "expo-router";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { t } from "@/i18n";
import { loadLocalStats, todayKey, useLocalStats } from "@/lib/localStats";
import { FIRE_LEVELS, fireLevel, fireScore, nextMilestone, toNextLevel } from "@/lib/play/collectMath";
import { usePlay } from "@/lib/play/flags";
import { currentStreak, longestStreak, type Days } from "@/lib/statsMath";
import { CardBox } from "../CardParts";
import { Txt } from "../../Txt";
import { registerProfileCard, type ProfileCardProps } from "./registry";

const NO_DAYS: Days = {};

function useMyDays(pubkey: string): Days {
  useEffect(() => loadLocalStats(pubkey), [pubkey]);
  return useLocalStats((s) => s.byOwner[pubkey]?.days) ?? NO_DAYS;
}

/** 段ごとの炎の大きさ（0 は火の粉だけ） */
const FLAME_SCALE = [0, 0.45, 0.65, 0.85, 1];

/** 焚き火の絵（段 0〜4） */
export function FireArt({ level, size = 92 }: { level: number; size?: number }) {
  const s = FLAME_SCALE[Math.max(0, Math.min(4, level))] ?? 0;
  // 炎は下の真ん中（50, 78）を根もとに、s 倍に縮める
  const flame = (d: string, fill: string) => <Path d={d} fill={fill} transform={`translate(50 78) scale(${s}) translate(-50 -78)`} />;
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {s > 0 ? (
        <>
          {flame("M50 8 C 64 30, 80 44, 74 64 C 70 76, 60 82, 50 82 C 40 82, 30 76, 26 64 C 20 44, 38 34, 50 8 Z", "#ff7a2f")}
          {flame("M50 30 C 58 44, 68 54, 64 66 C 61 74, 56 78, 50 78 C 44 78, 39 74, 36 66 C 32 54, 44 46, 50 30 Z", "#ffb341")}
          {flame("M50 50 C 54 58, 58 62, 56 70 C 55 74, 53 76, 50 76 C 47 76, 45 74, 44 70 C 42 62, 47 58, 50 50 Z", "#ffe27a")}
        </>
      ) : (
        <>
          <Circle cx={44} cy={74} r={3} fill="#ff7a2f" />
          <Circle cx={55} cy={72} r={2.4} fill="#ffb341" />
          <Circle cx={50} cy={66} r={1.6} fill="#ff7a2f" opacity={0.7} />
        </>
      )}
      {/* 薪 */}
      <Rect x={18} y={78} width={64} height={9} rx={4.5} fill="#8a5a3b" transform="rotate(-12 50 82)" />
      <Rect x={18} y={78} width={64} height={9} rx={4.5} fill="#6e452c" transform="rotate(12 50 82)" />
    </Svg>
  );
}

function GrowingFireCard({ pubkey }: ProfileCardProps) {
  const days = useMyDays(pubkey);
  const score = fireScore(days, todayKey());
  const level = fireLevel(score);
  const next = toNextLevel(score);
  const info = FIRE_LEVELS[level];
  return (
    <CardBox title={t("育つ焚き火")} icon="flame" iconColor="#ff7a2f" right={<Txt tone="sub" className="text-[11.5px]">{t("自分にだけ見えます")}</Txt>}>
      <View testID={`growing-fire-${level}`} className="flex-row items-center gap-[12px]" accessible accessibilityLabel={t("焚き火は「{name}」（{score} 点）", { name: t(info.label), score })}>
        <FireArt level={level} />
        <View className="flex-1 gap-[4px]">
          <Txt round className="text-[18px] font-bold">
            {t(info.label)}
          </Txt>
          <Txt tone="sub" className="text-[12.5px] leading-[18px]">
            {t(info.hint)}
          </Txt>
          <Txt tone="sub" className="text-[12px]">
            {next === null ? t("いちばん大きな焚き火です") : t("あと {n} 点で次の段", { n: next })}
          </Txt>
        </View>
      </View>
      <Txt tone="sub" className="text-[11.5px] leading-[17px]">
        {t("この 7 日の投稿・もらった反応・Zap で育ちます。放っておくと小さくなります")}
      </Txt>
    </CardBox>
  );
}

function GmStreakCard({ pubkey }: ProfileCardProps) {
  const days = useMyDays(pubkey);
  const streak = currentStreak(days, todayKey());
  const next = nextMilestone(streak.days);
  const best = longestStreak(days);
  const achOn = usePlay("achievements");
  return (
    <CardBox title={t("gm ストリーク")} icon="calendar" right={<Txt tone="sub" className="text-[11.5px]">{t("いちばん長く：{n} 日", { n: best })}</Txt>}>
      <View testID="gm-streak-card" className="flex-row items-end gap-[10px]" accessible accessibilityLabel={t("連続投稿 {n} 日", { n: streak.days })}>
        <Txt round className="text-[40px] font-bold leading-[44px]" maxFontSizeMultiplier={1.2}>
          {streak.days}
        </Txt>
        <Txt tone="sub" className="pb-[6px] text-[13px]">
          {t("日連続")}
        </Txt>
      </View>
      <Txt tone={streak.atRisk ? "hot" : "sub"} className="text-[12.5px] leading-[18px]">
        {streak.atRisk ? t("今日はまだ投稿していません。今日のうちに投稿すると続きます") : next ? t("あと {n} 日で {m} 日の節目", { n: next - streak.days, m: next }) : t("100 日をこえました。すごい！")}
      </Txt>
      {achOn ? (
        <Pressable accessibilityRole="link" accessibilityLabel={t("実績を見る")} onPress={() => router.push("/achievements")} hitSlop={8} className="self-start">
          <Txt tone="accent" className="text-[12.5px] font-bold">
            {t("実績を見る")}
          </Txt>
        </Pressable>
      ) : null}
    </CardBox>
  );
}

registerProfileCard({ id: "growingFire", flag: "growingFire", order: 10, mine: "only", Card: GrowingFireCard });
registerProfileCard({ id: "gmStreak", flag: "gmStreak", order: 11, mine: "only", Card: GmStreakCard });
