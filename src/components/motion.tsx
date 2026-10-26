// 開くときの動き：下から少し浮き上がりながら現れる。「視差効果を減らす」がオンなら動かさない
import { useEffect, useRef, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

export function PopIn({ children, style, from = 16 }: { children: ReactNode; style?: StyleProp<ViewStyle>; from?: number }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    progress.value = reduced ? 1 : withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [progress, reduced]);

  const anim = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * from }],
  }));

  return <Animated.View style={[style, anim]}>{children}</Animated.View>;
}

/** on が true になった瞬間に、ぽんと弾む（いいねを押したときなど）。最初に描いたときは動かさない */
export function Bump({ on, children }: { on: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!on || reduced) return;
    scale.value = withSequence(withTiming(1.4, { duration: 110 }), withSpring(1, { damping: 7, stiffness: 260 }));
  }, [on, reduced, scale]);

  const anim = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return <Animated.View style={anim}>{children}</Animated.View>;
}

/** Misskey のリアクションの演出：まんなかがぽんと弾み、まわりに小さな粒が飛び散る。play が true になった瞬間（または fresh で現れたとき）に 1 回だけ */
export function Burst({ play, fresh = false, color, children }: { play: boolean; fresh?: boolean; color: string; children: ReactNode }) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const spread = useSharedValue(1);
  const first = useRef(true);

  useEffect(() => {
    const initial = first.current;
    first.current = false;
    if (!play || reduced || (initial && !fresh)) return;
    scale.value = withSequence(withTiming(1.45, { duration: 120 }), withSpring(1, { damping: 6, stiffness: 240 }));
    spread.value = 0;
    spread.value = withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) });
  }, [play, fresh, reduced, scale, spread]);

  const pop = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <View>
      <Animated.View style={pop}>{children}</Animated.View>
      {PARTICLES.map((angle, i) => (
        <Particle key={i} angle={angle} spread={spread} color={color} />
      ))}
    </View>
  );
}

const PARTICLES = [0, 60, 120, 180, 240, 300];

function Particle({ angle, spread, color }: { angle: number; spread: SharedValue<number>; color: string }) {
  const rad = (angle * Math.PI) / 180;
  const style = useAnimatedStyle(() => {
    const d = 6 + spread.value * 16;
    return {
      opacity: spread.value >= 1 ? 0 : 1 - spread.value,
      transform: [{ translateX: Math.cos(rad) * d }, { translateY: Math.sin(rad) * d }, { scale: 1 - spread.value * 0.5 }],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: "absolute", left: "50%", top: "50%", width: 5, height: 5, marginLeft: -2.5, marginTop: -2.5, borderRadius: 3, backgroundColor: color }, style]}
    />
  );
}
