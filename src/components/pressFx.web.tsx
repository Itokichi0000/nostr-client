// 押したときの動き（沈む・ふわっと塗る）の Web 版（Mac アプリも）。ブラウザの CSS の transition で動かし、JavaScript は動かさない。
// Reanimated の Web 版は、部品ごとに重い入れもの（AnimatedComponent）を作り、描き直しのたびに手間がかかる。投稿の下の操作・行の塗りは
// 一覧に何十と並び、反応の数が届くたびに描き直されるので、Reanimated にすると忙しさが 6% → 14% に増えた（npm run soak）。
// 離したときのばねは、少し行きすぎる cubic-bezier で同じ手ざわりにする（iPhone・Android は pressFx.tsx の Reanimated）
import { useCallback, useState, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { MOTION } from "./motionTokens";

/** 離したときの戻り方（少しだけ行きすぎて戻る。SPRING.release とだいたい同じ） */
const RELEASE_EASE = "cubic-bezier(0.34, 1.45, 0.64, 1)";

/** 押すと少し沈み、離すとばねのように少し弾んで戻る。押した・離したときだけ、この部品を描き直す */
export function useSquish(to: number = MOTION.press) {
  const reduced = useReducedMotion();
  const [down, setDown] = useState(false);
  const onPressIn = useCallback(() => setDown(true), []);
  const onPressOut = useCallback(() => setDown(false), []);
  const style = reduced
    ? undefined
    : ({
        transform: [{ scale: down ? to : 1 }],
        transitionProperty: "transform",
        transitionDuration: down ? `${MOTION.sinkMs}ms` : "420ms",
        transitionTimingFunction: down ? "ease-out" : RELEASE_EASE,
      } as unknown as ViewStyle);
  return { style: style as StyleProp<ViewStyle>, onPressIn, onPressOut };
}

/**
 * 長押しの「のぞき見」：押しているあいだ、ゆっくり沈み続け（長押しが決まるころに沈みきる）、メニューが開くとぽんと戻る。
 * すぐ離したとき（ふつうに押した）は、少しだけ沈んでばねで戻る
 */
export function usePeek(to: number = MOTION.peek) {
  const reduced = useReducedMotion();
  const [state, setState] = useState<"up" | "down" | "lifted">("up");
  const onPressIn = useCallback(() => setState("down"), []);
  const onPressOut = useCallback(() => setState("up"), []);
  const onLongPress = useCallback(() => setState("lifted"), []);
  const down = state === "down";
  const style = reduced
    ? undefined
    : ({
        transform: [{ scale: down ? to : 1 }],
        transitionProperty: "transform",
        transitionDuration: down ? `${MOTION.peekMs}ms` : state === "lifted" ? "320ms" : "420ms",
        transitionTimingFunction: down ? "cubic-bezier(0.25, 0.46, 0.45, 0.94)" : state === "lifted" ? "cubic-bezier(0.34, 1.7, 0.64, 1)" : RELEASE_EASE,
      } as unknown as ViewStyle);
  return { style: style as StyleProp<ViewStyle>, onPressIn, onPressOut, onLongPress };
}

/** useSquish の style を付けて沈ませる入れもの */
export function SquishView({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return <View style={style}>{children}</View>;
}

export type PressGlowValue = boolean;

/** 押した行をふわっと塗る。押した瞬間にすっと濃くなり、離すとゆっくり消える */
export function usePressGlow() {
  const [glow, setGlow] = useState(false);
  const onPressIn = useCallback(() => setGlow(true), []);
  const onPressOut = useCallback(() => setGlow(false), []);
  return { glow: glow as PressGlowValue, onPressIn, onPressOut };
}

/** 行をうすく塗る地。Pressable のいちばん前（中身より奥）に置く */
export function PressGlow({ glow, color, radius = 0 }: { glow: PressGlowValue; color?: string; radius?: number }) {
  const { colors, light } = useTheme();
  const reduced = useReducedMotion();
  return (
    <View
      pointerEvents="none"
      style={
        {
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          borderRadius: radius,
          backgroundColor: color ?? withAlpha(colors.fg, light ? 0.06 : 0.09),
          opacity: glow ? 1 : 0,
          transitionProperty: reduced ? undefined : "opacity",
          transitionDuration: glow ? "70ms" : "320ms",
          transitionTimingFunction: "ease-out",
        } as unknown as ViewStyle
      }
    />
  );
}
