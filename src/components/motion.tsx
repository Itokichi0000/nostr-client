// 動きは「コマ送り」（CSS の steps のような段階的な動き）。視差効果を減らす設定ならすぐ最終状態にする
import { useEffect, type ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

export const STEP_FRAMES = 4;
export const STEP_DURATION = 160;

/** マウント時にウィンドウが段階的に開く */
export function StepOpen({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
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

  const animated = useAnimatedStyle(() => ({
    opacity: progress.value === 0 ? 0 : 1,
    transform: [{ scaleY: 0.25 + 0.75 * progress.value }, { scaleX: 0.85 + 0.15 * progress.value }],
  }));

  return <Animated.View style={[style, animated]}>{children}</Animated.View>;
}
