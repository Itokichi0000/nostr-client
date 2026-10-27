// 広場の地面と空（1 枚の SVG）。芝生・道・木・花・ベンチ・街灯と、上の空の丘と狼煙。
// 朝・昼・夕方・夜で色が変わり、夕方と夜は街灯と焚き火が灯る。時刻の帯が変わるまで描き直さない
import { memo, useMemo } from "react";
import { View } from "react-native";
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import { skyAt, type Sky } from "@/lib/sky";
import { useSvgId } from "@/lib/svgId";
import { dist, seeded, SKY_HEIGHT, type Point, type World } from "./plazaModel";
import { Flicker } from "./PlazaMotion";

export type TimeOfDay = "morning" | "day" | "evening" | "night";

export function timeOfDay(date: Date): TimeOfDay {
  const name = skyAt(date).name;
  return name === "朝" ? "morning" : name === "昼" ? "day" : name === "夕方" ? "evening" : "night";
}

/** 時刻ごとの地面の色 */
const GROUND: Record<TimeOfDay, { grass: string; tuft: string; path: string; edge: string; crown: [string, string]; trunk: string; bench: string; dim: number }> = {
  morning: { grass: "#b5e39b", tuft: "#8fcf76", path: "#f3e2b8", edge: "#e2c98f", crown: ["#6cc164", "#52a64f"], trunk: "#9a6a43", bench: "#b9814f", dim: 1 },
  day: { grass: "#a7dd8c", tuft: "#86c96c", path: "#f0ddb0", edge: "#dcc388", crown: ["#62b95b", "#4a9f49"], trunk: "#966540", bench: "#b07a4a", dim: 1 },
  evening: { grass: "#b9c07c", tuft: "#9aa35f", path: "#e9cd98", edge: "#d1b077", crown: ["#7f9a4c", "#66803c"], trunk: "#7f5638", bench: "#9a6a43", dim: 0.85 },
  night: { grass: "#2f4f3e", tuft: "#264334", path: "#5d5546", edge: "#4c4538", crown: ["#25503a", "#1c3f2d"], trunk: "#4a3526", bench: "#5e4532", dim: 0.55 },
};

const FLOWERS = ["#ff8fab", "#ffd166", "#ffffff", "#b388ff", "#ff9f68", "#7ad3ff"];

/** 街灯の場所（焚き火のまわりの道ぞい） */
export function lampSpots(world: World): Point[] {
  const { fire, width, height } = world;
  return [
    { x: fire.x - 170, y: fire.y - 40 },
    { x: fire.x + 170, y: fire.y - 40 },
    { x: fire.x - 150, y: fire.y + 110 },
    { x: fire.x + 150, y: fire.y + 110 },
  ].filter((p) => p.x > 30 && p.x < width - 30 && p.y < height - 30);
}

function Hills({ width, sky, id }: { width: number; sky: Sky; id: string }) {
  const w = width;
  const far = `M0 ${SKY_HEIGHT - 52} Q ${w * 0.12} ${SKY_HEIGHT - 92} ${w * 0.27} ${SKY_HEIGHT - 60} T ${w * 0.55} ${SKY_HEIGHT - 66} T ${w * 0.82} ${SKY_HEIGHT - 58} T ${w} ${SKY_HEIGHT - 80} V ${SKY_HEIGHT + 10} H 0 Z`;
  const mid = `M0 ${SKY_HEIGHT - 26} Q ${w * 0.18} ${SKY_HEIGHT - 58} ${w * 0.38} ${SKY_HEIGHT - 30} T ${w * 0.7} ${SKY_HEIGHT - 34} T ${w} ${SKY_HEIGHT - 28} V ${SKY_HEIGHT + 10} H 0 Z`;
  // 丘の上の狼煙（Noroshi の名前のもと）：火の点と、上へ細くなるけむり
  const smokes = [
    { x: w * 0.12, y: SKY_HEIGHT - 82 },
    { x: w * 0.55, y: SKY_HEIGHT - 66 },
    { x: w * 0.9, y: SKY_HEIGHT - 70 },
  ];
  const lit = sky.stars ? "#ffcf6b" : "#ff8a3d";
  return (
    <G>
      <Rect x={0} y={0} width={w} height={SKY_HEIGHT + 10} fill={`url(#${id}-sky)`} />
      {sky.sun ? <Circle cx={w * 0.78} cy={36} r={16} fill={sky.sun} opacity={0.95} /> : null}
      {sky.stars
        ? [...Array(26)].map((_, i) => {
            const r = seeded(i * 97 + 13);
            return <Circle key={i} cx={r() * w} cy={6 + r() * (SKY_HEIGHT - 70)} r={0.6 + r() * 1.2} fill="#fff7d6" opacity={0.5 + r() * 0.5} />;
          })
        : null}
      {sky.stars ? <Circle cx={w * 0.2} cy={30} r={11} fill="#fff3c4" opacity={0.9} /> : null}
      <Path d={far} fill={sky.far} />
      {smokes.map((s, i) => (
        <G key={i}>
          <Circle cx={s.x} cy={s.y - 13} r={5} fill="#ffffff" opacity={0.42} />
          <Circle cx={s.x + 4} cy={s.y - 25} r={6.5} fill="#ffffff" opacity={0.3} />
          <Circle cx={s.x + 1} cy={s.y - 40} r={8} fill="#ffffff" opacity={0.18} />
          <Circle cx={s.x} cy={s.y - 3} r={3} fill={lit} />
        </G>
      ))}
      <Path d={mid} fill={sky.mid} />
    </G>
  );
}

function Tree({ p, g, scale }: { p: Point; g: (typeof GROUND)[TimeOfDay]; scale: number }) {
  return (
    <G transform={`translate(${p.x} ${p.y}) scale(${scale})`}>
      <Ellipse cx={0} cy={2} rx={22} ry={7} fill="rgba(0,0,0,0.13)" />
      <Rect x={-4} y={-22} width={8} height={24} rx={3} fill={g.trunk} />
      <Circle cx={0} cy={-38} r={22} fill={g.crown[1]} />
      <Circle cx={-11} cy={-32} r={15} fill={g.crown[0]} />
      <Circle cx={10} cy={-44} r={14} fill={g.crown[0]} />
      <Circle cx={-5} cy={-48} r={6} fill="#ffffff" opacity={0.14} />
    </G>
  );
}

function Bench({ p, g }: { p: Point; g: (typeof GROUND)[TimeOfDay] }) {
  return (
    <G transform={`translate(${p.x} ${p.y})`}>
      <Ellipse cx={0} cy={6} rx={28} ry={5} fill="rgba(0,0,0,0.12)" />
      <Rect x={-24} y={-16} width={48} height={7} rx={3} fill={g.bench} />
      <Rect x={-24} y={-6} width={48} height={7} rx={3} fill={g.bench} />
      <Rect x={-20} y={0} width={4} height={7} rx={1.5} fill={g.trunk} />
      <Rect x={16} y={0} width={4} height={7} rx={1.5} fill={g.trunk} />
    </G>
  );
}

function Lamp({ p, lit }: { p: Point; lit: boolean }) {
  return (
    <G transform={`translate(${p.x} ${p.y})`}>
      <Ellipse cx={0} cy={2} rx={9} ry={3} fill="rgba(0,0,0,0.15)" />
      <Rect x={-2} y={-44} width={4} height={46} rx={2} fill="#5d5670" />
      <Rect x={-8} y={-54} width={16} height={12} rx={5} fill={lit ? "#ffe9a8" : "#e7e1ee"} stroke="#5d5670" strokeWidth={2} />
    </G>
  );
}

/** 広場の地面（人より下に描くもの） */
export const PlazaGround = memo(function PlazaGround({ world, tod }: { world: World; tod: TimeOfDay }) {
  const id = useSvgId("plaza");
  const g = GROUND[tod];
  const sky = skyAt(new Date(2026, 0, 1, tod === "morning" ? 7 : tod === "day" ? 12 : tod === "evening" ? 17 : 22));
  const lit = tod === "evening" || tod === "night";
  const { width: W, height: H, fire } = world;
  const lamps = useMemo(() => lampSpots(world), [world]);

  // 木・花・草：持ち場と道をよけて、毎回同じところに置く
  const deco = useMemo(() => {
    const rand = seeded(W * 31 + H);
    const blocked = (p: Point, r: number) =>
      world.slots.some((s) => dist(s, p) < r) ||
      dist(p, fire) < 150 ||
      Math.abs(p.x - fire.x) < 26 ||
      Math.abs(p.y - fire.y) < 22 ||
      lamps.some((l) => dist(l, p) < 26);
    const trees: { p: Point; scale: number }[] = [];
    for (let y = SKY_HEIGHT + 60; y < H - 20; y += 96) {
      for (const x of [26 + rand() * 18, W - 26 - rand() * 18]) {
        const p = { x, y: y + rand() * 40 };
        if (!world.slots.some((s) => dist(s, p) < 58)) trees.push({ p, scale: 0.8 + rand() * 0.35 });
      }
    }
    const flowers: { p: Point; color: string }[] = [];
    const tufts: Point[] = [];
    for (let i = 0; i < 260 && (flowers.length < 46 || tufts.length < 70); i++) {
      const p = { x: 20 + rand() * (W - 40), y: SKY_HEIGHT + 24 + rand() * (H - SKY_HEIGHT - 40) };
      if (blocked(p, 34)) continue;
      if (i % 3 === 0 && flowers.length < 46) flowers.push({ p, color: FLOWERS[Math.floor(rand() * FLOWERS.length)] });
      else if (tufts.length < 70) tufts.push(p);
    }
    return { trees: trees.sort((a, b) => a.p.y - b.p.y), flowers, tufts };
  }, [W, H, world.slots, fire, lamps]);

  const road = `M ${fire.x} ${SKY_HEIGHT + 10} L ${fire.x} ${H} M 0 ${fire.y} Q ${W * 0.25} ${fire.y - 18} ${fire.x} ${fire.y} T ${W} ${fire.y}`;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: W, height: H }}>
      <Svg width={W} height={H}>
        <Defs>
          <LinearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
            {sky.stops.map((c, i) => (
              <Stop key={i} offset={i / Math.max(1, sky.stops.length - 1)} stopColor={c} />
            ))}
          </LinearGradient>
          <RadialGradient id={`${id}-glow`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#ffcf6b" stopOpacity={tod === "night" ? 0.55 : 0.35} />
            <Stop offset="1" stopColor="#ffcf6b" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={W} height={H} fill={g.grass} />
        <Hills width={W} sky={sky} id={id} />
        {/* 丘のふもと（芝生につながる） */}
        <Path d={`M0 ${SKY_HEIGHT - 4} Q ${W * 0.3} ${SKY_HEIGHT - 20} ${W * 0.55} ${SKY_HEIGHT - 2} T ${W} ${SKY_HEIGHT - 8} V ${SKY_HEIGHT + 30} H 0 Z`} fill={g.grass} />
        {deco.tufts.map((p, i) => (
          <Path key={i} d={`M ${p.x - 4} ${p.y} l 2 -5 l 2 5 l 2 -6 l 2 6`} stroke={g.tuft} strokeWidth={1.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        ))}
        {/* 道と、焚き火のまわりの広場 */}
        <Path d={road} stroke={g.edge} strokeWidth={40} fill="none" strokeLinecap="round" />
        <Path d={road} stroke={g.path} strokeWidth={32} fill="none" strokeLinecap="round" />
        <Ellipse cx={fire.x} cy={fire.y + 8} rx={138} ry={82} fill={g.edge} />
        <Ellipse cx={fire.x} cy={fire.y + 8} rx={132} ry={77} fill={g.path} />
        {[...Array(14)].map((_, i) => {
          const a = (i / 14) * Math.PI * 2;
          return <Ellipse key={i} cx={fire.x + Math.cos(a) * 112} cy={fire.y + 8 + Math.sin(a) * 62} rx={9} ry={5} fill={g.edge} opacity={0.7} />;
        })}
        {world.topicFires.map((f, i) => (
          <Ellipse key={i} cx={f.x} cy={f.y + 6} rx={52} ry={30} fill={g.path} opacity={0.85} />
        ))}
        {deco.flowers.map((f, i) => (
          <G key={i} opacity={g.dim}>
            <Circle cx={f.p.x - 2.5} cy={f.p.y} r={2.6} fill={f.color} />
            <Circle cx={f.p.x + 2.5} cy={f.p.y} r={2.6} fill={f.color} />
            <Circle cx={f.p.x} cy={f.p.y - 2.5} r={2.6} fill={f.color} />
            <Circle cx={f.p.x} cy={f.p.y + 2.5} r={2.6} fill={f.color} />
            <Circle cx={f.p.x} cy={f.p.y} r={1.6} fill="#ffcf3f" />
          </G>
        ))}
        <Bench p={{ x: fire.x - 92, y: fire.y - 40 }} g={g} />
        <Bench p={{ x: fire.x + 92, y: fire.y - 40 }} g={g} />
        {lit ? lamps.map((l, i) => <Circle key={i} cx={l.x} cy={l.y - 6} r={58} fill={`url(#${id}-glow)`} />) : null}
        {lit ? <Ellipse cx={fire.x} cy={fire.y + 4} rx={120} ry={80} fill={`url(#${id}-glow)`} /> : null}
        {lamps.map((l, i) => (
          <Lamp key={i} p={l} lit={lit} />
        ))}
        {deco.trees.map((t, i) => (
          <Tree key={i} p={t.p} g={g} scale={t.scale} />
        ))}
        {/* 夜は全体を少し暗く（焚き火・街灯のまわりだけ明るく見える） */}
        {tod === "night" ? <Rect x={0} y={SKY_HEIGHT} width={W} height={H - SKY_HEIGHT} fill="#0b0820" opacity={0.18} /> : null}
      </Svg>
    </View>
  );
});

/** 焚き火（薪と、ゆらめく炎）。big はまんなかの焚き火 */
export function Campfire({ p, big, paused }: { p: Point; big: boolean; paused: boolean }) {
  const s = big ? 1 : 0.7;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: p.x - 30 * s, top: p.y - 52 * s, width: 60 * s, height: 60 * s, zIndex: Math.round(p.y) }}>
      <Svg width={60 * s} height={60 * s} viewBox="0 0 60 60" style={{ position: "absolute" }}>
        <Ellipse cx={30} cy={52} rx={22} ry={6} fill="rgba(0,0,0,0.18)" />
        <Rect x={10} y={44} width={40} height={8} rx={4} fill="#7a4b2c" transform="rotate(-14 30 48)" />
        <Rect x={10} y={44} width={40} height={8} rx={4} fill="#8c5733" transform="rotate(14 30 48)" />
        {[0, 1, 2, 3, 4, 5].map((i) => {
          const a = Math.PI + (i / 5) * Math.PI;
          return <Ellipse key={i} cx={30 + Math.cos(a) * -24} cy={52 + Math.sin(a) * -5} rx={4.5} ry={3.5} fill="#9a9aa8" />;
        })}
      </Svg>
      <Flicker paused={paused}>
        <Svg width={60 * s} height={50 * s} viewBox="0 0 60 50">
          <Path d="M30 4 C 40 16 46 24 44 34 C 42 44 36 48 30 48 C 24 48 17 44 16 34 C 15 26 22 22 24 14 C 27 20 29 22 30 24 C 32 16 31 10 30 4 Z" fill="#ff7a2f" />
          <Path d="M30 20 C 36 28 38 32 37 38 C 36 44 33 46 30 46 C 27 46 23 44 23 38 C 23 33 27 31 28 27 C 29 30 30 31 31 32 C 32 28 31 24 30 20 Z" fill="#ffd166" />
        </Svg>
      </Flicker>
    </View>
  );
}
