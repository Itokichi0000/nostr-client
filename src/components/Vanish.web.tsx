// 1 回きりの「消える」動きの Web 版（Mac アプリも）。ブラウザの CSS の transition で動かし、終わったら onGone。
// iPhone・Android 版は Vanish.tsx（同じ長さ・同じ曲線・同じ大きさ）
import { useEffect, useRef, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { CURVE, DISTANCE, DURATION, cssCurve } from "./motionTokens";

type Props = {
  /** true になったら消える */
  gone: boolean;
  /** 消え終わった（ここで一覧から外す）。動かさない人にはすぐ呼ぶ */
  onGone?: () => void;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

const TRANSITION = {
  transitionProperty: "opacity, transform",
  transitionDuration: `${DURATION.dismiss}ms`,
  transitionTimingFunction: cssCurve(CURVE.in),
} as unknown as ViewStyle;
const GONE: ViewStyle = { opacity: 0, transform: [{ scale: DISTANCE.dismissScale }] };

export function Vanish({ gone, onGone, style, children }: Props) {
  const reduced = useReducedMotion();
  const done = useRef(onGone);
  useEffect(() => {
    done.current = onGone;
  }, [onGone]);
  useEffect(() => {
    if (!gone) return;
    if (reduced) {
      done.current?.();
      return;
    }
    // transitionend は、途中で中身が替わると来ないことがあるので、時間で終わらせる
    const t = setTimeout(() => done.current?.(), DURATION.dismiss);
    return () => clearTimeout(t);
  }, [gone, reduced]);
  return (
    <View
      pointerEvents={gone ? "none" : "auto"}
      // transition は消えるときだけ付ける（いつも付けると、使い回した行が元に戻るときに、ふわっと出直してしまう）
      style={[style, gone && !reduced ? TRANSITION : null, gone && !reduced ? GONE : null]}
    >
      {children}
    </View>
  );
}
