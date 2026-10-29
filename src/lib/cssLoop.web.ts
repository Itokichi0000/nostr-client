// Web 版だけ：ずっとくり返す動き（星のまたたき・読み込み中の影）を、ブラウザの CSS アニメーションで動かす。
// Reanimated の Web 版は、動きのある部品 1 つごとに毎フレーム JavaScript を動かすので、
// くり返し続ける動きに使うと、何もしていないあいだも CPU を使い続ける（画面の合成も毎フレームやり直しになる）
import { StyleSheet, type ViewStyle } from "react-native";

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない（その場で書いたスタイルでは効かない）
const styles = StyleSheet.create({
  twinkle: {
    opacity: 0.15,
    animationKeyframes: [{ "0%": { opacity: 0.15 }, "46%": { opacity: 1 }, "100%": { opacity: 0.15 } }],
    animationDuration: "2400ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
  pulse: {
    animationKeyframes: [{ "0%": { opacity: 1 }, "50%": { opacity: 0.45 }, "100%": { opacity: 1 } }],
    animationDuration: "1800ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
  float: {
    animationKeyframes: [{ "0%": { transform: "translateY(0px)" }, "50%": { transform: "translateY(-7px)" }, "100%": { transform: "translateY(0px)" } }],
    animationDuration: "2800ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
} as unknown as Record<"twinkle" | "pulse" | "float", ViewStyle>);

/** 星のまたたき（delayMs だけずらして始める） */
export function twinkleStyle(delayMs: number): (ViewStyle | undefined)[] {
  return [styles.twinkle, { animationDelay: `${delayMs}ms` } as unknown as ViewStyle];
}

/** 読み込み中の影の、ゆっくりした明るさの変化 */
export const pulseStyle = styles.pulse;

/** ふわふわ上下にゆれる（delayMs だけずらして始める。はじめの画面のキャラクター） */
export function floatStyle(delayMs: number): (ViewStyle | undefined)[] {
  return [styles.float, { animationDelay: `${delayMs}ms` } as unknown as ViewStyle];
}
