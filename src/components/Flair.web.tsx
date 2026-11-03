// 1 回きりの小さな演出の Web 版（Mac アプリも）。ブラウザの CSS のアニメーションで動かし、JavaScript は毎フレーム動かさない。
// Kick は同じ部品のまま、動くあいだだけアニメーションを付ける。続けて動かすときは名前を A・B で入れ替える
// （名前が変わると、ブラウザは最初から動かし直す。Enter.web.tsx と同じ）
import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { FX_MS, KICK_MS, type FxKind, type KickKind } from "./flairKinds";

export { FX_MS, KICK_MS, type FxKind, type KickKind } from "./flairKinds";

// Kick の fire に渡す回数（on が true になった回数・数が増えた回数）
export { useIncreases, useRiseCount } from "./flairHooks";

const once = (ms: number, timing = "linear") => ({ animationDuration: `${ms}ms`, animationTimingFunction: timing, animationFillMode: "both", animationIterationCount: 1 });

const BUMP = { "0%": { transform: "scale(1)" }, "30%": { transform: "scale(1.38)" }, "60%": { transform: "scale(0.9)" }, "82%": { transform: "scale(1.05)" }, "100%": { transform: "scale(1)" } };
const WIGGLE = {
  "0%": { transform: "rotate(0deg) scale(1)" },
  "14%": { transform: "rotate(-16deg) scale(1.12)" },
  "30%": { transform: "rotate(13deg) scale(1.1)" },
  "46%": { transform: "rotate(-9deg) scale(1.07)" },
  "62%": { transform: "rotate(6deg) scale(1.05)" },
  "80%": { transform: "rotate(-2deg) scale(1.02)" },
  "100%": { transform: "rotate(0deg) scale(1)" },
};
const NUDGE = { "0%": { transform: "scale(1)" }, "30%": { transform: "scale(1.07)" }, "62%": { transform: "scale(0.97)" }, "84%": { transform: "scale(1.015)" }, "100%": { transform: "scale(1)" } };
// shake：小さく横に首を振って、だんだん落ち着く（送れなかった。iPhone 版と同じ幅）
const SHAKE = {
  "0%": { transform: "translateX(0px)" },
  "14%": { transform: "translateX(-5px)" },
  "32%": { transform: "translateX(4px)" },
  "50%": { transform: "translateX(-3px)" },
  "68%": { transform: "translateX(2px)" },
  "84%": { transform: "translateX(-1px)" },
  "100%": { transform: "translateX(0px)" },
};
const SPIN = { "0%": { transform: "rotate(0deg) scale(1)" }, "45%": { transform: "rotate(220deg) scale(1.22)" }, "100%": { transform: "rotate(360deg) scale(1)" } };
// B は中身を少しだけ変える（同じ中身だと同じ名前になり、動き直さない）
const tweak = (frames: Record<string, { transform: string }>) => ({ ...frames, "99%": frames["100%"] });

const kicks = StyleSheet.create({
  bumpA: { ...once(KICK_MS.bump), animationKeyframes: [BUMP] },
  bumpB: { ...once(KICK_MS.bump), animationKeyframes: [tweak(BUMP)] },
  nudgeA: { ...once(KICK_MS.nudge), animationKeyframes: [NUDGE] },
  nudgeB: { ...once(KICK_MS.nudge), animationKeyframes: [tweak(NUDGE)] },
  wiggleA: { ...once(KICK_MS.wiggle), animationKeyframes: [WIGGLE] },
  wiggleB: { ...once(KICK_MS.wiggle), animationKeyframes: [tweak(WIGGLE)] },
  shakeA: { ...once(KICK_MS.shake, "ease-out"), animationKeyframes: [SHAKE] },
  shakeB: { ...once(KICK_MS.shake, "ease-out"), animationKeyframes: [tweak(SHAKE)] },
  // 回るのは、最後に少しだけ行きすぎて戻る（iPhone の Easing.back とだいたい同じ）
  spinA: { ...once(KICK_MS.spin, "cubic-bezier(0.34, 1.4, 0.64, 1)"), animationKeyframes: [SPIN] },
  spinB: { ...once(KICK_MS.spin, "cubic-bezier(0.34, 1.4, 0.64, 1)"), animationKeyframes: [tweak(SPIN)] },
} as unknown as Record<`${KickKind}${"A" | "B"}`, ViewStyle>);

const fx = StyleSheet.create({
  heart: {
    ...once(FX_MS.heart),
    animationKeyframes: [
      {
        "0%": { opacity: 0, transform: "translateY(0px) scale(0.2)" },
        "6%": { opacity: 1 },
        "14%": { transform: "translateY(0px) scale(1.25)" },
        "26%": { transform: "translateY(0px) scale(0.9)" },
        "38%": { transform: "translateY(0px) scale(1.06)" },
        "68%": { opacity: 1, transform: "translateY(0px) scale(1)" },
        "84%": { transform: "translateY(-12px) scale(0.94)" },
        "100%": { opacity: 0, transform: "translateY(-46px) scale(0.82)" },
      },
    ],
  },
  float: {
    ...once(FX_MS.float),
    animationKeyframes: [
      {
        "0%": { opacity: 0, transform: "translateY(4px) scale(0.6)" },
        "12%": { opacity: 1 },
        "18%": { transform: "translateY(-6px) scale(1.18)" },
        "32%": { transform: "translateY(-14px) scale(1)" },
        "65%": { opacity: 1 },
        "100%": { opacity: 0, transform: "translateY(-34px) scale(1)" },
      },
    ],
  },
  flash: {
    ...once(FX_MS.flash, "ease-out"),
    animationKeyframes: [{ "0%": { opacity: 0, transform: "scale(0.5)" }, "15%": { opacity: 0.85 }, "100%": { opacity: 0, transform: "scale(2.1)" } }],
  },
} as unknown as Record<FxKind, ViewStyle>);

/**
 * fire が増えるたびに 1 回だけ動く（bump：ぽんと弾む、wiggle：ぷるぷる揺れる、spin：くるっと回る、shake：小さく横に首を振る）。
 * 最初に描いたときは動かさない
 */
export function Kick({ fire, kind = "bump", style, children }: { fire: number; kind?: KickKind; /** iPhone・Android だけのもの（Web はいつも同じ部品のまま） */ swap?: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReducedMotion();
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
    const t = setTimeout(() => setDone(plays), KICK_MS[kind]);
    return () => clearTimeout(t);
  }, [plays, kind]);
  const playing = plays > done;
  return <View style={[style, playing ? kicks[`${kind}${plays % 2 ? "A" : "B"}`] : null]}>{children}</View>;
}

/**
 * 出したときに 1 回だけ動き、終わったら onDone を呼ぶ（親が外す）。heart：大きなハートがぽんっと出て、上へ消える。
 * float：「+21」のような札が上へ浮かんで消える。flash：光の輪がふわっと広がって消える
 */
export function FxOnce({ kind, style, onDone, children }: { kind: FxKind; style?: StyleProp<ViewStyle>; onDone: () => void; children?: ReactNode }) {
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      onDone();
      return;
    }
    const t = setTimeout(onDone, FX_MS[kind]);
    return () => clearTimeout(t);
    // 出したときに 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (reduced) return null;
  return (
    <View pointerEvents="none" style={[style, fx[kind]]}>
      {children}
    </View>
  );
}
