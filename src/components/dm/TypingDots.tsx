// 「入力中…」の点（iPhone・Android）：3 つの点が順に浮かぶ。React Native の Animated（useNativeDriver）で、画面の側で動かす。
// 出ているあいだだけ動き、視差効果を減らすがオンなら止まる。Web 版は TypingDots.web.tsx（CSS）
import { useEffect, useState } from "react";
import { Animated, Easing, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/** 1 回りの長さ */
const CYCLE_MS = 1200;

export function TypingDots({ color, size = 7 }: { color: string; size?: number }) {
  const reduced = useReducedMotion();
  const [t] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return undefined;
    const loop = Animated.loop(Animated.timing(t, { toValue: 1, duration: CYCLE_MS, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [reduced, t]);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: size * 0.6, height: size * 2.4 }}>
      {[0, 1, 2].map((i) => {
        // 点ごとに 1/6 ずつずらして、浮かんで戻る（easing は渡さず、区切りを増やしてなめらかに見せる）
        const a = i / 6;
        const range = [0, a, a + 0.12, a + 0.24, a + 0.36, 1];
        const lift = reduced ? 0 : t.interpolate({ inputRange: range, outputRange: [0, 0, -size * 0.45, -size * 0.6, 0, 0] });
        const opacity = reduced ? 0.7 : t.interpolate({ inputRange: range, outputRange: [0.4, 0.4, 0.85, 1, 0.4, 0.4] });
        return <Animated.View key={i} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity, transform: [{ translateY: lift }] }} />;
      })}
    </View>
  );
}
