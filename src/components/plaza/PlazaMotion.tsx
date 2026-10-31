// iPhone・Android 版の、広場の人の動き（Reanimated。画面の側で動くので軽い）。
// Web 版は PlazaMotion.web.tsx（ブラウザの CSS で動かす。Reanimated の Web 版は、動く部品ごとに毎フレーム JavaScript を動かすため）
import { useEffect, type ReactNode } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";

type WalkerProps = {
  x: number;
  y: number;
  /** 今の場所まで歩く時間（0 ならすぐ） */
  dur: number;
  zIndex: number;
  children: ReactNode;
};

/** 広場の中の 1 人の置き場所。x・y が変わると、dur をかけてまっすぐ歩く */
export function Walker({ x, y, dur, zIndex, children }: WalkerProps) {
  const reduced = useReducedMotion();
  const tx = useSharedValue(x);
  const ty = useSharedValue(y);
  useEffect(() => {
    if (reduced || dur <= 0) {
      tx.value = x;
      ty.value = y;
      return;
    }
    tx.value = withTiming(x, { duration: dur, easing: Easing.linear });
    ty.value = withTiming(y, { duration: dur, easing: Easing.linear });
  }, [x, y, dur, reduced, tx, ty]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }, { translateY: ty.value }] }));
  return <Animated.View style={[{ position: "absolute", left: 0, top: 0, zIndex }, style]}>{children}</Animated.View>;
}

/** 歩いているあいだの足踏み（左右の足を交互に上げる）と、体の小さな上下。止まっているときはゆっくり息をする */
export function Steps({
  walking,
  paused,
  feet,
  children,
}: {
  walking: boolean;
  paused: boolean;
  /** 左の足・右の足 */
  feet: [ReactNode, ReactNode];
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const phase = useSharedValue(0);
  const breath = useSharedValue(0);
  useEffect(() => {
    cancelAnimation(phase);
    cancelAnimation(breath);
    phase.value = 0;
    breath.value = 0;
    if (reduced || paused) return;
    // 歩くときは -1（右足が上）〜 1（左足が上）を行き来する。止まっていれば 0（両足が下）
    if (walking)
      phase.value = withRepeat(
        withSequence(withTiming(1, { duration: 150 }), withTiming(-1, { duration: 300 }), withTiming(0, { duration: 150 })),
        -1,
      );
    else breath.value = withRepeat(withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.sin) }), -1, true);
  }, [walking, paused, reduced, phase, breath]);
  const left = useAnimatedStyle(() => ({ transform: [{ translateY: -3 * Math.max(0, phase.value) }] }));
  const right = useAnimatedStyle(() => ({ transform: [{ translateY: -3 * Math.max(0, -phase.value) }] }));
  const body = useAnimatedStyle(() => ({
    transform: [{ translateY: -1.5 * Math.abs(phase.value) }, { scaleY: 1 + 0.025 * breath.value }],
  }));
  return (
    <View style={{ alignItems: "center" }}>
      <Animated.View style={[{ alignItems: "center", transformOrigin: "bottom" }, body]}>{children}</Animated.View>
      <View style={{ flexDirection: "row", gap: 6, marginTop: -3 }}>
        <Animated.View style={left}>{feet[0]}</Animated.View>
        <Animated.View style={right}>{feet[1]}</Animated.View>
      </View>
    </View>
  );
}

/** 1 回だけの演出（ハート・稲妻・びっくり）：下からふわっと上がって消える */
export function FloatUp({ play, rise = 34, duration = 1100, children }: { play: number; rise?: number; duration?: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (!play) return;
    p.value = 0;
    p.value = withTiming(1, { duration: reduced ? 1 : duration, easing: Easing.out(Easing.cubic) });
  }, [play, reduced, duration, p]);
  const style = useAnimatedStyle(() => ({
    opacity: p.value < 0.7 ? 1 : (1 - p.value) / 0.3,
    transform: [{ translateY: -rise * p.value }, { scale: 0.6 + 0.5 * Math.min(1, p.value * 3) }],
  }));
  if (!play) return null;
  return (
    <Animated.View pointerEvents="none" style={style}>
      {children}
    </Animated.View>
  );
}

/** 新しい投稿をしたとき・話しかけられたとき・話の輪で話しはじめたときの小さなジャンプ。small はうなずき（話を聞いている人） */
export function Hop({ play, small = false, children }: { play: number; small?: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const y = useSharedValue(0);
  useEffect(() => {
    if (!play || reduced) return;
    const up = small ? -4 : -9;
    y.value = withSequence(withTiming(up, { duration: small ? 120 : 140, easing: Easing.out(Easing.quad) }), withTiming(0, { duration: small ? 160 : 220, easing: Easing.in(Easing.quad) }));
  }, [play, small, reduced, y]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** 焚き火の炎のゆらめき */
export function Flicker({ paused, children }: { paused: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const v = useSharedValue(0);
  useEffect(() => {
    cancelAnimation(v);
    v.value = 0;
    if (reduced || paused) return;
    v.value = withRepeat(withTiming(1, { duration: 520, easing: Easing.inOut(Easing.sin) }), -1, true);
  }, [paused, reduced, v]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: 1 + 0.08 * v.value }, { scaleX: 1 - 0.04 * v.value }] }));
  return <Animated.View style={[{ transformOrigin: "bottom" }, style]}>{children}</Animated.View>;
}

/** 夜空の花火 1 つ：period ミリ秒ごとに、delay だけずらして、ぱっと開いて消える（縁日の夜） */
export function BurstLoop({ delay, period, paused, children }: { delay: number; period: number; paused: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const p = useSharedValue(1);
  useEffect(() => {
    cancelAnimation(p);
    p.value = 1;
    if (reduced || paused) return;
    const open = 1700;
    p.value = withDelay(
      delay,
      withRepeat(withSequence(withTiming(0, { duration: 0 }), withTiming(1, { duration: open, easing: Easing.out(Easing.cubic) }), withDelay(Math.max(0, period - open), withTiming(1, { duration: 0 }))), -1),
    );
  }, [delay, period, paused, reduced, p]);
  const style = useAnimatedStyle(() => ({
    opacity: p.value < 0.12 ? p.value / 0.12 : p.value > 0.65 ? Math.max(0, (1 - p.value) / 0.35) : 1,
    transform: [{ scale: 0.2 + 0.9 * p.value }],
  }));
  return (
    <Animated.View pointerEvents="none" style={style}>
      {children}
    </Animated.View>
  );
}

/** 降る雪：中身（高さ height の 2 枚重ね）を、period ミリ秒で 1 枚分ずつ下へずらし続ける */
export function FallLoop({ height, period, paused, children }: { height: number; period: number; paused: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const y = useSharedValue(-height);
  useEffect(() => {
    cancelAnimation(y);
    y.value = -height;
    if (reduced || paused) return;
    y.value = withRepeat(withTiming(0, { duration: period, easing: Easing.linear }), -1);
  }, [height, period, paused, reduced, y]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return (
    <Animated.View pointerEvents="none" style={style}>
      {children}
    </Animated.View>
  );
}
