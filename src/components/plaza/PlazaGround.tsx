// 広場の地面（ドット絵、1 枚の SVG）。芝生・縁の茂み・石だたみの広場・木の床・飛び石・大きな木・花・街灯・ベンチ。
// ドットは色ごとに 1 本の path にまとめる（ドット 1 つずつ部品にすると重い）。朝・昼・夕方・夜で色が変わり、夕方と夜は街灯と焚き火が灯る。
// 時刻の帯が変わるまで描き直さない
import { memo, useMemo } from "react";
import { View } from "react-native";
import Svg, { Circle, Defs, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import { skyAt } from "@/lib/sky";
import { useSvgId } from "@/lib/svgId";
import { gridToLayers, OUTLINE, type Layer } from "./pixelArt";
import { EDGE, seeded, TILE, type Point, type Rect as Box, type World } from "./plazaModel";
import { Flicker } from "./PlazaMotion";

export type TimeOfDay = "morning" | "day" | "evening" | "night";

export function timeOfDay(date: Date): TimeOfDay {
  const name = skyAt(date).name;
  return name === "朝" ? "morning" : name === "昼" ? "day" : name === "夕方" ? "evening" : "night";
}

/** 地面の色（昼の色。ほかの時刻は上に色を重ねる） */
const C = {
  grass: "#7ec850",
  grassDark: "#67b13f",
  grassLight: "#98da68",
  bush: "#3f9a3f",
  bushDark: "#2e7a33",
  bushLight: "#58b84e",
  stone: "#dcdce4",
  stoneAlt: "#d0d0da",
  grout: "#b9b9c6",
  stoneEdge: "#8f8fa0",
  wood: "#f2c464",
  woodLight: "#ffdc8a",
  woodLine: "#d69c3c",
  woodEdge: "#a86e2a",
  trunk: "#8a5a32",
  trunkDark: "#6b4424",
  crown: "#3f9a3f",
  crownMid: "#58b84e",
  crownLight: "#7fd36a",
  crownDark: "#2f7f34",
  /** 木の影（石の上でも草の上でも見えるよう、半分すける色） */
  shadow: "rgba(24,60,24,0.28)",
  lampPost: "#4a4458",
};

const FLOWERS = ["#ff8fab", "#ffd166", "#ffffff", "#b388ff", "#ff9f68"];

/** 時刻ごとに地面に重ねる色 */
const TINT: Record<TimeOfDay, { color: string; opacity: number } | null> = {
  morning: { color: "#ffd9b0", opacity: 0.1 },
  day: null,
  evening: { color: "#ff7a2f", opacity: 0.07 },
  night: { color: "#0b1236", opacity: 0.46 },
};

/** 色ごとに長方形をためて、描く順を保ったまま path にする */
class Painter {
  layers: Layer[] = [];
  private parts: string[] = [];
  private color = "";
  /** px で長方形（TILE の倍数にそろえる） */
  rect(color: string, x: number, y: number, w: number, h: number) {
    if (w <= 0 || h <= 0) return;
    if (color !== this.color) this.flush(color);
    this.parts.push(`M${x} ${y}h${w}v${h}h${-w}z`);
  }
  /** ドット 1 つ */
  dot(color: string, x: number, y: number, w = 1, h = 1) {
    this.rect(color, x * TILE, y * TILE, w * TILE, h * TILE);
  }
  /** ドットの円（cx・cy・r はドット） */
  disc(color: string, cx: number, cy: number, r: number) {
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.floor(Math.sqrt(r * r - dy * dy));
      this.dot(color, cx - half, cy + dy, half * 2 + 1, 1);
    }
  }
  private flush(next: string) {
    if (this.parts.length > 0) this.layers.push({ color: this.color, d: this.parts.join("") });
    this.parts = [];
    this.color = next;
  }
  done(): Layer[] {
    this.flush("");
    return this.layers;
  }
}

const dotOf = (n: number) => Math.round(n / TILE);

function grass(p: Painter, w: World, rand: () => number) {
  p.rect(C.grass, 0, 0, w.width, w.height);
  // 草のすじ（濃い）と、明るいドット
  const cols = dotOf(w.width);
  const rows = dotOf(w.height);
  for (let i = 0; i < (cols * rows) / 30; i++) p.dot(C.grassDark, Math.floor(rand() * cols), Math.floor(rand() * rows), 1, 2);
  for (let i = 0; i < (cols * rows) / 60; i++) p.dot(C.grassLight, Math.floor(rand() * cols), Math.floor(rand() * rows));
}

/** 広場の縁の茂み（内側がもこもこ） */
function border(p: Painter, w: World, rand: () => number) {
  const e = dotOf(EDGE);
  const cols = dotOf(w.width);
  const rows = dotOf(w.height);
  const ring = (color: string, inset: number) => {
    p.dot(color, 0, 0, cols, e - inset);
    p.dot(color, 0, rows - e + inset, cols, e - inset);
    p.dot(color, 0, 0, e - inset, rows);
    p.dot(color, cols - e + inset, 0, e - inset, rows);
  };
  ring(C.bushDark, 0);
  const bumps: Point[] = [];
  for (let x = 0; x < cols; x += 7) bumps.push({ x, y: e - 1 }, { x, y: rows - e });
  for (let y = 0; y < rows; y += 7) bumps.push({ x: e - 1, y }, { x: cols - e, y });
  for (const b of bumps) p.disc(C.bushDark, b.x, b.y, 4 + Math.floor(rand() * 3));
  ring(C.bush, 3);
  for (const b of bumps) p.disc(C.bush, b.x + (b.x < e ? -1 : b.x > cols - e ? 1 : 0), b.y + (b.y < e ? -1 : b.y > rows - e ? 1 : 0), 3 + Math.floor(rand() * 2));
  for (const b of bumps) if (rand() < 0.6) p.dot(C.bushLight, b.x - 1, b.y - 2, 2, 1);
}

/** 石だたみ（れんがのようにずらした石） */
function stones(p: Painter, r: Box, rand: () => number) {
  const x0 = dotOf(r.x);
  const y0 = dotOf(r.y);
  const w = dotOf(r.w);
  const h = dotOf(r.h);
  p.dot(C.stoneEdge, x0 - 1, y0 - 1, w + 2, h + 3);
  p.dot(C.stone, x0, y0, w, h);
  const tw = 8;
  const th = 6;
  const tiles: { sx: number; ex: number; ty: number }[] = [];
  for (let ty = 0; ty < h; ty += th) {
    const off = (ty / th) % 2 ? tw / 2 : 0;
    for (let tx = -off; tx < w; tx += tw) tiles.push({ sx: Math.max(0, tx), ex: Math.min(w, tx + tw), ty });
  }
  // 少し色の違う石 → 目地（下と右）の順に、色ごとにまとめて
  for (const t of tiles) if (rand() < 0.25) p.dot(C.stoneAlt, x0 + t.sx, y0 + t.ty, t.ex - t.sx - 1, Math.min(th, h - t.ty) - 1);
  for (const t of tiles) {
    p.dot(C.grout, x0 + t.sx, y0 + Math.min(h, t.ty + th) - 1, t.ex - t.sx, 1);
    if (t.ex < w) p.dot(C.grout, x0 + t.ex - 1, y0 + t.ty, 1, Math.min(th, h - t.ty));
  }
}

/** 木の床（敷物）：板と、ひし形の模様 */
function deck(p: Painter, r: Box) {
  const x0 = dotOf(r.x);
  const y0 = dotOf(r.y);
  const w = dotOf(r.w);
  const h = dotOf(r.h);
  p.dot(C.woodEdge, x0 - 1, y0 - 1, w + 2, h + 3);
  p.dot(C.wood, x0, y0, w, h);
  for (let y = 4; y < h; y += 5) p.dot(C.woodLine, x0, y0 + y, w, 1);
  for (let y = 0; y < h; y += 5) {
    for (let x = ((y / 5) % 2) * 6; x < w; x += 12) {
      p.dot(C.woodLight, x0 + x + 2, y0 + y + 1, 2, 1);
      p.dot(C.woodLight, x0 + x + 1, y0 + y + 2, 4, 1);
      p.dot(C.woodLight, x0 + x + 2, y0 + y + 3, 2, 1);
    }
  }
}

/** 飛び石の場所（描くのは stepping でまとめて） */
function steppingPath(from: Point, to: Point): Point[] {
  const n = Math.max(2, Math.round(Math.hypot(to.x - from.x, to.y - from.y) / 44));
  const out: Point[] = [];
  for (let i = 1; i < n; i++) out.push({ x: dotOf(from.x + ((to.x - from.x) * i) / n), y: dotOf(from.y + ((to.y - from.y) * i) / n) });
  return out;
}

function stepping(p: Painter, list: Point[]) {
  for (const s of list) p.dot(C.stoneEdge, s.x - 4, s.y - 2, 8, 6);
  for (const s of list) p.dot(C.stone, s.x - 3, s.y - 2, 6, 4);
  for (const s of list) p.dot("#ffffff", s.x - 2, s.y - 2, 2, 1);
}

/** 大きな木（全部の木をまとめて、影 → 幹 → 葉の順に重ねる。色ごとの path の数を増やさないため） */
function trees(p: Painter, bases: Point[], rand: () => number) {
  const list = [...bases].sort((a, b) => a.y - b.y).map((b) => ({ x: dotOf(b.x), y: dotOf(b.y), cy: dotOf(b.y) - 30 }));
  const blobs = [[-12, 4, 11], [12, 5, 11], [-6, -10, 12], [8, -12, 11], [0, 8, 12]];
  for (const t of list)
    for (let dy = -3; dy <= 3; dy++) {
      const half = Math.floor(22 * Math.sqrt(1 - (dy * dy) / 12));
      p.dot(C.shadow, t.x - half + 4, t.y + dy, half * 2, 1);
    }
  for (const t of list) p.dot(C.trunkDark, t.x - 3, t.y - 14, 7, 15);
  for (const t of list) p.dot(C.trunk, t.x - 3, t.y - 14, 4, 15);
  for (const t of list) {
    p.disc(C.crownDark, t.x, t.cy + 1, 21);
    for (const [dx, dy, r] of blobs) p.disc(C.crownDark, t.x + dx, t.cy + dy, r + 1);
  }
  for (const t of list) {
    p.disc(C.crown, t.x, t.cy, 19);
    for (const [dx, dy, r] of blobs) p.disc(C.crown, t.x + dx, t.cy + dy - 1, r);
  }
  // 葉のかたまりごとに、左上を明るく（見本の木のように、もこもこに見せる）
  const clusters = [[0, -2, 16], ...blobs];
  for (const t of list) for (const [dx, dy, r] of clusters) p.disc(C.crownMid, t.x + dx - 2, t.cy + dy - 3, Math.max(3, r - 5));
  const leaf = (color: string, n: number) => {
    for (const t of list)
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const rr = rand() * 19;
        p.dot(color, t.x + Math.round(Math.cos(a) * rr), t.cy + Math.round(Math.sin(a) * rr));
      }
  };
  leaf(C.crown, 40);
  for (const t of list) for (const [dx, dy, r] of clusters) p.disc(C.crownLight, t.x + dx - Math.round(r / 2), t.cy + dy - Math.round(r / 2), Math.max(1, Math.round(r / 4)));
  leaf(C.crownDark, 30);
}

type Flower = { x: number; y: number; color: string };

/** 花だんの花の場所（描くのは flowers でまとめて） */
function flowerBed(cx: number, cy: number, rand: () => number): Flower[] {
  const out: Flower[] = [];
  for (let i = 0; i < 9; i++)
    out.push({ x: dotOf(cx) + Math.floor(rand() * 14) - 7, y: dotOf(cy) + Math.floor(rand() * 8) - 4, color: FLOWERS[Math.floor(rand() * FLOWERS.length)] });
  return out;
}

function flowers(p: Painter, list: Flower[]) {
  for (const f of list) p.dot(C.grassDark, f.x, f.y + 1);
  for (const color of FLOWERS)
    for (const f of list) {
      if (f.color !== color) continue;
      p.dot(color, f.x - 1, f.y);
      p.dot(color, f.x + 1, f.y);
      p.dot(color, f.x, f.y - 1);
    }
  for (const f of list) p.dot("#ffcf3f", f.x, f.y);
}

function bush(p: Painter, c: Point) {
  const x = dotOf(c.x);
  const y = dotOf(c.y);
  p.disc(C.bushDark, x, y, 6);
  p.disc(C.bush, x, y - 1, 5);
  p.dot(C.bushLight, x - 3, y - 4, 3, 1);
}

function bench(p: Painter, c: Point) {
  const x = dotOf(c.x);
  const y = dotOf(c.y);
  p.dot(C.trunkDark, x - 9, y - 4, 18, 6);
  p.dot(C.woodLine, x - 8, y - 4, 16, 2);
  p.dot(C.wood, x - 8, y - 1, 16, 2);
  p.dot(C.trunkDark, x - 7, y + 2, 2, 2);
  p.dot(C.trunkDark, x + 5, y + 2, 2, 2);
}

function lamp(p: Painter, c: Point, lit: boolean) {
  const x = dotOf(c.x);
  const y = dotOf(c.y);
  p.dot(C.lampPost, x - 2, y - 1, 5, 2);
  p.dot(C.lampPost, x - 1, y - 13, 2, 13);
  p.dot(OUTLINE, x - 3, y - 18, 6, 6);
  p.dot(lit ? "#ffe9a8" : "#ece6f2", x - 2, y - 17, 4, 4);
  p.dot(OUTLINE, x - 2, y - 19, 4, 1);
}

/** 広場の地面のドット（世界の大きさが変わるまで同じ） */
function paint(w: World, lit: boolean): Layer[] {
  const rand = seeded(w.width * 7 + w.height);
  const p = new Painter();
  grass(p, w, rand);
  // 花だん（石だたみのまわり）と、ところどころの花
  const pl = w.plaza;
  const beds: Flower[] = [];
  for (const f of [
    { x: pl.x - 40, y: pl.y + 60 },
    { x: pl.x + pl.w + 40, y: pl.y + pl.h - 60 },
    { x: pl.x + pl.w / 2 - 140, y: pl.y + pl.h + 44 },
    { x: pl.x + pl.w / 2 - 40, y: pl.y - 44 },
    { x: w.deck.x + w.deck.w + 40, y: w.deck.y + 30 },
    { x: w.deck.x - 30, y: w.deck.y + w.deck.h + 20 },
  ])
    beds.push(...flowerBed(f.x, f.y, rand));
  for (let i = 0; i < 40; i++) {
    const c = { x: EDGE + rand() * (w.width - EDGE * 2), y: EDGE + rand() * (w.height - EDGE * 2) };
    if (w.slots.some((s) => Math.hypot(s.x - c.x, s.y - c.y) < 60)) continue;
    if (c.x > pl.x - 30 && c.x < pl.x + pl.w + 30 && c.y > pl.y - 30 && c.y < pl.y + pl.h + 30) continue;
    beds.push({ x: dotOf(c.x), y: dotOf(c.y), color: FLOWERS[i % FLOWERS.length] });
  }
  flowers(p, beds);
  stepping(p, [
    ...steppingPath({ x: w.deck.x + w.deck.w, y: w.deck.y + w.deck.h / 2 + 20 }, { x: pl.x, y: pl.y + 90 }),
    ...steppingPath({ x: pl.x + pl.w / 2, y: pl.y + pl.h }, { x: pl.x + pl.w / 2 - 20, y: w.height - EDGE }),
    ...steppingPath({ x: pl.x + pl.w, y: pl.y + pl.h / 2 }, { x: w.width - EDGE, y: pl.y + pl.h / 2 + 30 }),
    ...steppingPath({ x: pl.x + pl.w / 2 + 20, y: pl.y }, { x: pl.x + pl.w / 2 + 40, y: EDGE }),
  ]);
  stones(p, pl, rand);
  deck(p, w.deck);
  bush(p, { x: pl.x - 24, y: pl.y - 16 });
  bush(p, { x: pl.x + pl.w + 22, y: pl.y + pl.h + 16 });
  bush(p, { x: w.deck.x - 20, y: w.deck.y - 12 });
  for (const b of w.benches) bench(p, b);
  for (const l of w.lamps) lamp(p, l, lit);
  trees(p, w.trees, rand);
  border(p, w, rand);
  return p.done();
}

/**
 * 描いた地面を覚えておく（#111）。広場の世界は大きさと人数だけで決まる（makeWorld）ので、ホームのタブで広場に戻るたびに
 * 地面のドットを描き直さない
 */
const painted = new Map<string, Layer[]>();
function paintCached(w: World, lit: boolean): Layer[] {
  const key = `${w.width}x${w.height}:${w.slots.length}:${lit ? 1 : 0}`;
  let layers = painted.get(key);
  if (!layers) {
    layers = paint(w, lit);
    if (painted.size >= 4) painted.delete(painted.keys().next().value!);
    painted.set(key, layers);
  }
  return layers;
}

/** 広場の地面（人より下に描くもの） */
export const PlazaGround = memo(function PlazaGround({ world, tod }: { world: World; tod: TimeOfDay }) {
  const id = useSvgId("plaza");
  const lit = tod === "evening" || tod === "night";
  const layers = useMemo(() => paintCached(world, lit), [world, lit]);
  const tint = TINT[tod];
  const { width: W, height: H, fire } = world;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: W, height: H }}>
      <Svg width={W} height={H}>
        <Defs>
          <RadialGradient id={`${id}-glow`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#ffd27a" stopOpacity={tod === "night" ? 0.6 : 0.35} />
            <Stop offset="1" stopColor="#ffd27a" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        {layers.map((l, i) => (
          <Path key={i} d={l.d} fill={l.color} />
        ))}
        {tint ? <Rect x={0} y={0} width={W} height={H} fill={tint.color} opacity={tint.opacity} /> : null}
        {lit ? world.lamps.map((l, i) => <Circle key={i} cx={l.x} cy={l.y - 40} r={80} fill={`url(#${id}-glow)`} />) : null}
        {lit ? <Circle cx={fire.x} cy={fire.y - 10} r={170} fill={`url(#${id}-glow)`} /> : null}
      </Svg>
    </View>
  );
});

// 焚き火（ドット 12×12）：石の輪と薪、ゆらめく炎
const FIRE_BASE = [
  "............",
  "............",
  "............",
  "............",
  "............",
  "............",
  "............",
  "..gg....gg..",
  ".gwwlllllwwg",
  "gwlLlLLlLlwg",
  ".gglllllllg.",
  "..gggggggg..",
];
const FLAME = [
  ".....r......",
  "....rr..r...",
  "...rrr.rr...",
  "..rrorrrr...",
  "..rooorrr.r.",
  ".rroyyoorrr.",
  ".rooyyyoorr.",
  ".royyyyyor..",
  "..oyyyyyo...",
  "...oyyyo....",
  "............",
  "............",
];
const fireBase = gridToLayers(FIRE_BASE, { g: "#8f8fa0", w: "#6b4424", l: "#8a5a32", L: "#a86e3c" });
const fireFlame = gridToLayers(FLAME, { r: "#ff5a1f", o: "#ff9a3d", y: "#ffe066" });

/** 焚き火。big はまんなかの焚き火 */
export function Campfire({ p, big, paused }: { p: Point; big: boolean; paused: boolean }) {
  const dot = big ? 5 : 4;
  const size = 12 * dot;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: p.x - size / 2, top: p.y - size + dot * 2, width: size, height: size, zIndex: Math.round(p.y) }}>
      <Svg width={size} height={size} viewBox="0 0 12 12" style={{ position: "absolute" }}>
        {fireBase.map((l) => (
          <Path key={l.color} d={l.d} fill={l.color} />
        ))}
      </Svg>
      <Flicker paused={paused}>
        <Svg width={size} height={size} viewBox="0 0 12 12">
          {fireFlame.map((l) => (
            <Path key={l.color} d={l.d} fill={l.color} />
          ))}
        </Svg>
      </Flicker>
    </View>
  );
}
