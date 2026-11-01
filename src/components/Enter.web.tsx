// 1 回きりの「出てくる」動きの Web 版（Mac アプリも）。ブラウザの CSS のアニメーションで動かし、JavaScript は動かさない。
// 同じ部品で次の 1 回を始めるときは、アニメーションの名前を A・B で入れ替える（名前が変わると、ブラウザは最初から動かし直す）
import { useState, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

export type EnterKind = "rise" | "pop";

// 少しだけ行きすぎて、ぷにっと落ち着く（iPhone の Animated.spring とだいたい同じ）
const SPRINGY = "cubic-bezier(0.34, 1.4, 0.64, 1)";
const rise = [{ "0%": { opacity: 0, transform: "translateY(16px) scale(0.97)" }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }];
const pop = [{ "0%": { opacity: 0, transform: "scale(0.6)" }, "40%": { opacity: 1 }, "100%": { opacity: 1, transform: "scale(1)" } }];
const base = { animationDuration: "520ms", animationTimingFunction: SPRINGY, animationFillMode: "both", animationIterationCount: 1 };

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない
const styles = StyleSheet.create({
  riseA: { ...base, animationKeyframes: rise },
  // B は中身を少しだけ変える（同じ中身だと同じ名前になり、動き直さない）
  riseB: { ...base, animationKeyframes: [{ "0%": { opacity: 0, transform: "translateY(15px) scale(0.97)" }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }] },
  popA: { ...base, animationDuration: "480ms", animationKeyframes: pop },
  popB: { ...base, animationDuration: "480ms", animationKeyframes: [{ "0%": { opacity: 0, transform: "scale(0.62)" }, "40%": { opacity: 1 }, "100%": { opacity: 1, transform: "scale(1)" } }] },
} as unknown as Record<"riseA" | "riseB" | "popA" | "popB", ViewStyle>);

type Props = {
  /** これが変わるたびに 1 回動く。null なら動かさない */
  playKey: string | null;
  kind?: EnterKind;
  /** 動きはじめるまでの時間（順に出すとき） */
  delay?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

export function Enter({ playKey, kind = "rise", delay = 0, style, children }: Props) {
  const reduced = useReducedMotion();
  const [state, setState] = useState({ key: playKey, n: 0 });
  if (state.key !== playKey) setState({ key: playKey, n: state.n + 1 });
  const live = !!playKey && !reduced;
  const name = kind === "pop" ? (state.n % 2 ? styles.popB : styles.popA) : state.n % 2 ? styles.riseB : styles.riseA;
  return <View style={[style, live ? name : null, live && delay ? ({ animationDelay: `${delay}ms` } as unknown as ViewStyle) : null]}>{children}</View>;
}
