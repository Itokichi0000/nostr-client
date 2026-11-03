// Zap を払っているあいだの、小さな稲妻（Web 版・Mac アプリ）。ブラウザの CSS のアニメーションでくり返す（JavaScript を毎フレーム動かさない）。
// 払っているあいだだけ置く。iPhone・Android 版は ZapCharge.tsx（同じ長さ・同じ大きさ）
import { StyleSheet, View, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { ACTION_COLORS } from "@/theme/postLook";
import { CURVE, cssCurve } from "../motionTokens";
import { Icon } from "../icons/Icon";

export const CHARGE_MS = 460;

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない（cssLoop.web.ts と同じ）
const styles = StyleSheet.create({
  charge: {
    animationKeyframes: [{ "0%": { opacity: 0.5, transform: "scale(0.9)" }, "100%": { opacity: 1, transform: "scale(1.12)" } }],
    animationDuration: `${CHARGE_MS}ms`,
    animationDirection: "alternate",
    animationIterationCount: "infinite",
    animationTimingFunction: cssCurve(CURVE.inOut),
  },
} as unknown as Record<"charge", ViewStyle>);

export function ZapCharge({ size = 22 }: { size?: number }) {
  const reduced = useReducedMotion();
  return (
    <View accessible={false} style={reduced ? null : styles.charge}>
      <Icon name="zap-filled" size={size} color={ACTION_COLORS.zap} />
    </View>
  );
}
