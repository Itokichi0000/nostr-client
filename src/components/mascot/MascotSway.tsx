// のろしくんのゆれ（iPhone・Android）：Reanimated で、ふわっと左右に数回ゆれて止まる（ずっとは動かさない）。
// 1 つの画面に 1 人だけ置く部品なので Reanimated を使う（一覧の行には置かない）。Web 版は MascotSway.web.tsx の CSS
import { useEffect, type ReactNode } from "react";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";

/** 何回ゆれて止まるか（行って戻るを 1 回） */
export const SWAY_TIMES = 3;

export function MascotSway({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const t = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    const ease = Easing.inOut(Easing.sin);
    t.set(
      withRepeat(
        withSequence(withTiming(1, { duration: 600, easing: ease }), withTiming(-1, { duration: 1200, easing: ease }), withTiming(0, { duration: 600, easing: ease })),
        SWAY_TIMES,
        false,
      ),
    );
  }, [reduced, t]);
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.abs(t.get()) * 3 }, { rotate: `${t.get() * 4}deg` }],
  }));
  return <Animated.View style={style}>{children}</Animated.View>;
}
