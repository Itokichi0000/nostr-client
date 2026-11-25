// 引っぱって更新しているあいだ、一覧の上のすき間に、小さなけむりがすっと立ちのぼる（iPhone。くるくるの代わり）。
// Android は端末の丸いくるくる（SwipeRefreshLayout）のまま、Web 版は引っぱって更新がないので出さない。
// 動くのは更新しているあいだだけ（終わったら部品ごと消える）。「視差効果を減らす」がオンなら動かさずに置くだけ
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withTiming } from "react-native-reanimated";

import { useTheme } from "@/theme/ThemeProvider";

/** 更新が終わってから、引っぱる途中の目盛りを戻すまで（すき間がたたまれるあいだに、目盛りがちらっと見えないように） */
const TICKS_BACK_MS = 700;

/**
 * RefreshControl の tintColor。iPhone では、引っぱっているあいだは端末の目盛り（引くほど 1 本ずつ増える）を淡い色で見せ、
 * どこまで引けば更新になるかを指で感じられるようにする（前は離すまで何も出ず、引いている手ごたえがなかった）。
 * 更新がはじまったら目盛りを消して、けむり（RefreshSmoke）に替える。Android はアクセントの色のくるくる
 */
export function useRefreshTint(accent: string, sub: string, refreshing: boolean): string {
  const [ticks, setTicks] = useState(!refreshing);
  if (refreshing && ticks) setTicks(false);
  useEffect(() => {
    if (refreshing || ticks) return;
    const t = setTimeout(() => setTicks(true), TICKS_BACK_MS);
    return () => clearTimeout(t);
  }, [refreshing, ticks]);
  if (Platform.OS !== "ios") return accent;
  return ticks && !refreshing ? sub : "transparent";
}

/** けむりの玉（大きさ・横のずれ・遅れ） */
const PUFFS = [
  { size: 9, x: -7, delay: 0 },
  { size: 12, x: 4, delay: 430 },
  { size: 10, x: -2, delay: 860 },
];
const RISE_MS = 1300;

function Puff({ size, x, delay }: { size: number; x: number; delay: number }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const t = useSharedValue(reduced ? 0.5 : 0);
  useEffect(() => {
    if (reduced) return;
    t.set(withDelay(delay, withRepeat(withTiming(1, { duration: RISE_MS, easing: Easing.out(Easing.quad) }), -1, false)));
  }, [delay, reduced, t]);
  const style = useAnimatedStyle(() => {
    const p = t.get();
    return {
      // 下から上へ、ふくらみながら薄れる。横にはゆらりとそれる
      opacity: p < 0.2 ? (p / 0.2) * 0.4 : 0.4 * (1 - (p - 0.2) / 0.8),
      transform: [{ translateY: 14 - 30 * p }, { translateX: x + Math.sin(p * Math.PI * 1.5) * 4 }, { scale: 0.6 + 0.7 * p }],
    };
  });
  return (
    <Animated.View
      style={[{ position: "absolute", left: "50%", top: 24, width: size, height: size, marginLeft: -size / 2, borderRadius: size / 2, backgroundColor: colors.sub }, style]}
    />
  );
}

/** 一覧の入れものの上（absolute）に置く。更新しているあいだだけ描く */
export function RefreshSmoke({ refreshing }: { refreshing: boolean }) {
  if (Platform.OS !== "ios" || !refreshing) return null;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: "absolute", left: 0, right: 0, top: 0, height: 56 }}>
      {PUFFS.map((p) => (
        <Puff key={p.delay} {...p} />
      ))}
    </View>
  );
}
