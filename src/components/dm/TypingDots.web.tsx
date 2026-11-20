// 「入力中…」の点（Web 版・Mac アプリ）：ブラウザの CSS アニメーションで動かす（cssLoop.web.ts と同じ理由で、JavaScript の毎フレームの動きにしない）
import { StyleSheet, View, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない
const styles = StyleSheet.create({
  dot: {
    opacity: 0.4,
    animationKeyframes: [
      {
        "0%": { opacity: 0.4, transform: "translateY(0px)" },
        "15%": { opacity: 0.85, transform: "translateY(-3px)" },
        "30%": { opacity: 1, transform: "translateY(-4px)" },
        "45%": { opacity: 0.4, transform: "translateY(0px)" },
        "100%": { opacity: 0.4, transform: "translateY(0px)" },
      },
    ],
    animationDuration: "1200ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
} as unknown as Record<"dot", ViewStyle>);

export function TypingDots({ color, size = 7 }: { color: string; size?: number }) {
  const reduced = useReducedMotion();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: size * 0.6, height: size * 2.4 }}>
      {[0, 1, 2].map((i) => (
        <View
          key={i}
          style={[
            { width: size, height: size, borderRadius: size / 2, backgroundColor: color },
            reduced ? { opacity: 0.7 } : [styles.dot, { animationDelay: `${i * 200}ms` } as unknown as ViewStyle],
          ]}
        />
      ))}
    </View>
  );
}
