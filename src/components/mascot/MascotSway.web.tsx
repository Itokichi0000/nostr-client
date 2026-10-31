// のろしくんのゆれ（Web 版・Mac アプリ）：ブラウザの CSS アニメーションで、数回ゆれて止まる（cssLoop.web.ts と同じ理由で Reanimated にしない）
import type { ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/** 何回ゆれて止まるか（行って戻るを 1 回） */
export const SWAY_TIMES = 3;

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない
const styles = StyleSheet.create({
  sway: {
    animationKeyframes: [
      {
        "0%": { transform: "translateY(0px) rotate(0deg)" },
        "25%": { transform: "translateY(-3px) rotate(4deg)" },
        "50%": { transform: "translateY(0px) rotate(0deg)" },
        "75%": { transform: "translateY(-3px) rotate(-4deg)" },
        "100%": { transform: "translateY(0px) rotate(0deg)" },
      },
    ],
    animationDuration: "2400ms",
    animationIterationCount: String(SWAY_TIMES),
    animationTimingFunction: "ease-in-out",
  },
} as unknown as Record<"sway", ViewStyle>);

export function MascotSway({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  return <View style={reduced ? undefined : styles.sway}>{children}</View>;
}
