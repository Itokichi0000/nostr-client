// 水槽モードの魚の泳ぎ（iPhone・Android 版）。React Native の Animated（useNativeDriver）で、UI のスレッドで左右に往復させる。
// 1 つの値（0→1 をくり返す）から、横の位置と向き（右へ行くときは右向き、戻るときは左向き）を作る。Reanimated にしない（10-63 章）。
// paused（見えていない・アプリが裏・視差効果を減らす）のあいだは止める。Web 版は Swim.web.tsx（CSS）
import { useEffect, useState, type ReactNode } from "react";
import { Animated, Easing } from "react-native";

/** fish：向きを入れ替える絵。label：向きを変えずに一緒に動く名札 */
export function Swim({ distance, seconds, delayMs, paused, fish, label }: { distance: number; seconds: number; delayMs: number; paused: boolean; fish: ReactNode; label: ReactNode }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (paused || distance <= 0) return;
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: seconds * 2000, easing: Easing.linear, useNativeDriver: true }));
    const timer = setTimeout(() => loop.start(), delayMs);
    return () => {
      clearTimeout(timer);
      loop.stop();
    };
  }, [paused, distance, seconds, delayMs, v]);
  const translateX = v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, Math.max(0, distance), 0] });
  const scaleX = v.interpolate({ inputRange: [0, 0.499, 0.5, 1], outputRange: [1, 1, -1, -1] });
  return (
    <Animated.View style={{ transform: [{ translateX }], alignItems: "center", alignSelf: "flex-start" }}>
      <Animated.View style={{ transform: [{ scaleX }] }}>{fish}</Animated.View>
      {label}
    </Animated.View>
  );
}
