// 水槽モードの魚の泳ぎ（Web 版）。ずっと続く動きなので、ブラウザの CSS アニメーションで動かす（Reanimated の Web 版は
// 動く部品ごとに毎フレーム JavaScript を動かすため。cssLoop.web.ts と同じ理由）。
// 外の箱が left を 0% → 100% → 0%（幅は泳げる長さ）、中の箱が向きを入れ替える。どちらも同じ長さ・同じ遅れで動かす。paused のあいだは止める
import { type ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない
const styles = StyleSheet.create({
  move: {
    position: "absolute",
    top: 0,
    animationKeyframes: [{ "0%": { left: "0%" }, "50%": { left: "100%" }, "100%": { left: "0%" } }],
    animationIterationCount: "infinite",
    animationTimingFunction: "linear",
  },
  face: {
    animationKeyframes: [
      { "0%": { transform: [{ scaleX: 1 }] }, "49.9%": { transform: [{ scaleX: 1 }] }, "50%": { transform: [{ scaleX: -1 }] }, "99.9%": { transform: [{ scaleX: -1 }] }, "100%": { transform: [{ scaleX: 1 }] } },
    ],
    animationIterationCount: "infinite",
    animationTimingFunction: "linear",
  },
} as unknown as Record<"move" | "face", ViewStyle>);

/** fish：向きを入れ替える絵。label：向きを変えずに一緒に動く名札 */
export function Swim({ distance, seconds, delayMs, paused, fish, label }: { distance: number; seconds: number; delayMs: number; paused: boolean; fish: ReactNode; label: ReactNode }) {
  const timing = { animationDuration: `${seconds * 2}s`, animationDelay: `${delayMs}ms`, animationPlayState: paused ? "paused" : "running" } as unknown as ViewStyle;
  // 泳げる長さの箱の中を、left で動かす
  return (
    <View style={{ width: Math.max(0, distance), height: 1, position: "relative" }}>
      <View style={[styles.move, timing, { alignItems: "center" }]}>
        <View style={[styles.face, timing]}>{fish}</View>
        {label}
      </View>
    </View>
  );
}
