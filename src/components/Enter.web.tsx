// 1 回きりの「出てくる」動きの Web 版（Mac アプリも）。ブラウザの CSS のアニメーションで動かし、JavaScript は動かさない。
// 同じ部品で次の 1 回を始めるときは、アニメーションの名前を A・B で入れ替える（名前が変わると、ブラウザは最初から動かし直す）
import { useState, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/** rise：下からふわっと、pop：小さくからぽんっと、drop：上からすとんと落ちて少し弾む（新しい投稿の知らせ）、send：下からすっと上がる（送ったメッセージ） */
export type EnterKind = "rise" | "pop" | "drop" | "send";

// 少しだけ行きすぎて、ぷにっと落ち着く（iPhone の Animated.spring とだいたい同じ）
const SPRINGY = "cubic-bezier(0.34, 1.4, 0.64, 1)";
const rise = [{ "0%": { opacity: 0, transform: "translateY(16px) scale(0.97)" }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }];
const pop = [{ "0%": { opacity: 0, transform: "scale(0.6)" }, "40%": { opacity: 1 }, "100%": { opacity: 1, transform: "scale(1)" } }];
const drop = [{ "0%": { opacity: 0, transform: "translateY(-24px) scale(0.85)" }, "30%": { opacity: 1 }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }];
const send = [{ "0%": { opacity: 0, transform: "translateY(30px) scale(0.82)" }, "25%": { opacity: 1 }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }];
const base = { animationDuration: "520ms", animationTimingFunction: SPRINGY, animationFillMode: "both", animationIterationCount: 1 };

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない
const styles = StyleSheet.create({
  riseA: { ...base, animationKeyframes: rise },
  // B は中身を少しだけ変える（同じ中身だと同じ名前になり、動き直さない）
  riseB: { ...base, animationKeyframes: [{ "0%": { opacity: 0, transform: "translateY(15px) scale(0.97)" }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }] },
  popA: { ...base, animationDuration: "480ms", animationKeyframes: pop },
  popB: { ...base, animationDuration: "480ms", animationKeyframes: [{ "0%": { opacity: 0, transform: "scale(0.62)" }, "40%": { opacity: 1 }, "100%": { opacity: 1, transform: "scale(1)" } }] },
  dropA: { ...base, animationDuration: "480ms", animationKeyframes: drop },
  dropB: { ...base, animationDuration: "480ms", animationKeyframes: [{ "0%": { opacity: 0, transform: "translateY(-23px) scale(0.85)" }, "30%": { opacity: 1 }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }] },
  sendA: { ...base, animationDuration: "460ms", animationKeyframes: send },
  sendB: { ...base, animationDuration: "460ms", animationKeyframes: [{ "0%": { opacity: 0, transform: "translateY(29px) scale(0.82)" }, "25%": { opacity: 1 }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }] },
} as unknown as Record<"riseA" | "riseB" | "popA" | "popB" | "dropA" | "dropB" | "sendA" | "sendB", ViewStyle>);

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
  const ab = state.n % 2 ? "B" : "A";
  const name = styles[`${kind}${ab}`];
  return <View style={[style, live ? name : null, live && delay ? ({ animationDelay: `${delay}ms` } as unknown as ViewStyle) : null]}>{children}</View>;
}
