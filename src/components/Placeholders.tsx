// 読み込み中の影（投稿の形をしたうすい行）と、何もないときの絵（丘と、まだ灯っていない狼煙）
import { useEffect, type ReactNode } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";

import type { IconName } from "./icons/Icon";
import { Button } from "./Button";
import { Txt } from "./Txt";
import { useTheme } from "@/theme/ThemeProvider";

/** 投稿の行の形をした影。ゆっくり明るさが変わる（視差効果を減らすなら止める） */
export function SkeletonRows({ count = 5 }: { count?: number }) {
  const reduced = useReducedMotion();
  const o = useSharedValue(1);
  useEffect(() => {
    if (!reduced) o.value = withRepeat(withTiming(0.45, { duration: 900 }), -1, true);
  }, [o, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  const widths = ["86%", "64%", "92%", "48%", "74%", "58%"] as const;
  return (
    <Animated.View style={style} accessibilityLabel="読み込み中" accessibilityRole="progressbar">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} className="flex-row gap-[12px] border-b border-line px-[14px] py-[14px]">
          <View className="h-[44px] w-[44px] rounded-full bg-chip" />
          <View className="flex-1 gap-[8px] pt-[4px]">
            <View className="h-[12px] w-[38%] rounded-full bg-chip" />
            <View className="h-[12px] rounded-full bg-chip" style={{ width: widths[i % widths.length] }} />
            {i % 2 === 0 ? <View className="h-[12px] w-[40%] rounded-full bg-chip" /> : null}
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

/** 何もないときの絵：丘の上に、まだ灯っていない狼煙の台と、うすいけむり */
function QuietHills() {
  const { colors } = useTheme();
  return (
    <Svg width={150} height={74} viewBox="0 0 150 74">
      <Path d="M0 58 Q38 40 75 50 T150 46 V74 H0Z" fill={colors.chip} />
      <Path d="M0 66 Q45 56 90 62 T150 60 V74 H0Z" fill={colors.line} />
      <Path d="M68 48h14l-3 -6h-8z" fill={colors.sub} opacity={0.5} />
      <Circle cx={78} cy={34} r={3.5} fill={colors.sub} opacity={0.25} />
      <Circle cx={73} cy={24} r={5} fill={colors.sub} opacity={0.18} />
      <Circle cx={80} cy={12} r={6.5} fill={colors.sub} opacity={0.12} />
    </Svg>
  );
}

/** 何もないときの表示（絵・ひとこと・必要ならボタン） */
export function EmptyState({
  title,
  body,
  action,
  children,
}: {
  title: string;
  body?: string;
  action?: { label: string; icon?: IconName; onPress: () => void };
  children?: ReactNode;
}) {
  return (
    <View className="items-center gap-[8px] px-[24px] py-[32px]">
      <QuietHills />
      <Txt round className="text-center text-[16px]">
        {title}
      </Txt>
      {body ? (
        <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
          {body}
        </Txt>
      ) : null}
      {action ? (
        <View className="pt-[6px]">
          <Button label={action.label} icon={action.icon} variant="accent" onPress={action.onPress} />
        </View>
      ) : null}
      {children}
    </View>
  );
}
