// 投稿の 1 回きりの演出（iPhone・Android 版）：ハリセンを送ったらバシッと横に揺れる・ちゃぶ台返しで消える。
// 一覧の行に何十と並ぶので、Reanimated にしない（React Native の Animated。値は動くまで画面の側に何も置かない。pressFx.tsx と同じ）。
// ちゃぶ台の絵は、ひっくり返しているあいだだけ置く。Web 版は ComedyStage.web.tsx（CSS のアニメーション）
import { useEffect, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { CHABUDAI_MS, useNoteFx } from "@/lib/comedy";
import { CrashWord, DISHES, DishArt, TableArt } from "./ChabudaiArt";

export function ComedyStage({ id, children }: { id: string; children: ReactNode }) {
  const fx = useNoteFx(id);
  const reduced = useReducedMotion();
  const [shake] = useState(() => new Animated.Value(0));
  const [out] = useState(() => new Animated.Value(0));
  const [style] = useState(() => ({
    opacity: out.interpolate({ inputRange: [0, 0.35, 1], outputRange: [1, 1, 0] }),
    transform: [
      { translateX: shake },
      { translateY: out.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, -4, 18] }) },
      { rotate: out.interpolate({ inputRange: [0, 0.35, 1], outputRange: ["0deg", "-3deg", "5deg"] }) },
    ],
  }));
  // はじめから数が付いていた（行の使い回し・開き直し）ときは動かさない。増えたときだけ 1 回
  const [start, setStart] = useState({ id, shake: fx.shake, flip: fx.flip });
  if (start.id !== id) setStart({ id, shake: fx.shake, flip: fx.flip });
  const startShake = start.id === id ? start.shake : fx.shake;
  const startFlip = start.id === id ? start.flip : fx.flip;

  useEffect(() => {
    if (fx.shake <= startShake || reduced) return;
    shake.stopAnimation();
    shake.setValue(0);
    const step = (to: number, ms: number) => Animated.timing(shake, { toValue: to, duration: ms, easing: Easing.out(Easing.quad), useNativeDriver: true });
    Animated.sequence([step(-14, 45), step(12, 55), step(-8, 55), step(5, 55), step(0, 70)]).start();
  }, [fx.shake, startShake, reduced, shake]);

  const flipping = usePlaying(fx.flip > startFlip && !reduced ? fx.flip - startFlip : 0, CHABUDAI_MS + 300);
  useEffect(() => {
    if (fx.flip <= startFlip || reduced) return;
    out.setValue(0);
    Animated.timing(out, { toValue: 1, duration: CHABUDAI_MS, easing: Easing.in(Easing.quad), useNativeDriver: true }).start();
  }, [fx.flip, startFlip, reduced, out]);

  // 動きの値（補間）は、ハリセン・ちゃぶ台返しが届いたあとだけ付ける（行ごとに補間の部品を作らない。部品の種類は変えないので、中身は作り直さない）
  const live = fx.shake > startShake || fx.flip > startFlip;
  return (
    <>
      <Animated.View style={live ? (style as Animated.WithAnimatedValue<StyleProp<ViewStyle>>) : undefined}>{children}</Animated.View>
      {flipping ? <ChabudaiFlip /> : null}
    </>
  );
}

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

/** ちゃぶ台がはね上がって裏返り、食器が飛び、「ガッシャーン！」 */
function ChabudaiFlip() {
  const [p] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(p, { toValue: 1, duration: CHABUDAI_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [p]);
  const fade = p.interpolate({ inputRange: [0, 0.75, 1], outputRange: [1, 1, 0] });
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} className="items-center justify-center">
      <Animated.View
        style={{
          opacity: fade,
          transform: [
            { translateX: p.interpolate({ inputRange: [0, 1], outputRange: [0, 36] }) },
            { translateY: p.interpolate({ inputRange: [0, 0.4, 1], outputRange: [24, -34, -10] }) },
            { rotate: p.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-200deg"] }) },
          ],
        }}
      >
        <TableArt />
      </Animated.View>
      {DISHES.map((d) => (
        <Animated.View
          key={d.kind}
          style={{
            position: "absolute",
            opacity: fade,
            transform: [
              { translateX: p.interpolate({ inputRange: [0, 1], outputRange: [0, d.x] }) },
              { translateY: p.interpolate({ inputRange: [0, 0.5, 1], outputRange: [10, d.y, d.y + 30] }) },
              { rotate: p.interpolate({ inputRange: [0, 1], outputRange: ["0deg", `${d.spin}deg`] }) },
            ],
          }}
        >
          <DishArt kind={d.kind} />
        </Animated.View>
      ))}
      <Animated.View
        style={{
          position: "absolute",
          top: 4,
          opacity: p.interpolate({ inputRange: [0, 0.25, 0.4, 0.85, 1], outputRange: [0, 0, 1, 1, 0] }),
          transform: [{ scale: p.interpolate({ inputRange: [0.25, 0.4, 0.5], outputRange: [0.4, 1.2, 1], extrapolate: "clamp" }) }],
        }}
      >
        <CrashWord />
      </Animated.View>
    </View>
  );
}
