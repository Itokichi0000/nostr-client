// 1 回きりの「出てくる」動き（iPhone・Android 版）。新しく届いた投稿・メニューのマス目・プロフィールのアイコンなど。
// React Native の Animated（useNativeDriver）で、画面の側（UI のスレッド）で動かす。動かないあいだは、動きの値を付けない
// （行ごとに Animated の部品を置かない。10-63 章）。部品の種類（Animated.View）は変えないので、中身は作り直さない。
// 「視差効果を減らす」の人には動かさない。Web 版は Enter.web.tsx（CSS のアニメーション）
import { useEffect, useState, type ReactNode } from "react";
import { Animated, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/** rise：下からふわっと、pop：小さくからぽんっと、drop：上からすとんと落ちて少し弾む（新しい投稿の知らせ）、send：下からすっと上がる（送ったメッセージ） */
export type EnterKind = "rise" | "pop" | "drop" | "send";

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
  const live = !!playKey && !reduced;
  const [v] = useState(() => new Animated.Value(live ? 0 : 1));
  const [anim] = useState(() =>
    kind === "pop"
      ? { opacity: v.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }
      : kind === "drop"
        ? { opacity: v.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }), transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }] }
        : kind === "send"
          ? { opacity: v.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 1, 1] }), transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [30, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] }) }] }
        : { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }] },
  );
  // 一覧の行は使い回されるので、別のものになったら最初の形に戻してから動かす（描く前に 0 にして、一瞬見えるのを防ぐ）
  const [prev, setPrev] = useState(playKey);
  if (prev !== playKey) {
    setPrev(playKey);
    if (live) v.setValue(0);
  }
  useEffect(() => {
    if (!live) return;
    const a =
      kind === "pop" || kind === "drop" || kind === "send"
        ? Animated.spring(v, { toValue: 1, damping: 11, stiffness: 260, mass: 0.7, delay, useNativeDriver: true })
        : Animated.spring(v, { toValue: 1, damping: 17, stiffness: 200, mass: 0.8, delay, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [live, playKey, kind, delay, v]);
  return <Animated.View style={[style, live ? (anim as Animated.WithAnimatedValue<ViewStyle>) : null]}>{children}</Animated.View>;
}
