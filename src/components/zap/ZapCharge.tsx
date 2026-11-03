// Zap を払っているあいだの、小さな稲妻（iPhone・Android 版）。電気がたまるように、ゆっくり明るくなって少しふくらむのをくり返す。
// Zap の画面（シート）に 1 つだけ置き、払っているあいだだけ出す（一覧の行には置かない）。
// React Native の Animated（useNativeDriver）で、画面の側で動かす。「視差効果を減らす」の人には動かさない。
// Web 版は ZapCharge.web.tsx（CSS のアニメーション）
import { useEffect, useState } from "react";
import { Animated, Easing } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { ACTION_COLORS } from "@/theme/postLook";
import { CURVE } from "../motionTokens";
import { Icon } from "../icons/Icon";

/** ひと呼吸の長さ（明るくなる・戻る） */
export const CHARGE_MS = 460;

export function ZapCharge({ size = 22 }: { size?: number }) {
  const reduced = useReducedMotion();
  const [v] = useState(() => new Animated.Value(0));
  const [anim] = useState(() => ({
    opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }),
    transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.12] }) }],
  }));
  useEffect(() => {
    if (reduced) return;
    const ease = Easing.bezier(CURVE.inOut[0], CURVE.inOut[1], CURVE.inOut[2], CURVE.inOut[3]);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: CHARGE_MS, easing: ease, useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: CHARGE_MS, easing: ease, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, v]);
  return (
    <Animated.View accessible={false} style={reduced ? null : anim}>
      <Icon name="zap-filled" size={size} color={ACTION_COLORS.zap} />
    </Animated.View>
  );
}
