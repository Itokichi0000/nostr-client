// 動き：開くときに浮き上がる・押すと沈んでばねで戻る・押した行をふわっと塗る・弾む・粒が飛ぶ。
// 「視差効果を減らす」がオンなら動かさない
import { useEffect, useState, type ReactNode } from "react";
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
import { mixColor } from "@/theme/themes";
import { MOTION, SPRING } from "./motionTokens";
import { PressGlow, SquishView, useSquish, usePressGlow } from "./pressFx";

export { CURVE, DISTANCE, DURATION, MOTION, SPRING, STAGGER, cssCurve, staggerDelay } from "./motionTokens";
export { Enter, type EnterKind } from "./Enter";
export { Vanish } from "./Vanish";
export { PressGlow, SquishView, useSquish, usePeek, usePressGlow, type PressGlowValue } from "./pressFx";

export function PopIn({ children, style, from = 16, spring = false }: { children: ReactNode; style?: StyleProp<ViewStyle>; from?: number; spring?: boolean }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    // spring：下から出るメニューは、ばねで少しだけ行きすぎてから落ち着く
    progress.value = reduced ? 1 : spring ? withSpring(1, SPRING.sheetIn) : withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [progress, reduced, spring]);

  const anim = useAnimatedStyle(() => ({
    opacity: Math.min(1, progress.value * 1.6),
    transform: [{ translateY: (1 - progress.value) * from }],
  }));

  return <Animated.View style={[style, anim]}>{children}</Animated.View>;
}

/**
 * plays が増えてから ms のあいだだけ true。動き終えたら、ふつうの View に戻す
 * （スクロールで行を使い回すあいだに、動きの部品が行ごとに残り続けないように）
 */
function usePlaying(plays: number, ms: number): boolean {
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (plays === 0) return;
    const t = setTimeout(() => setDone(plays), ms);
    return () => clearTimeout(t);
  }, [plays, ms]);
  return plays > done;
}

/**
 * on が true になった瞬間に、ぽんと弾む（いいねを押したときなど）。最初に描いたときは動かさない。
 * 投稿の下の操作ごとに並ぶので、一度も弾まないあいだはふつうの View で描き、動きの部品（Reanimated）を置かない
 * （行ごとに useAnimatedStyle を置くと、スクロールで行が出るたびに重くなっていた。10-63 章）
 */
export function Bump({ on, scale: peak = 1.4, style, children }: { on: boolean; scale?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReducedMotion();
  const [prev, setPrev] = useState(on);
  const [plays, setPlays] = useState(0);
  if (on !== prev) {
    setPrev(on);
    if (on && !reduced) setPlays((n) => n + 1);
  }
  const playing = usePlaying(plays, 700);
  if (!playing) return <View style={style}>{children}</View>;
  return (
    <BumpPlayer plays={plays} peak={peak} style={style}>
      {children}
    </BumpPlayer>
  );
}

function BumpPlayer({ plays, peak, style, children }: { plays: number; peak: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const scale = useSharedValue(1);
  useEffect(() => {
    scale.set(withSequence(withTiming(peak, { duration: 110 }), withSpring(1, { damping: 7, stiffness: 260 })));
  }, [plays, scale, peak]);
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return <Animated.View style={[style, anim]}>{children}</Animated.View>;
}

/**
 * Misskey のリアクションの演出：まんなかがぽんと弾み、まわりに小さな粒が飛び散る。play が true になった瞬間（または fresh で現れたとき）に 1 回だけ。
 * スタンプごとに並ぶので、一度も動かないあいだはふつうの View で描く（粒 6 つと弾む動きを、押したスタンプにだけ置く）
 */
export function Burst({ play, fresh = false, color, children }: { play: boolean; fresh?: boolean; color: string; children: ReactNode }) {
  const reduced = useReducedMotion();
  const [prev, setPrev] = useState(play);
  const [plays, setPlays] = useState(() => (play && fresh && !reduced ? 1 : 0));
  if (play !== prev) {
    setPrev(play);
    if (play && !reduced) setPlays((n) => n + 1);
  }
  const playing = usePlaying(plays, 800);
  if (!playing) return <View>{children}</View>;
  return (
    <BurstPlayer plays={plays} color={color}>
      {children}
    </BurstPlayer>
  );
}

function BurstPlayer({ plays, color, children }: { plays: number; color: string; children: ReactNode }) {
  const scale = useSharedValue(1);
  const spread = useSharedValue(1);
  useEffect(() => {
    scale.set(withSequence(withTiming(1.45, { duration: 120 }), withSpring(1, { damping: 6, stiffness: 240 })));
    spread.set(0);
    spread.set(withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) }));
  }, [plays, scale, spread]);

  const pop = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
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
    const d = 6 + spread.get() * 16;
    return {
      opacity: spread.get() >= 1 ? 0 : 1 - spread.get(),
      transform: [{ translateX: Math.cos(rad) * d }, { translateY: Math.sin(rad) * d }, { scale: 1 - spread.get() * 0.5 }],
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
export const SINK = { duration: MOTION.sinkMs, easing: Easing.out(Easing.quad) };
/** 離したときのばね */
export const RELEASE = SPRING.release;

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
        <SquishView style={[{ flexGrow: 1 }, typeof faceStyle === "function" ? faceStyle(state) : faceStyle, squish.style]}>
          {typeof children === "function" ? children(state) : children}
        </SquishView>
      )}
    </Pressable>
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
  const { colors, light } = useTheme();
  const reduced = useReducedMotion();
  const x = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    x.set(reduced ? (on ? 1 : 0) : withSpring(on ? 1 : 0, SPRING.toggle));
  }, [on, reduced, x]);
  // ダークでは line と panel がほぼ同じ暗さで、オフのつまみが溝に沈んで見えなかった。溝を少し明るく、つまみは文字の色（iPhone の夜のスイッチと同じ白っぽいつまみ）
  const off = light ? colors.line : mixColor(colors.line, colors.sub, 0.35);
  const knob = light ? colors.panel : colors.fg;
  const lit = colors.accent;
  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(Math.min(1, Math.max(0, x.get())), [0, 1], [off, lit]) }));
  // 幅 50・余白 3・つまみ 24 なので、すべる幅は 20
  const thumb = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() * 20 }, { scaleX: 1 + 0.18 * Math.sin(Math.PI * Math.min(1, Math.max(0, x.get()))) }],
  }));
  return (
    <Animated.View style={[{ height: 30, width: 50, justifyContent: "center", borderRadius: 15, paddingHorizontal: 3 }, track]}>
      <Animated.View style={[{ height: 24, width: 24, borderRadius: 12, backgroundColor: knob, boxShadow: "0 1px 3px rgba(0,0,0,0.25)" }, thumb]} />
    </Animated.View>
  );
}

/**
 * 送ったけれど、まだリレーが受け取っていない（・まだ払えていない）ものを淡く出す。受け取ったら濃くなる（Web 版はすっと）。
 * 押した瞬間（楽観的に足したもの）・リレーが受け取った・払えた、を見分けるためのもの。
 * 投稿の下の操作ごとに並ぶので、動きの部品（Reanimated）にしない（ふつうの View の opacity）
 */
export function Pending({ on, children }: { on: boolean; children: ReactNode }) {
  return <View style={{ opacity: on ? 0.45 : 1, transitionProperty: "opacity", transitionDuration: on ? "120ms" : "260ms" } as ViewStyle}>{children}</View>;
}
