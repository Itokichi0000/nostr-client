// 演出レイヤーの Web 版（Mac アプリも）。粒はブラウザの Web Animations（element.animate）で動かす。transform と opacity だけなので、
// 動きはブラウザの合成のスレッドで走り、JavaScript は毎フレーム動かない。CSS の keyframes を粒ごとに作らない
// （作るたびにページの CSS が増え続ける）。呼び出し口は fxBus.ts の playFx
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { useTopHost } from "../overlay/hostStack";
import { clearFx, endFx, useFx, type FxRun } from "./fxBus";
import { ParticleFace, particleBox } from "./ParticleFace";
import { makeParticles, particleTrack } from "./particles";

type Animatable = { animate?: (frames: Keyframe[], options: KeyframeAnimationOptions) => Animation };

function Run({ run, width, height }: { run: FxRun; width: number; height: number }) {
  const [{ particles, totalMs }] = useState(() => makeParticles({ kind: run.kind, width, height, at: run.at, strength: run.strength, emoji: run.emoji, seed: run.seed }));
  const nodes = useRef<(View | null)[]>([]);

  useLayoutEffect(() => {
    const anims: Animation[] = [];
    particles.forEach((p, i) => {
      const el = nodes.current[i] as unknown as Animatable | null;
      if (!el || typeof el.animate !== "function") return;
      const tr = particleTrack(p, totalMs);
      const frames: Keyframe[] = tr.input.map((offset, k) => ({
        offset,
        opacity: tr.opacity[k],
        transform: `translate(${tr.x[k].toFixed(1)}px, ${tr.y[k].toFixed(1)}px) rotate(${tr.rot[k].toFixed(1)}deg) scale(${tr.scale[k].toFixed(3)})`,
      }));
      anims.push(el.animate(frames, { duration: totalMs, easing: "linear", fill: "both" }));
    });
    // 終わりはタイマーで知る（タブが隠れているあいだ、ブラウザはアニメーションの終わりを遅らせることがある）
    const timer = setTimeout(() => endFx(run.runId), totalMs + 60);
    return () => {
      clearTimeout(timer);
      for (const a of anims) a.cancel();
    };
  }, [particles, totalMs, run.runId]);

  return (
    <>
      {particles.map((p, i) => (
        <View
          key={p.key}
          ref={(el) => {
            nodes.current[i] = el;
          }}
          testID="fx-particle"
          // 動きはじめる前は見えない（animate が付くまでの一瞬に、はじめの位置で光らないように）
          style={[particleBox(p), { opacity: 0, willChange: "transform, opacity" } as object]}
        >
          <ParticleFace p={p} />
        </View>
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

  // ほかのタブ・アプリを見ているあいだは、動いているもの・順番待ちをやめる
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== "visible") clearFx();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);
  // 視差効果を減らす：粒は出さず、頼まれた演出はすぐ終わったことにする
  useEffect(() => {
    if (reduced && runs.length > 0) clearFx();
  }, [reduced, runs.length]);

  if (!top || reduced || runs.length === 0) return null;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.layer]} testID="fx-layer" aria-hidden>
      {runs.map((run) => (
        <Run key={run.runId} run={run} width={width} height={height} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // 広い画面（3 列）でも、ウインドウいっぱいに重ねる。粒がはみ出しても、スクロールバーを出さない
  layer: { position: "fixed" as "absolute", overflow: "hidden", zIndex: 50 },
});
