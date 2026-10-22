// ダブルタップでいいねしたときに、押したところから小さな狼煙が立つ（炎がぽんと出て、けむりが昇って消える）。
// どこからでも puff(x, y) で上げる。ルートに PuffHost を 1 つだけ置く
import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { create } from "zustand";

import { useTheme } from "@/theme/ThemeProvider";
import { Icon } from "../icons/Icon";

type Puff = { id: number; x: number; y: number };

const usePuffs = create<{ puffs: Puff[] }>()(() => ({ puffs: [] }));
let seq = 0;
const LIFE_MS = 1100;

/** 画面上の (x, y)（pageX / pageY）から狼煙を上げる */
export function puff(x: number, y: number) {
  seq += 1;
  const id = seq;
  // 同時に出すのは 4 つまで（連打しても重くしない）
  usePuffs.setState((s) => ({ puffs: [...s.puffs.slice(-3), { id, x, y }] }));
  setTimeout(() => usePuffs.setState((s) => ({ puffs: s.puffs.filter((p) => p.id !== id) })), LIFE_MS + 100);
}

/** 1 つのけむりの玉：少しずつ遅れて、ゆらぎながら昇って広がり、消える */
function SmokeBall({ delay, dx, size, color }: { delay: number; dx: number; size: number; color: string }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(delay, withTiming(1, { duration: 820, easing: Easing.out(Easing.quad) }));
  }, [t, delay]);
  const style = useAnimatedStyle(() => ({
    opacity: t.value === 0 ? 0 : 0.55 * (1 - t.value),
    transform: [
      { translateX: dx * t.value + Math.sin(t.value * 5) * 4 },
      { translateY: -18 - 62 * t.value },
      { scale: 0.5 + 1.1 * t.value },
    ],
  }));
  return (
    <Animated.View
      style={[
        { position: "absolute", left: -size / 2, top: -size / 2, width: size, height: size, borderRadius: size / 2, backgroundColor: color },
        style,
      ]}
    />
  );
}

function PuffView({ x, y }: { x: number; y: number }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const pop = useSharedValue(0);
  const fade = useSharedValue(1);
  useEffect(() => {
    pop.value = withSequence(withSpring(1.25, { damping: 6, stiffness: 320 }), withTiming(1, { duration: 120 }));
    fade.value = withDelay(reduced ? 500 : 650, withTiming(0, { duration: 300 }));
  }, [pop, fade, reduced]);
  const flame = useAnimatedStyle(() => ({
    opacity: fade.value,
    transform: [{ scale: pop.value }, { translateY: (1 - fade.value) * -10 }],
  }));
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: x, top: y }}>
      {reduced ? null : (
        <>
          <SmokeBall delay={80} dx={-6} size={16} color={colors.sub} />
          <SmokeBall delay={180} dx={8} size={20} color={colors.sub} />
          <SmokeBall delay={300} dx={-2} size={24} color={colors.sub} />
          <SmokeBall delay={420} dx={10} size={18} color={colors.sub} />
        </>
      )}
      <Animated.View style={[{ position: "absolute", left: -22, top: -26 }, flame]}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.soft,
            boxShadow: `0 6px 18px ${colors.accent}55`,
          }}
        >
          <Icon name="heart-filled" size={24} tone="accent" />
        </View>
      </Animated.View>
    </View>
  );
}

/** ルートに 1 つだけ置く。触っても下の画面に届く */
export function PuffHost() {
  const puffs = usePuffs((s) => s.puffs);
  if (puffs.length === 0) return null;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 45 }}>
      {puffs.map((p) => (
        <PuffView key={p.id} x={p.x} y={p.y} />
      ))}
    </View>
  );
}
