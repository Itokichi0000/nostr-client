// iPhone 版：くり返す動きは Reanimated で動かす（画面の側で動くので軽い）。CSS アニメーションは Web 版だけ（cssLoop.web.ts）
import type { ViewStyle } from "react-native";

export function twinkleStyle(_delayMs: number): (ViewStyle | undefined)[] {
  return [];
}

export const pulseStyle: ViewStyle | undefined = undefined;

export function floatStyle(_delayMs: number): (ViewStyle | undefined)[] {
  return [];
}
