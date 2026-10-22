// 引っぱって更新の絵：一覧を下へ引くと、丘の上の火が大きくなってけむりが伸び、更新が始まると狼煙が昇り続ける。
// iPhone の標準のくるくるの代わり（RefreshControl の色を透明にして、その場所にこれを置く）
import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  Extrapolation,
  type SharedValue,
} from "react-native-reanimated";

import { useTheme } from "@/theme/ThemeProvider";
import { Icon } from "./icons/Icon";
import { Txt } from "./Txt";

/** これだけ引くと絵が出そろう（iPhone が更新を始めるのもだいたいこのあたり） */
export const PULL_FULL = 70;

function Smoke({ pull, loop, i }: { pull: SharedValue<number>; loop: SharedValue<number>; i: number }) {
  const { colors } = useTheme();
  const size = 10 + i * 5;
  const style = useAnimatedStyle(() => {
    const p = interpolate(pull.value, [8 + i * 14, 30 + i * 14], [0, 1], Extrapolation.CLAMP);
    // 更新中はけむりが下から上へ昇り続ける
    const t = (loop.value + i / 3) % 1;
    const rising = loop.value > 0 ? t : 0;
    return {
      opacity: loop.value > 0 ? 0.5 * (1 - t) : 0.45 * p,
      transform: [
        { translateY: loop.value > 0 ? -10 - rising * 34 : -10 - i * 11 * p },
        { translateX: (i % 2 === 0 ? -1 : 1) * (3 + i * 2) * (loop.value > 0 ? rising : p) },
        { scale: loop.value > 0 ? 0.6 + rising * 0.9 : 0.5 + 0.5 * p },
      ],
    };
  });
  return (
    <Animated.View
      style={[
        { position: "absolute", bottom: 26, left: -size / 2, width: size, height: size, borderRadius: size / 2, backgroundColor: colors.sub },
        style,
      ]}
    />
  );
}

/** 一覧の後ろ（上の端）に置く。pull は引いた量（px）、refreshing は更新中か */
export function PullBeacon({ pull, refreshing }: { pull: SharedValue<number>; refreshing: boolean }) {
  const reduced = useReducedMotion();
  const loop = useSharedValue(0);

  useEffect(() => {
    if (refreshing && !reduced) {
      loop.set(0.001);
      loop.set(withRepeat(withTiming(1.001, { duration: 1300, easing: Easing.linear }), -1, false));
    } else {
      cancelAnimation(loop);
      loop.set(0);
    }
  }, [refreshing, reduced, loop]);

  const wrap = useAnimatedStyle(() => ({
    opacity: refreshing ? 1 : interpolate(pull.value, [4, 30], [0, 1], Extrapolation.CLAMP),
  }));
  const flame = useAnimatedStyle(() => {
    const p = refreshing ? 1 : interpolate(pull.value, [10, PULL_FULL], [0.3, 1], Extrapolation.CLAMP);
    return { transform: [{ scale: p }], opacity: 0.4 + 0.6 * p };
  });

  return (
    <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 0, left: 0, right: 0, height: 64, alignItems: "center" }, wrap]}>
      <View style={{ width: 120, height: 64, alignItems: "center" }}>
        <View style={{ position: "absolute", left: 60, top: 0, bottom: 0 }}>
          {[0, 1, 2].map((i) => (
            <Smoke key={i} i={i} pull={pull} loop={loop} />
          ))}
        </View>
        {/* 丘と火 */}
        <View className="absolute bottom-[14px] h-[16px] w-[64px] rounded-t-full bg-line" />
        <Animated.View style={[{ position: "absolute", bottom: 24 }, flame]}>
          <Icon name="flame" size={18} tone="accent" />
        </Animated.View>
        <Txt tone="sub" className="absolute bottom-0 text-[10.5px] font-bold">
          {refreshing ? "のろしを上げています…" : "引っぱって更新"}
        </Txt>
      </View>
    </Animated.View>
  );
}
