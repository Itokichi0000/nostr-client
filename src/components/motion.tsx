// 動き：開くときに浮き上がる・押すと沈んでばねで戻る・押した行をふわっと塗る・弾む・粒が飛ぶ。
// 「視差効果を減らす」がオンなら動かさない
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { Pressable, View, type GestureResponderEvent, type PressableProps, type PressableStateCallbackType, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";

export function PopIn({ children, style, from = 16, spring = false }: { children: ReactNode; style?: StyleProp<ViewStyle>; from?: number; spring?: boolean }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    // spring：下から出るメニューは、ばねで少しだけ行きすぎてから落ち着く
    progress.value = reduced ? 1 : spring ? withSpring(1, { damping: 17, stiffness: 240, mass: 0.8 }) : withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [progress, reduced, spring]);

  const anim = useAnimatedStyle(() => ({
    opacity: Math.min(1, progress.value * 1.6),
    transform: [{ translateY: (1 - progress.value) * from }],
  }));

  return <Animated.View style={[style, anim]}>{children}</Animated.View>;
}

/** on が true になった瞬間に、ぽんと弾む（いいねを押したときなど）。最初に描いたときは動かさない */
export function Bump({ on, scale: peak = 1.4, children }: { on: boolean; scale?: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!on || reduced) return;
    scale.value = withSequence(withTiming(peak, { duration: 110 }), withSpring(1, { damping: 7, stiffness: 260 }));
  }, [on, reduced, scale, peak]);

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

/** 押したときの沈み方（すっと沈む） */
export const SINK = { duration: 90, easing: Easing.out(Easing.quad) };
/** 離したときのばね（少しだけ行きすぎて、ぷにっと戻る） */
export const RELEASE = { damping: 11, stiffness: 420, mass: 0.7 };

/**
 * 押すと少し沈み、離すとばねで弾んで戻る。返す onPressIn・onPressOut を Pressable に渡し、style を動かす中身（Animated.View）に付ける。
 * 押した状態で React に描き直させない（UI のスレッドで動く）ので、一覧の行に並べても重くならない
 */
export function useSquish(to = 0.95) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  const onPressIn = useCallback(() => {
    if (!reduced) scale.set(withTiming(to, SINK));
  }, [reduced, scale, to]);
  const onPressOut = useCallback(() => {
    if (!reduced) scale.set(withSpring(1, RELEASE));
  }, [reduced, scale]);
  return { style, onPressIn, onPressOut };
}

type Face = StyleProp<ViewStyle> | ((state: PressableStateCallbackType) => StyleProp<ViewStyle>);

/**
 * 押すと沈み、離すとばねで弾むボタンの土台。style・className（位置・大きさ・押せる範囲）は外側の Pressable に、
 * faceStyle（地の色・角丸・余白など見た目）は沈む中身に付く。押せる範囲は沈まない（端を押しても外れない）
 */
export function Squish({
  to,
  faceStyle,
  children,
  onPressIn,
  onPressOut,
  ...rest
}: Omit<PressableProps, "children"> & {
  /** 沈むときの大きさ（1 で動かない） */
  to?: number;
  faceStyle?: Face;
  children?: ReactNode | ((state: PressableStateCallbackType) => ReactNode);
}) {
  const squish = useSquish(to);
  return (
    <Pressable
      {...rest}
      onPressIn={(e: GestureResponderEvent) => {
        squish.onPressIn();
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        squish.onPressOut();
        onPressOut?.(e);
      }}
    >
      {(state) => (
        <Animated.View style={[{ flexGrow: 1 }, typeof faceStyle === "function" ? faceStyle(state) : faceStyle, squish.style]}>
          {typeof children === "function" ? children(state) : children}
        </Animated.View>
      )}
    </Pressable>
  );
}

/**
 * 押した行をふわっと塗る（一覧の行・メニューの行）。押した瞬間にすっと濃くなり、離すとゆっくり消える（iPhone の一覧と同じ）。
 * 返す onPressIn・onPressOut を Pressable に、glow を <PressGlow> に渡す。Pressable には unstable_pressDelay を付けて、
 * スクロールしはじめただけの指で塗らないようにする
 */
export function usePressGlow() {
  const reduced = useReducedMotion();
  const glow = useSharedValue(0);
  const onPressIn = useCallback(() => {
    glow.set(reduced ? 1 : withTiming(1, { duration: 70 }));
  }, [glow, reduced]);
  const onPressOut = useCallback(() => {
    glow.set(reduced ? 0 : withTiming(0, { duration: 320, easing: Easing.out(Easing.quad) }));
  }, [glow, reduced]);
  return { glow, onPressIn, onPressOut };
}

/** 行をうすく塗る地。Pressable のいちばん前（中身より奥）に置く。色は文字の色を薄くしたもの（未読の淡い地の上でも同じように見える） */
export function PressGlow({ glow, color, radius = 0 }: { glow: SharedValue<number>; color?: string; radius?: number }) {
  const { colors, light } = useTheme();
  const style = useAnimatedStyle(() => ({ opacity: glow.get() }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, borderRadius: radius, backgroundColor: color ?? withAlpha(colors.fg, light ? 0.06 : 0.09) }, style]}
    />
  );
}

/**
 * 一覧の行の押し心地：押すとふわっと塗られ、離すとゆっくり消える（usePressGlow）。className・style は Pressable と同じに使える。
 * スクロールしはじめただけの指では塗らない
 */
export function RowPress({
  radius,
  children,
  onPressIn,
  onPressOut,
  ...rest
}: Omit<PressableProps, "children"> & { radius?: number; children?: ReactNode }) {
  const glow = usePressGlow();
  return (
    <Pressable
      unstable_pressDelay={60}
      {...rest}
      onPressIn={(e: GestureResponderEvent) => {
        glow.onPressIn();
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        glow.onPressOut();
        onPressOut?.(e);
      }}
    >
      <PressGlow glow={glow.glow} radius={radius} />
      {children}
    </Pressable>
  );
}

/** スイッチの見た目（押す動きは包む側）。つまみはばねで横にすべり、すべっている途中は少し伸びる。地の色はつまみについて変わる */
export function SwitchFace({ on }: { on: boolean }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const x = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    x.set(reduced ? (on ? 1 : 0) : withSpring(on ? 1 : 0, { damping: 16, stiffness: 340, mass: 0.6 }));
  }, [on, reduced, x]);
  const off = colors.line;
  const lit = colors.accent;
  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(Math.min(1, Math.max(0, x.get())), [0, 1], [off, lit]) }));
  // 幅 50・余白 3・つまみ 24 なので、すべる幅は 20
  const thumb = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() * 20 }, { scaleX: 1 + 0.18 * Math.sin(Math.PI * Math.min(1, Math.max(0, x.get()))) }],
  }));
  return (
    <Animated.View style={[{ height: 30, width: 50, justifyContent: "center", borderRadius: 15, paddingHorizontal: 3 }, track]}>
      <Animated.View style={[{ height: 24, width: 24, borderRadius: 12, backgroundColor: colors.panel, boxShadow: "0 1px 3px rgba(0,0,0,0.25)" }, thumb]} />
    </Animated.View>
  );
}
