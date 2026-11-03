// 1 回きりの「出てくる」動きの Web 版（Mac アプリも）。ブラウザの CSS のアニメーションで動かし、JavaScript は動かさない。
// 同じ部品で次の 1 回を始めるときは、アニメーションの名前を A・B で入れ替える（名前が変わると、ブラウザは最初から動かし直す）。
// 値は motionTokens.ts（iPhone・Android 版の Enter.tsx と同じ距離・同じ曲線）
import { useState, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { CURVE, DISTANCE, DURATION, cssCurve } from "./motionTokens";

/**
 * rise：下からふわっと（Gentle Rise）、pop：小さくからぽんっと、drop：上からすとんと落ちて少し弾む（新しい投稿の知らせ）、
 * send：下からすっと上がる（送ったメッセージ）、fade：その場で透明からふわっと（Soft Appear・Crossfade）
 */
export type EnterKind = "rise" | "pop" | "drop" | "send" | "fade";

// ばねの動きは、少しだけ行きすぎて落ち着く曲線で（iPhone の Animated.spring とだいたい同じ）
const SPRINGY = cssCurve(CURVE.springy);
const OUT = cssCurve(CURVE.out);
/** B は中身を少しだけ変える（同じ中身だと同じ名前になり、動き直さない） */
const twin = (d: number) => d - 0.5;
const rise = (d: number) => [{ "0%": { opacity: 0, transform: `translateY(${d}px) scale(${DISTANCE.appearScale})` }, "60%": { opacity: 1 }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }];
const pop = (s: number) => [{ "0%": { opacity: 0, transform: `scale(${s})` }, "40%": { opacity: 1 }, "100%": { opacity: 1, transform: "scale(1)" } }];
const drop = (d: number) => [{ "0%": { opacity: 0, transform: `translateY(-${d}px) scale(0.85)` }, "30%": { opacity: 1 }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }];
const send = (d: number) => [{ "0%": { opacity: 0, transform: `translateY(${d}px) scale(0.82)` }, "25%": { opacity: 1 }, "100%": { opacity: 1, transform: "translateY(0px) scale(1)" } }];
const fade = (o: number) => [{ "0%": { opacity: o }, "100%": { opacity: 1 } }];
const base = { animationTimingFunction: SPRINGY, animationFillMode: "both", animationIterationCount: 1 };
const springy = (ms: number) => ({ ...base, animationDuration: `${ms}ms` });
const smooth = (ms: number) => ({ ...base, animationTimingFunction: OUT, animationDuration: `${ms}ms` });
// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない
const styles = StyleSheet.create({
  riseA: { ...smooth(DURATION.rise + 120), animationKeyframes: rise(DISTANCE.rise) },
  riseB: { ...smooth(DURATION.rise + 120), animationKeyframes: rise(twin(DISTANCE.rise)) },
  popA: { ...springy(480), animationKeyframes: pop(0.6) },
  popB: { ...springy(480), animationKeyframes: pop(0.62) },
  dropA: { ...springy(480), animationKeyframes: drop(DISTANCE.drop) },
  dropB: { ...springy(480), animationKeyframes: drop(twin(DISTANCE.drop)) },
  sendA: { ...springy(460), animationKeyframes: send(DISTANCE.send) },
  sendB: { ...springy(460), animationKeyframes: send(twin(DISTANCE.send)) },
  fadeA: { ...smooth(DURATION.appear), animationKeyframes: fade(0) },
  fadeB: { ...smooth(DURATION.appear), animationKeyframes: fade(0.01) },
} as unknown as Record<`${EnterKind}${"A" | "B"}`, ViewStyle>);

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
