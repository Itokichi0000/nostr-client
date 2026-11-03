// 1 回きりの小さな演出（iPhone・Android 版）。押したあと・数が増えたときに、その場で弾む・揺れる・回る（Kick）と、
// 上に浮かんで消える札やハート（FxOnce）。React Native の Animated（useNativeDriver）で、画面の側（UI のスレッド）で動かす。
// 一覧の行に何十と並ぶもの（投稿の下のボタン）は、Kick の swap で、動いていないあいだふつうの View で描き、動くあいだだけ
// Animated の部品にする（10-63 章）。FxOnce は出しているあいだだけ置く。「視差効果を減らす」の人には動かさない（FxOnce は出さない）。
// Web 版は Flair.web.tsx（CSS のアニメーション）。interpolate に easing を渡さない（useNativeDriver では使えない。区切りを増やして曲げる）
import { useEffect, useState, type ReactNode } from "react";
import { Animated, Easing, View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { FX_MS, KICK_MS, type FxKind, type KickKind } from "./flairKinds";

export { FX_MS, KICK_MS, type FxKind, type KickKind } from "./flairKinds";

// Kick の fire に渡す回数（on が true になった回数・数が増えた回数）
export { useIncreases, useRiseCount } from "./flairHooks";

/** fire が増えてから ms のあいだだけ true（動き終えたら、ふつうの View に戻す） */
function usePlays(fire: number, ms: number, reduced: boolean): number {
  const [seen, setSeen] = useState(fire);
  const [plays, setPlays] = useState(0);
  const [done, setDone] = useState(0);
  if (fire !== seen) {
    setSeen(fire);
    // 動いているあいだに増えた分は、まとめて 1 回（続けて届いても、がたがた動き直さない）
    if (fire > seen && !reduced && plays === done) setPlays(plays + 1);
  }
  useEffect(() => {
    if (plays === 0) return;
    // 動きが終わりきってから外す（途中で止めて、少し傾いたまま残らないように）
    const t = setTimeout(() => setDone(plays), ms + 60);
    return () => clearTimeout(t);
  }, [plays, ms]);
  return plays > done ? plays : 0;
}

/**
 * fire が増えるたびに 1 回だけ動く（bump：ぽんと弾む、wiggle：ぷるぷる揺れる、spin：くるっと回る、nudge：ぷにっと弾む、
 * shake：小さく横に首を振る＝送れなかった）。最初に描いたときは動かさない。
 * ふだんは同じ Animated.View のまま、動くあいだだけ動きの値を付ける（中身を作り直さない。アイコンの画像がちらつかない）。
 * swap：一覧の行に何十と並ぶもの（投稿の下のボタン）は、動いていないあいだふつうの View で描き、動くあいだだけ
 * Animated の部品にする（そのとき中身は作り直す。中身は小さなアイコンだけにする）
 */
export function Kick({ fire, kind = "bump", swap = false, style, children }: { fire: number; kind?: KickKind; swap?: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReducedMotion();
  const playing = usePlays(fire, KICK_MS[kind], reduced);
  if (swap) {
    if (!playing) return <View style={style}>{children}</View>;
    return (
      <KickPlayer key={playing} kind={kind} style={style}>
        {children}
      </KickPlayer>
    );
  }
  return (
    <KickSteady playing={playing} kind={kind} style={style}>
      {children}
    </KickSteady>
  );
}

function runKick(v: Animated.Value, kind: KickKind) {
  return Animated.timing(v, { toValue: 1, duration: KICK_MS[kind], easing: kind === "spin" ? Easing.out(Easing.back(1.4)) : Easing.linear, useNativeDriver: true });
}

function KickPlayer({ kind, style, children }: { kind: KickKind; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const a = runKick(v, kind);
    a.start();
    return () => a.stop();
  }, [v, kind]);
  const [anim] = useState(() => kickStyle(v, kind));
  return <Animated.View style={[style, anim as Animated.WithAnimatedValue<ViewStyle>]}>{children}</Animated.View>;
}

/** 部品を替えずに動かす（playing が変わるたびに最初から） */
function KickSteady({ playing, kind, style, children }: { playing: number; kind: KickKind; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const [v] = useState(() => new Animated.Value(0));
  const [anim] = useState(() => kickStyle(v, kind));
  useEffect(() => {
    if (!playing) return;
    v.setValue(0);
    const a = runKick(v, kind);
    a.start();
    return () => a.stop();
  }, [playing, v, kind]);
  return <Animated.View style={[style, playing ? (anim as Animated.WithAnimatedValue<ViewStyle>) : null]}>{children}</Animated.View>;
}

function kickStyle(v: Animated.Value, kind: KickKind) {
  if (kind === "wiggle")
    return {
      transform: [
        { rotate: v.interpolate({ inputRange: [0, 0.14, 0.3, 0.46, 0.62, 0.8, 1], outputRange: ["0deg", "-16deg", "13deg", "-9deg", "6deg", "-2deg", "0deg"] }) },
        { scale: v.interpolate({ inputRange: [0, 0.14, 1], outputRange: [1, 1.12, 1] }) },
      ],
    };
  if (kind === "spin")
    return {
      transform: [
        { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) },
        { scale: v.interpolate({ inputRange: [0, 0.45, 1], outputRange: [1, 1.22, 1] }) },
      ],
    };
  if (kind === "nudge") return { transform: [{ scale: v.interpolate({ inputRange: [0, 0.3, 0.62, 0.84, 1], outputRange: [1, 1.07, 0.97, 1.015, 1] }) }] };
  // shake：小さく横に首を振って、だんだん落ち着く（送れなかった。大きく揺らさない）
  if (kind === "shake") return { transform: [{ translateX: v.interpolate({ inputRange: [0, 0.14, 0.32, 0.5, 0.68, 0.84, 1], outputRange: [0, -5, 4, -3, 2, -1, 0] }) }] };
  // bump：一度大きくなって、少し縮んでから落ち着く
  return { transform: [{ scale: v.interpolate({ inputRange: [0, 0.3, 0.6, 0.82, 1], outputRange: [1, 1.38, 0.9, 1.05, 1] }) }] };
}

/**
 * 出したときに 1 回だけ動き、終わったら onDone を呼ぶ（親が外す）。heart：大きなハートがぽんっと出て、上へ消える。
 * float：「+21」のような札が上へ浮かんで消える。flash：光の輪がふわっと広がって消える
 */
export function FxOnce({ kind, style, onDone, children }: { kind: FxKind; style?: StyleProp<ViewStyle>; onDone: () => void; children?: ReactNode }) {
  const reduced = useReducedMotion();
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      onDone();
      return;
    }
    const a = Animated.timing(v, { toValue: 1, duration: FX_MS[kind], easing: Easing.linear, useNativeDriver: true });
    a.start();
    const t = setTimeout(onDone, FX_MS[kind]);
    return () => {
      a.stop();
      clearTimeout(t);
    };
    // 出したときに 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [anim] = useState(() => fxStyle(v, kind));
  if (reduced) return null;
  return (
    <Animated.View pointerEvents="none" style={[style, anim as Animated.WithAnimatedValue<ViewStyle>]}>
      {children}
    </Animated.View>
  );
}

function fxStyle(v: Animated.Value, kind: FxKind) {
  if (kind === "float")
    return {
      opacity: v.interpolate({ inputRange: [0, 0.12, 0.65, 1], outputRange: [0, 1, 1, 0] }),
      transform: [
        { translateY: v.interpolate({ inputRange: [0, 0.25, 0.5, 1], outputRange: [4, -16, -26, -34] }) },
        { scale: v.interpolate({ inputRange: [0, 0.18, 0.32, 1], outputRange: [0.6, 1.18, 1, 1] }) },
      ],
    };
  if (kind === "flash")
    return {
      opacity: v.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.85, 0] }),
      transform: [{ scale: v.interpolate({ inputRange: [0, 0.3, 0.6, 1], outputRange: [0.5, 1.4, 1.85, 2.1] }) }],
    };
  // heart：ぽんっと大きく出て、少し縮んで弾み、上へすっと消える
  return {
    opacity: v.interpolate({ inputRange: [0, 0.06, 0.72, 1], outputRange: [0, 1, 1, 0] }),
    transform: [
      { translateY: v.interpolate({ inputRange: [0, 0.68, 0.84, 1], outputRange: [0, 0, -12, -46] }) },
      { scale: v.interpolate({ inputRange: [0, 0.14, 0.26, 0.38, 0.68, 1], outputRange: [0.2, 1.25, 0.9, 1.06, 1, 0.82] }) },
    ],
  };
}
