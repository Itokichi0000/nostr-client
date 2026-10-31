// 投稿の 1 回きりの演出（Web 版・Mac アプリ）：ハリセンでバシッと揺れる・ちゃぶ台返しで消える。
// ブラウザの CSS のアニメーションで動かす（一覧の行に何十と並ぶので、JavaScript で毎フレーム動かさない。10-23・10-59 章）。
// 動いているあいだだけアニメーションのスタイルを付け、終わったら外す（次にまた付けると、もう一度動く）
import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { CHABUDAI_MS, useNoteFx } from "@/lib/comedy";
import { CrashWord, DISHES, DishArt, TableArt } from "./ChabudaiArt";

const SHAKE_MS = 420;

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない（cssLoop.web.ts と同じ）
const css = StyleSheet.create({
  shake: {
    animationKeyframes: [
      {
        "0%": { transform: "translateX(0px)" },
        "12%": { transform: "translateX(-14px) rotate(-1deg)" },
        "30%": { transform: "translateX(12px) rotate(1deg)" },
        "50%": { transform: "translateX(-8px)" },
        "70%": { transform: "translateX(5px)" },
        "100%": { transform: "translateX(0px)" },
      },
    ],
    animationDuration: `${SHAKE_MS}ms`,
    animationTimingFunction: "ease-out",
  },
  out: {
    animationKeyframes: [
      {
        "0%": { opacity: 1, transform: "translateY(0px) rotate(0deg)" },
        "35%": { opacity: 1, transform: "translateY(-4px) rotate(-3deg)" },
        "100%": { opacity: 0, transform: "translateY(18px) rotate(5deg)" },
      },
    ],
    animationDuration: `${CHABUDAI_MS}ms`,
    animationTimingFunction: "ease-in",
    animationFillMode: "forwards",
  },
  table: {
    animationKeyframes: [
      {
        "0%": { opacity: 1, transform: "translate(0px, 24px) rotate(0deg)" },
        "40%": { opacity: 1, transform: "translate(14px, -34px) rotate(-80deg)" },
        "75%": { opacity: 1, transform: "translate(27px, -16px) rotate(-150deg)" },
        "100%": { opacity: 0, transform: "translate(36px, -10px) rotate(-200deg)" },
      },
    ],
    animationDuration: `${CHABUDAI_MS}ms`,
    animationTimingFunction: "cubic-bezier(0.2, 0.7, 0.3, 1)",
    animationFillMode: "forwards",
  },
  word: {
    opacity: 0,
    animationKeyframes: [
      {
        "0%": { opacity: 0, transform: "scale(0.4)" },
        "25%": { opacity: 0, transform: "scale(0.4)" },
        "40%": { opacity: 1, transform: "scale(1.2)" },
        "50%": { opacity: 1, transform: "scale(1)" },
        "85%": { opacity: 1, transform: "scale(1)" },
        "100%": { opacity: 0, transform: "scale(1)" },
      },
    ],
    animationDuration: `${CHABUDAI_MS}ms`,
    animationFillMode: "forwards",
  },
  ...Object.fromEntries(
    DISHES.map((d) => [
      `dish_${d.kind}`,
      {
        animationKeyframes: [
          {
            "0%": { opacity: 1, transform: "translate(0px, 10px) rotate(0deg)" },
            "50%": { opacity: 1, transform: `translate(${d.x / 2}px, ${d.y}px) rotate(${d.spin / 2}deg)` },
            "75%": { opacity: 1, transform: `translate(${(d.x * 3) / 4}px, ${d.y + 12}px) rotate(${(d.spin * 3) / 4}deg)` },
            "100%": { opacity: 0, transform: `translate(${d.x}px, ${d.y + 30}px) rotate(${d.spin}deg)` },
          },
        ],
        animationDuration: `${CHABUDAI_MS}ms`,
        animationTimingFunction: "ease-out",
        animationFillMode: "forwards",
      },
    ]),
  ),
} as unknown as Record<string, ViewStyle>);

/** plays が増えてから ms のあいだだけ true */
function usePlaying(plays: number, ms: number): boolean {
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (plays === 0) return;
    const t = setTimeout(() => setDone(plays), ms);
    return () => clearTimeout(t);
  }, [plays, ms]);
  return plays > done;
}

export function ComedyStage({ id, children }: { id: string; children: ReactNode }) {
  const fx = useNoteFx(id);
  const reduced = useReducedMotion();
  // はじめから数が付いていた（行の使い回し・開き直し）ときは動かさない。増えたときだけ 1 回
  const [start, setStart] = useState({ id, shake: fx.shake, flip: fx.flip });
  if (start.id !== id) setStart({ id, shake: fx.shake, flip: fx.flip });
  const base = start.id === id ? start : fx;
  const shaking = usePlaying(reduced ? 0 : Math.max(0, fx.shake - base.shake), SHAKE_MS);
  const flipping = usePlaying(reduced ? 0 : Math.max(0, fx.flip - base.flip), CHABUDAI_MS + 300);
  return (
    <>
      <View style={flipping ? css.out : shaking ? css.shake : undefined}>{children}</View>
      {flipping ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill} className="items-center justify-center">
          <View style={css.table}>
            <TableArt />
          </View>
          {DISHES.map((d) => (
            <View key={d.kind} style={[{ position: "absolute" }, css[`dish_${d.kind}`]]}>
              <DishArt kind={d.kind} />
            </View>
          ))}
          <View style={[{ position: "absolute", top: 4 }, css.word]}>
            <CrashWord />
          </View>
        </View>
      ) : null}
    </>
  );
}
