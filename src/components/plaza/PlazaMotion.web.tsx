// Web 版の、広場の人の動き。歩く・足踏み・息・演出を、ブラウザの CSS（transition・animation）で動かす。
// Reanimated の Web 版は、動く部品 1 つごとに毎フレーム JavaScript を動かすので、20 人がずっと動く広場では使わない（cssLoop.web.ts と同じ理由）
import { type ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない
const styles = StyleSheet.create({
  footL: {
    animationKeyframes: [{ "0%": { transform: [{ translateY: 0 }] }, "25%": { transform: [{ translateY: -3 }] }, "50%": { transform: [{ translateY: 0 }] }, "100%": { transform: [{ translateY: 0 }] } }],
    animationDuration: "600ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "linear",
  },
  footR: {
    animationKeyframes: [{ "0%": { transform: [{ translateY: 0 }] }, "50%": { transform: [{ translateY: 0 }] }, "75%": { transform: [{ translateY: -3 }] }, "100%": { transform: [{ translateY: 0 }] } }],
    animationDuration: "600ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "linear",
  },
  bob: {
    animationKeyframes: [{ "0%": { transform: [{ translateY: 0 }] }, "25%": { transform: [{ translateY: -1.5 }] }, "50%": { transform: [{ translateY: 0 }] }, "75%": { transform: [{ translateY: -1.5 }] }, "100%": { transform: [{ translateY: 0 }] } }],
    animationDuration: "600ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "linear",
  },
  breath: {
    animationKeyframes: [{ "0%": { transform: [{ scaleY: 1 }] }, "50%": { transform: [{ scaleY: 1.025 }] }, "100%": { transform: [{ scaleY: 1 }] } }],
    animationDuration: "3000ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
  float: {
    animationKeyframes: [
      {
        "0%": { opacity: 1, transform: [{ translateY: 0 }, { scale: 0.6 }] },
        "30%": { opacity: 1, transform: [{ translateY: -12 }, { scale: 1.1 }] },
        "70%": { opacity: 1 },
        "100%": { opacity: 0, transform: [{ translateY: -34 }, { scale: 1.1 }] },
      },
    ],
    animationDuration: "1100ms",
    animationFillMode: "forwards",
    animationTimingFunction: "ease-out",
  },
  flicker: {
    animationKeyframes: [{ "0%": { transform: [{ scaleY: 1 }, { scaleX: 1 }] }, "50%": { transform: [{ scaleY: 1.08 }, { scaleX: 0.96 }] }, "100%": { transform: [{ scaleY: 1 }, { scaleX: 1 }] } }],
    animationDuration: "1040ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
  hop: {
    animationKeyframes: [{ "0%": { transform: [{ translateY: 0 }] }, "40%": { transform: [{ translateY: -9 }] }, "100%": { transform: [{ translateY: 0 }] } }],
    animationDuration: "360ms",
    animationTimingFunction: "ease-out",
  },
  nod: {
    animationKeyframes: [{ "0%": { transform: [{ translateY: 0 }] }, "40%": { transform: [{ translateY: -4 }] }, "100%": { transform: [{ translateY: 0 }] } }],
    animationDuration: "280ms",
    animationTimingFunction: "ease-out",
  },
  // 夜空の花火：ぱっと開いて消える（animationDuration と animationDelay は花火ごとに上書きする）
  burst: {
    opacity: 0,
    animationKeyframes: [
      {
        "0%": { opacity: 0, transform: [{ scale: 0.2 }] },
        "4%": { opacity: 1, transform: [{ scale: 0.45 }] },
        "18%": { opacity: 1, transform: [{ scale: 1 }] },
        "28%": { opacity: 0, transform: [{ scale: 1.1 }] },
        "100%": { opacity: 0, transform: [{ scale: 1.1 }] },
      },
    ],
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-out",
    animationFillMode: "both",
  },
  // 降る雪：2 枚重ねの中身を、1 枚分ずつ下へ
  fall: {
    animationKeyframes: [{ "0%": { transform: [{ translateY: "-50%" }] }, "100%": { transform: [{ translateY: "0%" }] } }],
    animationIterationCount: "infinite",
    animationTimingFunction: "linear",
  },
} as unknown as Record<"footL" | "footR" | "bob" | "breath" | "float" | "flicker" | "hop" | "nod" | "burst" | "fall", ViewStyle>);

type WalkerProps = { x: number; y: number; dur: number; zIndex: number; children: ReactNode };

/** 広場の中の 1 人の置き場所。x・y が変わると、dur をかけてまっすぐ歩く（CSS の transition） */
export function Walker({ x, y, dur, zIndex, children }: WalkerProps) {
  const reduced = useReducedMotion();
  return (
    <View
      style={
        {
          position: "absolute",
          left: 0,
          top: 0,
          zIndex,
          transform: [{ translateX: x }, { translateY: y }],
          transitionProperty: "transform",
          transitionDuration: `${reduced ? 0 : Math.max(0, dur)}ms`,
          transitionTimingFunction: "linear",
        } as ViewStyle
      }
    >
      {children}
    </View>
  );
}

export function Steps({
  walking,
  paused,
  feet,
  children,
}: {
  walking: boolean;
  paused: boolean;
  feet: [ReactNode, ReactNode];
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const still = reduced || paused;
  return (
    <View style={{ alignItems: "center" }}>
      <View style={[{ alignItems: "center", transformOrigin: "bottom" } as ViewStyle, still ? null : walking ? styles.bob : styles.breath]}>{children}</View>
      <View style={{ flexDirection: "row", gap: 6, marginTop: -3 }}>
        <View style={!still && walking ? styles.footL : null}>{feet[0]}</View>
        <View style={!still && walking ? styles.footR : null}>{feet[1]}</View>
      </View>
    </View>
  );
}

/** 1 回だけの演出（play が変わるたびに、作り直して頭から動かす） */
export function FloatUp({ play, children }: { play: number; rise?: number; duration?: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  if (!play) return null;
  return (
    <View key={play} pointerEvents="none" style={reduced ? { opacity: 0 } : styles.float}>
      {children}
    </View>
  );
}

export function Hop({ play, small = false, children }: { play: number; small?: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <View key={play} style={play && !reduced ? (small ? styles.nod : styles.hop) : undefined}>
      {children}
    </View>
  );
}

/** 焚き火の炎のゆらめき */
export function Flicker({ paused, children }: { paused: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  return <View style={[{ transformOrigin: "bottom" } as ViewStyle, reduced || paused ? null : styles.flicker]}>{children}</View>;
}

/** 夜空の花火 1 つ（ブラウザの CSS で。JavaScript は動かない） */
export function BurstLoop({ delay, period, paused, children }: { delay: number; period: number; paused: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  if (reduced || paused) return null;
  return (
    <View pointerEvents="none" style={[styles.burst, { animationDuration: `${period}ms`, animationDelay: `${delay}ms` } as unknown as ViewStyle]}>
      {children}
    </View>
  );
}

/** 降る雪（ブラウザの CSS で） */
export function FallLoop({ period, paused, children }: { height: number; period: number; paused: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <View pointerEvents="none" style={[reduced || paused ? { transform: [{ translateY: "-50%" }] } : styles.fall, { animationDuration: `${period}ms` } as unknown as ViewStyle]}>
      {children}
    </View>
  );
}
