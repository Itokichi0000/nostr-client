// 動きは「コマ送り」（CSS の steps のような段階的な動き）。視差効果を減らす設定ならすぐ最終状態にする
import { useEffect, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useTheme } from "@/theme/ThemeProvider";

export const STEP_FRAMES = 4;
export const STEP_DURATION = 160;

/**
 * マウント時にウィンドウが上から段階的に描かれる。
 * 中身そのものは動かさず、上にかぶせた幕を 4 コマで縮める（一覧の幅・高さの計測をずらさないため）
 */
export function StepOpen({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    progress.value = withTiming(1, {
      duration: STEP_DURATION,
      easing: Easing.steps(STEP_FRAMES, true),
    });
  }, [progress, reduced]);

  const curtain = useAnimatedStyle(() => ({
    height: `${(1 - progress.value) * 100}%`,
  }));

  return (
    <View style={style}>
      {children}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { top: undefined, bottom: 0, backgroundColor: colors["bg-lo"] }, curtain]}
      />
    </View>
  );
}
