// 「草」が生える：kind 7 の中身が「草」のリアクションが付くほど、投稿の下に草が生える。
// 1〜9 はちょろっと、10 から「草原」、100 から「大草原」。一覧の行に何十と並ぶので、ふだんは動かない絵（SVG）だけ。
// 自分が押した直後（justReacted）だけ、下からにょきっと伸びる（動くときだけ動きの部品を置く。motion.tsx の Bump と同じ形）
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming } from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";

import { kusaStage, type KusaStage } from "@/lib/comedy";
import { formatNumber } from "@/lib/format";
import { Txt } from "../Txt";
import { t } from "@/i18n";

/** 草の色（アクセントの色を変えても変えない。絵の色） */
const GRASS_DARK = "#3c9a3f";
const GRASS_LIGHT = "#74c94f";
export const KUSA_TEXT = "#2f9a46";

/** 投稿の id から決まる乱数（同じ投稿はいつも同じ生え方） */
function seeded(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

type Art = { w: number; h: number; dark: string; light: string; flowers: { x: number; y: number; c: string }[] };

/** 草の絵（色ごとに 1 本の path にまとめる） */
function drawGrass(id: string, n: number, stage: KusaStage): Art {
  const rnd = seeded(id);
  const h = stage.size === "wide" ? 28 : stage.size === "field" ? 24 : 20;
  const w = stage.size === "wide" ? 236 : stage.size === "field" ? 150 : 22 + Math.min(n, 9) * 6;
  const blades = stage.size === "wide" ? 46 : stage.size === "field" ? 26 : Math.min(n, 9) + 2;
  let dark = "";
  let light = "";
  for (let i = 0; i < blades; i++) {
    const x = 4 + ((w - 8) * (i + rnd() * 0.8)) / blades;
    const tall = h * (0.45 + rnd() * 0.55);
    const lean = (rnd() - 0.5) * 9;
    const half = 1.6 + rnd() * 1.6;
    const d = `M${(x - half).toFixed(1)} ${h}Q${(x - half * 0.2 + lean * 0.3).toFixed(1)} ${(h - tall * 0.55).toFixed(1)} ${(x + lean).toFixed(1)} ${(h - tall).toFixed(1)}Q${(x + half * 0.4 + lean * 0.3).toFixed(1)} ${(h - tall * 0.55).toFixed(1)} ${(x + half).toFixed(1)} ${h}Z`;
    if (i % 3 === 1) light += d;
    else dark += d;
  }
  // 草原から先は、ところどころに花
  const flowers: Art["flowers"] = [];
  const count = stage.size === "wide" ? 7 : stage.size === "field" ? 3 : 0;
  for (let i = 0; i < count; i++) flowers.push({ x: 8 + rnd() * (w - 16), y: h * (0.25 + rnd() * 0.35), c: i % 2 ? "#ffd23f" : "#ff8fb1" });
  return { w, h, dark, light, flowers };
}

/** 草の絵と、言葉（草・草原・大草原）と数 */
export const KusaPatch = memo(function KusaPatch({ id, n, fresh }: { id: string; n: number; fresh: boolean }) {
  const stage = kusaStage(n);
  const art = useMemo(() => drawGrass(id, n, stage), [id, n, stage]);
  return (
    <View
      className="flex-row flex-wrap items-end gap-x-[6px]"
      accessibilityRole="text"
      accessibilityLabel={t("{word}が生えています（草 {n}件）", { word: t(stage.word), n })}
    >
      <Grow play={fresh}>
        <Svg width={art.w} height={art.h} viewBox={`0 0 ${art.w} ${art.h}`} pointerEvents="none">
          <Path d={art.dark} fill={GRASS_DARK} />
          <Path d={art.light} fill={GRASS_LIGHT} />
          {art.flowers.map((f, i) => (
            <Circle key={i} cx={f.x} cy={f.y} r={2.4} fill={f.c} />
          ))}
        </Svg>
      </Grow>
      <Txt
        className={`font-bold ${stage.size === "wide" ? "text-[14px]" : "text-[12px]"}`}
        maxFontSizeMultiplier={1.2}
        style={{ color: KUSA_TEXT }}
      >
        {stage.word} {formatNumber(n)}
      </Txt>
    </View>
  );
});

/** 自分が押した直後だけ、下から伸びる。動き終えたら、ふつうの View に戻す */
function Grow({ play, children }: { play: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const [plays, setPlays] = useState(() => (play && !reduced ? 1 : 0));
  const [prev, setPrev] = useState(play);
  if (play !== prev) {
    setPrev(play);
    if (play && !reduced) setPlays((p) => p + 1);
  }
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (plays === 0) return;
    const t = setTimeout(() => setDone(plays), 700);
    return () => clearTimeout(t);
  }, [plays]);
  if (plays <= done) return <View>{children}</View>;
  return <GrowPlayer plays={plays}>{children}</GrowPlayer>;
}

function GrowPlayer({ plays, children }: { plays: number; children: ReactNode }) {
  const s = useSharedValue(0.15);
  useEffect(() => {
    s.set(0.15);
    s.set(withSequence(withTiming(1.12, { duration: 220 }), withSpring(1, { damping: 8, stiffness: 240 })));
  }, [plays, s]);
  const anim = useAnimatedStyle(() => ({ transform: [{ scaleY: s.get() }] }));
  return <Animated.View style={[{ transformOrigin: "bottom" }, anim]}>{children}</Animated.View>;
}
