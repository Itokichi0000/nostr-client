// 押したときの動き（沈む・ふわっと塗る）の iPhone・Android 版。React Native の Animated（useNativeDriver）で、画面の側（UI のスレッド）で動かす。
// 投稿の下の操作・スタンプ・一覧の行に何十と並ぶので、Reanimated にしない。Reanimated の useAnimatedStyle は、部品ごとに
// UI のスレッドへ関数を送って見張り役（mapper）を置くので、行が出るたび・描き直すたびに手間がかかり、スクロールが重くなっていた（10-63 章）。
// Animated の値は押すまで画面の側に何も置かない。Web 版（pressFx.web.tsx）は、ブラウザの CSS の transition で同じ動きにする
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { MOTION, SPRING, pressHoldLeft } from "./motionTokens";

/**
 * 押すと少し沈み、離すとばねで弾んで戻る。返す onPressIn・onPressOut を Pressable に渡し、style を SquishView に付ける。
 * 押した状態で React に描き直させない（UI のスレッドで動く）ので、一覧の行に並べても重くならない
 */
export function useSquish(to: number = MOTION.press) {
  const reduced = useReducedMotion();
  // Animated の値は描き直しのたびに作り直さない
  const [scale] = useState(() => new Animated.Value(1));
  const [style] = useState(() => ({ transform: [{ scale }] }));
  const at = useRef(0);
  const onPressIn = useCallback(() => {
    if (reduced) return;
    at.current = Date.now();
    scale.stopAnimation();
    Animated.timing(scale, { toValue: to, duration: MOTION.sinkMs, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [reduced, scale, to]);
  const onPressOut = useCallback(() => {
    if (reduced) return;
    scale.stopAnimation();
    Animated.sequence([sinkRest(scale, to, Date.now() - at.current), Animated.spring(scale, { toValue: 1, ...SPRING.release, useNativeDriver: true })]).start();
  }, [reduced, scale, to]);
  return { style: style as unknown as StyleProp<ViewStyle>, onPressIn, onPressOut };
}

/**
 * すばやく押して離したとき（押して離すのが 1 コマ・押す前の待ちのあいだに離した）は、沈みきってから戻す。
 * 沈む途中で戻すと、ほとんど動かず「押せたのか」がわからなかった。ゆっくり押したときは何もしない（長さ 0）
 */
function sinkRest(scale: Animated.Value, to: number, elapsed: number): Animated.CompositeAnimation {
  const left = pressHoldLeft(elapsed, MOTION.sinkMs);
  return Animated.timing(scale, { toValue: to, duration: left, easing: Easing.out(Easing.quad), useNativeDriver: true });
}

/**
 * 長押しの「のぞき見」：押しているあいだ、ゆっくり沈み続け（長押しが決まるころに沈みきる）、メニューが開くとぽんと戻る
 * （iPhone の長押しメニューと同じ手ざわり）。すぐ離したとき（ふつうに押した）は、少しだけ沈んでばねで戻る。
 * 返す onPressIn・onPressOut・onLongPress を Pressable から呼び、style を SquishView に付ける
 */
export function usePeek(to: number = MOTION.peek) {
  const reduced = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(1));
  const [style] = useState(() => ({ transform: [{ scale }] }));
  const at = useRef(0);
  const onPressIn = useCallback(() => {
    if (reduced) return;
    at.current = Date.now();
    scale.stopAnimation();
    Animated.timing(scale, { toValue: to, duration: MOTION.peekMs, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [reduced, scale, to]);
  const onPressOut = useCallback(() => {
    if (reduced) return;
    scale.stopAnimation();
    // すばやく押したときは、ふつうのボタンと同じだけ沈んだのが見えてから戻す（長押しの深さまでは待たない）
    const quick = 1 - (1 - to) * 0.4;
    const left = pressHoldLeft(Date.now() - at.current, MOTION.sinkMs);
    Animated.sequence([
      Animated.timing(scale, { toValue: left > 0 ? quick : to, duration: left, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, ...SPRING.release, useNativeDriver: true }),
    ]).start();
  }, [reduced, scale, to]);
  // 長押しが決まった：持ち上げるように、少し弾んで戻る
  const onLongPress = useCallback(() => {
    if (reduced) return;
    scale.stopAnimation();
    Animated.spring(scale, { toValue: 1, ...SPRING.lift, useNativeDriver: true }).start();
  }, [reduced, scale]);
  return { style: style as unknown as StyleProp<ViewStyle>, onPressIn, onPressOut, onLongPress };
}

/** useSquish の style を付けて沈ませる入れもの */
export function SquishView({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return <Animated.View style={style as Animated.WithAnimatedValue<StyleProp<ViewStyle>>}>{children}</Animated.View>;
}

export type PressGlowValue = Animated.Value;

/**
 * 押した行をふわっと塗る（一覧の行・メニューの行）。押した瞬間にすっと濃くなり、離すとゆっくり消える（iPhone の一覧と同じ）。
 * 返す onPressIn・onPressOut を Pressable に、glow を <PressGlow> に渡す。Pressable には unstable_pressDelay を付けて、
 * スクロールしはじめただけの指で塗らないようにする
 */
export function usePressGlow() {
  const reduced = useReducedMotion();
  const [glow] = useState(() => new Animated.Value(0));
  const at = useRef(0);
  const onPressIn = useCallback(() => {
    at.current = Date.now();
    glow.stopAnimation();
    if (reduced) glow.setValue(1);
    else Animated.timing(glow, { toValue: 1, duration: MOTION.glowInMs, useNativeDriver: true }).start();
  }, [glow, reduced]);
  const onPressOut = useCallback(() => {
    glow.stopAnimation();
    if (reduced) {
      glow.setValue(0);
      return;
    }
    // すばやく触れて離したときも、一瞬は塗って見せてから消す（押す前の待ちのあいだに離すと、塗る前に消えていた）
    const left = pressHoldLeft(Date.now() - at.current);
    Animated.sequence([
      Animated.timing(glow, { toValue: 1, duration: Math.min(left, MOTION.glowInMs), useNativeDriver: true }),
      Animated.delay(Math.max(0, left - MOTION.glowInMs)),
      Animated.timing(glow, { toValue: 0, duration: MOTION.glowOutMs, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    ]).start();
  }, [glow, reduced]);
  return { glow: glow as PressGlowValue, onPressIn, onPressOut };
}

/** 行をうすく塗る地。Pressable のいちばん前（中身より奥）に置く。色は文字の色を薄くしたもの（未読の淡い地の上でも同じように見える） */
export function PressGlow({ glow, color, radius = 0 }: { glow: PressGlowValue; color?: string; radius?: number }) {
  const { colors, light } = useTheme();
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        borderRadius: radius,
        backgroundColor: color ?? withAlpha(colors.fg, light ? 0.06 : 0.09),
        opacity: glow,
      }}
    />
  );
}
