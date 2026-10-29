// 押したときの動き（沈む・ふわっと塗る）の iPhone・Android 版。Reanimated で、画面の側（UI のスレッド）で動かす。
// Web 版（pressFx.web.tsx）は、ブラウザの CSS の transition で同じ動きにする（一覧の行に何十と並ぶので、JavaScript を動かさない）
import { useCallback, type ReactNode } from "react";
import { type StyleProp, type ViewStyle } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming, type SharedValue } from "react-native-reanimated";

import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { MOTION, SPRING } from "./motionTokens";

const SINK = { duration: MOTION.sinkMs, easing: Easing.out(Easing.quad) };

/**
 * 押すと少し沈み、離すとばねで弾んで戻る。返す onPressIn・onPressOut を Pressable に渡し、style を SquishView に付ける。
 * 押した状態で React に描き直させない（UI のスレッドで動く）ので、一覧の行に並べても重くならない
 */
export function useSquish(to: number = MOTION.press) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  const onPressIn = useCallback(() => {
    if (!reduced) scale.set(withTiming(to, SINK));
  }, [reduced, scale, to]);
  const onPressOut = useCallback(() => {
    if (!reduced) scale.set(withSpring(1, SPRING.release));
  }, [reduced, scale]);
  return { style: style as StyleProp<ViewStyle>, onPressIn, onPressOut };
}

/** useSquish の style を付けて沈ませる入れもの */
export function SquishView({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return <Animated.View style={style}>{children}</Animated.View>;
}

export type PressGlowValue = SharedValue<number>;

/**
 * 押した行をふわっと塗る（一覧の行・メニューの行）。押した瞬間にすっと濃くなり、離すとゆっくり消える（iPhone の一覧と同じ）。
 * 返す onPressIn・onPressOut を Pressable に、glow を <PressGlow> に渡す。Pressable には unstable_pressDelay を付けて、
 * スクロールしはじめただけの指で塗らないようにする
 */
export function usePressGlow() {
  const reduced = useReducedMotion();
  const glow = useSharedValue(0);
  const onPressIn = useCallback(() => {
    glow.set(reduced ? 1 : withTiming(1, { duration: 70 }));
  }, [glow, reduced]);
  const onPressOut = useCallback(() => {
    glow.set(reduced ? 0 : withTiming(0, { duration: 320, easing: Easing.out(Easing.quad) }));
  }, [glow, reduced]);
  return { glow: glow as PressGlowValue, onPressIn, onPressOut };
}

/** 行をうすく塗る地。Pressable のいちばん前（中身より奥）に置く。色は文字の色を薄くしたもの（未読の淡い地の上でも同じように見える） */
export function PressGlow({ glow, color, radius = 0 }: { glow: PressGlowValue; color?: string; radius?: number }) {
  const { colors, light } = useTheme();
  const style = useAnimatedStyle(() => ({ opacity: glow.get() }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, borderRadius: radius, backgroundColor: color ?? withAlpha(colors.fg, light ? 0.06 : 0.09) }, style]}
    />
  );
}
