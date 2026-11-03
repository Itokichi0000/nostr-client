// 1 回きりの「出てくる」動き（iPhone・Android 版）。新しく届いた投稿・メニューのマス目・プロフィールのアイコンなど。
// React Native の Animated（useNativeDriver）で、画面の側（UI のスレッド）で動かす。動かないあいだは、動きの値を付けない
// （行ごとに Animated の部品を置かない。10-63 章）。部品の種類（Animated.View）は変えないので、中身は作り直さない。
// 「視差効果を減らす」の人には動かさない。Web 版は Enter.web.tsx（CSS のアニメーション）。値は motionTokens.ts
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Animated, Easing, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { CURVE, DISTANCE, DURATION, SPRING } from "./motionTokens";

/**
 * rise：下からふわっと（Gentle Rise）、pop：小さくからぽんっと、drop：上からすとんと落ちて少し弾む（新しい投稿の知らせ）、
 * send：下からすっと上がる（送ったメッセージ）、fade：その場で透明からふわっと（Soft Appear・Crossfade。読み込みから中身へ・タブの中身の入れ替わり）
 */
export type EnterKind = "rise" | "pop" | "drop" | "send" | "fade";

type Props = {
  /** これが変わるたびに 1 回動く。null なら動かさない */
  playKey: string | null;
  kind?: EnterKind;
  /** 動きはじめるまでの時間（順に出すとき。motionTokens の staggerDelay） */
  delay?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

function styleOf(kind: EnterKind, v: Animated.Value) {
  if (kind === "fade") return { opacity: v };
  if (kind === "pop") return { opacity: v.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] };
  if (kind === "drop")
    return {
      opacity: v.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }),
      transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-DISTANCE.drop, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }],
    };
  if (kind === "send")
    return {
      opacity: v.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 1, 1] }),
      transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [DISTANCE.send, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] }) }],
    };
  return {
    opacity: v.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 1, 1] }),
    transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [DISTANCE.rise, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [DISTANCE.appearScale, 1] }) }],
  };
}

export function Enter({ playKey, kind = "rise", delay = 0, style, children }: Props) {
  const reduced = useReducedMotion();
  const live = !!playKey && !reduced;
  const [v] = useState(() => new Animated.Value(live ? 0 : 1));
  // 種類は使い回した行で替わることがあるので、種類が替わったら作り直す（同じ種類なら同じものを使う）
  const anim = useMemo(() => styleOf(kind, v), [kind, v]);
  // 一覧の行は使い回されるので、別のものになったら最初の形に戻してから動かす（描く前に 0 にして、一瞬見えるのを防ぐ）
  const [prev, setPrev] = useState(playKey);
  if (prev !== playKey) {
    setPrev(playKey);
    if (live) v.setValue(0);
  }
  useEffect(() => {
    if (!live) return;
    const a =
      kind === "fade"
        ? Animated.timing(v, { toValue: 1, duration: DURATION.appear, easing: Easing.bezier(CURVE.out[0], CURVE.out[1], CURVE.out[2], CURVE.out[3]), delay, useNativeDriver: true })
        : Animated.spring(v, { toValue: 1, ...(kind === "rise" ? SPRING.appear : SPRING.pop), delay, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [live, playKey, kind, delay, v]);
  return <Animated.View style={[style, live ? (anim as Animated.WithAnimatedValue<ViewStyle>) : null]}>{children}</Animated.View>;
}
