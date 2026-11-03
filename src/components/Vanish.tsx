// 1 回きりの「消える」動き（Soft Dismiss。iPhone・Android 版）。添付を外す・知らせを閉じる・投稿を消す、のように、
// 並んでいたものが唐突に消えないように、少し縮みながら薄くなってから本当に外す。
// gone が true になったら動き、終わったら onGone を呼ぶ（呼ばれたところで、呼んだ側が一覧から外す）。
// 動くのは押した 1 つだけで、ほかのあいだは動きの値を付けない（React Native の Animated。画面の側で動く）。
// 「視差効果を減らす」の人には動かさず、すぐ onGone。Web 版は Vanish.web.tsx（CSS の transition）
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { CURVE, DISTANCE, DURATION } from "./motionTokens";

type Props = {
  /** true になったら消える */
  gone: boolean;
  /** 消え終わった（ここで一覧から外す）。動かさない人にはすぐ呼ぶ */
  onGone?: () => void;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

export function Vanish({ gone, onGone, style, children }: Props) {
  const reduced = useReducedMotion();
  const [v] = useState(() => new Animated.Value(1));
  const [anim] = useState(() => ({ opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [DISTANCE.dismissScale, 1] }) }] }));
  const done = useRef(onGone);
  useEffect(() => {
    done.current = onGone;
  }, [onGone]);
  useEffect(() => {
    if (!gone) {
      v.setValue(1);
      return;
    }
    if (reduced) {
      done.current?.();
      return;
    }
    const a = Animated.timing(v, { toValue: 0, duration: DURATION.dismiss, easing: Easing.bezier(CURVE.in[0], CURVE.in[1], CURVE.in[2], CURVE.in[3]), useNativeDriver: true });
    a.start(({ finished }) => {
      if (finished) done.current?.();
    });
    return () => a.stop();
  }, [gone, reduced, v]);
  return (
    <Animated.View pointerEvents={gone ? "none" : "auto"} style={[style, gone ? (anim as Animated.WithAnimatedValue<ViewStyle>) : null]}>
      {children}
    </Animated.View>
  );
}
