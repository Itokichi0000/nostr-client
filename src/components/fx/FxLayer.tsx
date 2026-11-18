// 演出レイヤー（iPhone・Android）。画面いっぱいの、押せない透明の層に、動いているあいだだけ粒を置く。
// 1 つの演出につき Animated の値は 1 つ（0 → 1）。粒ごとの位置・濃さ・回転は、その値からの interpolate で決まり、
// 動きは UI のスレッドで走る（useNativeDriver。JavaScript は毎フレーム動かない）。呼び出し口は fxBus.ts の playFx
import { useEffect, useMemo, useState } from "react";
import { Animated, AppState, Easing, StyleSheet, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { useTopHost } from "../overlay/hostStack";
import { clearFx, endFx, useFx, type FxRun } from "./fxBus";
import { ParticleFace, particleBox } from "./ParticleFace";
import { makeParticles, particleTrack, type Particle } from "./particles";

function Mote({ p, totalMs, progress }: { p: Particle; totalMs: number; progress: Animated.Value }) {
  const style = useMemo(() => {
    const tr = particleTrack(p, totalMs);
    const at = (outputRange: number[] | string[]) => progress.interpolate({ inputRange: tr.input, outputRange });
    return {
      opacity: at(tr.opacity),
      transform: [{ translateX: at(tr.x) }, { translateY: at(tr.y) }, { rotate: at(tr.rot.map((d) => `${d}deg`)) }, { scale: at(tr.scale) }],
    };
  }, [p, totalMs, progress]);
  return (
    <Animated.View style={[particleBox(p), style]}>
      <ParticleFace p={p} />
    </Animated.View>
  );
}

function Run({ run, width, height }: { run: FxRun; width: number; height: number }) {
  // 粒は、置いたときの画面の大きさで 1 回だけ決める（途中で画面の向きが変わっても、そのまま終える）
  const [{ particles, totalMs }] = useState(() => makeParticles({ kind: run.kind, width, height, at: run.at, strength: run.strength, emoji: run.emoji, seed: run.seed }));
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const anim = Animated.timing(progress, { toValue: 1, duration: totalMs, easing: Easing.linear, useNativeDriver: true });
    anim.start(() => endFx(run.runId));
    return () => anim.stop();
  }, [progress, totalMs, run.runId]);
  return (
    <>
      {particles.map((p) => (
        <Mote key={p.key} p={p} totalMs={totalMs} progress={progress} />
      ))}
    </>
  );
}

/** いちばん上の画面に置く、演出の層。何も動いていないあいだは何も置かない */
export function FxLayer() {
  const top = useTopHost("fx");
  const runs = useFx((s) => s.runs);
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();

  // アプリが裏に回ったら、動いているもの・順番待ちをやめる（戻ったときに、古い演出が続きから動かないように）
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") clearFx();
    });
    return () => sub.remove();
  }, []);
  // 視差効果を減らす：粒は出さず、頼まれた演出はすぐ終わったことにする
  useEffect(() => {
    if (reduced && runs.length > 0) clearFx();
  }, [reduced, runs.length]);

  if (!top || reduced || runs.length === 0) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} testID="fx-layer" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {runs.map((run) => (
        <Run key={run.runId} run={run} width={width} height={height} />
      ))}
    </View>
  );
}
