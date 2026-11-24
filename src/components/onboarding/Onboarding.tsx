// はじめて開いたときの使い方ガイド（src/help/guide.json の steps）。1 枚ずつ横にめくるカードで、「次へ」「スキップ」「はじめる」。
// 終わったら lib/onboarding.ts に覚え、ログイン画面（利用規約への同意）へ進む。あとから見るときは /help（左上の Noroshi・メニュー）
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, FadeOut, useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "@/components/icons/Icon";
import { Squish } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { guideText, type GuideStep } from "@/lib/help";
import { finishOnboarding } from "@/lib/onboarding";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";

/** 1 枚のカードの絵：色の丸の中にアイコン、まわりに小さなけむりの玉 */
export function StepArt({ step, size = 132 }: { step: GuideStep; size?: number }) {
  const puff = (s: number, x: number, y: number, a: number) => (
    <View style={{ position: "absolute", left: x, top: y, width: s, height: s, borderRadius: s / 2, backgroundColor: withAlpha(step.color, a) }} />
  );
  return (
    <View style={{ width: size * 1.5, height: size * 1.25, alignItems: "center", justifyContent: "center" }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {puff(size * 0.34, size * 0.02, size * 0.1, 0.18)}
      {puff(size * 0.22, size * 1.2, size * 0.02, 0.22)}
      {puff(size * 0.16, size * 1.28, size * 0.9, 0.16)}
      {puff(size * 0.12, size * 0.12, size * 0.98, 0.2)}
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: step.color, alignItems: "center", justifyContent: "center" }}>
        <Icon name={step.icon} size={Math.round(size * 0.44)} color="#fff" weight={2.2} />
      </View>
    </View>
  );
}

function Dots({ count, at, onPick }: { count: number; at: number; onPick: (i: number) => void }) {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-center justify-center" accessibilityRole="tablist">
      {Array.from({ length: count }, (_, i) => (
        // 押す場所は点より大きく（幅 24・高さ 32。となりと重ならないよう、すき間なしで並べる）。点の色は中の View に
        <Pressable
          key={i}
          accessibilityRole="tab"
          accessibilityLabel={t("{n} 枚目", { n: i + 1 })}
          accessibilityState={{ selected: i === at }}
          onPress={() => onPick(i)}
          className="items-center justify-center"
          style={{ width: i === at ? 34 : 24, height: 32 }}
        >
          <View style={{ width: i === at ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: i === at ? colors.accent : colors.line }} />
        </Pressable>
      ))}
    </View>
  );
}

/** はじめて開いたときに、画面いっぱいに出す */
export function OnboardingGuide({ top }: { /** 見出しの段の真ん中に置くもの（言葉の切り替え） */ top?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const steps = guideText().steps;
  const [at, setAt] = useState(0);
  const step = steps[at];
  const last = at === steps.length - 1;
  const go = (i: number) => {
    feedback.tap();
    setAt(Math.max(0, Math.min(steps.length - 1, i)));
  };
  const done = () => {
    feedback.send();
    finishOnboarding();
  };
  return (
    <View className="absolute inset-0 bg-page" style={{ paddingTop: insets.top, paddingBottom: insets.bottom + 12, zIndex: 50 }} accessibilityViewIsModal>
      {/* 左右は同じ幅で伸ばし、真ん中（言葉の切り替え）がずれないように。最後の 1 枚（スキップなし）でも右の場所は残る */}
      <View className="flex-row items-center gap-[8px] px-[16px] py-[4px]" style={{ minHeight: 44 }}>
        <View className="flex-1 flex-row">
          <Txt tone="sub" className="text-[13px] font-bold">
            {at + 1} / {steps.length}
          </Txt>
        </View>
        {top}
        <View className="flex-1 flex-row justify-end">
          {!last ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("使い方をとばす")} hitSlop={10} onPress={done} className="min-h-[36px] justify-center px-[6px] py-[4px]">
              <Txt tone="sub" className="text-[14px] font-bold">
                {t("スキップ")}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      </View>
      {/* 1 枚ずつ。押した向きにふわっと入れ替える */}
      {/* Animated.View には className が効かないので、並びは style で付ける */}
      <Animated.View
        key={at}
        entering={reduced ? undefined : FadeIn.duration(220)}
        exiting={reduced ? undefined : FadeOut.duration(120)}
        style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 22, paddingHorizontal: 28 }}
      >
        <StepArt step={step} />
        <Txt round accessibilityRole="header" className="text-center text-[24px]">
          {step.title}
        </Txt>
        <Txt className="max-w-[420px] text-center text-[15px] leading-[24px]" tone="sub">
          {step.body}
        </Txt>
      </Animated.View>
      <View className="gap-[18px] px-[24px]">
        <Dots count={steps.length} at={at} onPick={go} />
        <View className="flex-row gap-[10px]" style={{ maxWidth: 420, width: "100%", alignSelf: "center" }}>
          {at > 0 ? (
            <Squish accessibilityRole="button" accessibilityLabel={t("前へ")} onPress={() => go(at - 1)} className="h-[52px] w-[52px]" faceStyle={{ flex: 1, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: "transparent", borderWidth: 1.5, borderColor: colors.line }}>
              <Icon name="chevron-left" size={22} tone="fg" />
            </Squish>
          ) : null}
          <Squish
            accessibilityRole="button"
            accessibilityLabel={last ? t("はじめる") : t("次へ")}
            onPress={last ? done : () => go(at + 1)}
            className="h-[52px] flex-1"
            faceStyle={{ flex: 1, borderRadius: 26, borderBottomLeftRadius: 8, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8, backgroundColor: step.color }}
          >
            <Txt className="text-[16px] font-bold" style={{ color: "#fff" }}>
              {last ? t("はじめる") : t("次へ")}
            </Txt>
            <Icon name={last ? "flame" : "chevron-right"} size={18} color="#fff" />
          </Squish>
        </View>
      </View>
    </View>
  );
}
