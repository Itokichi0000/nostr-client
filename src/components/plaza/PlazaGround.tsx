// 広場の地面（ドット絵、1 枚の SVG）。芝生・縁の茂み・石だたみの広場・木の床・飛び石・大きな木・花・街灯・ベンチ。
// ドットは色ごとに 1 本の path にまとめる（ドット 1 つずつ部品にすると重い）。朝・昼・夕方・夜で色が変わり、夕方と夜は街灯と焚き火が灯る。
// 時刻の帯が変わるまで描き直さない
import { memo, useMemo } from "react";
import { Text, View } from "react-native";
import Svg, { Circle, Defs, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import { skyAt } from "@/lib/sky";
import { useSvgId } from "@/lib/svgId";
import { DotCanvas, paintJapan, sunflower, type ArtOpts, type Glow, type Label } from "./japanArt";
import { gridToLayers, OUTLINE, type Layer } from "./pixelArt";
import { EDGE, seeded, TILE, type Point, type Rect as Box, type World } from "./plazaModel";
import { SEASON_NAME, type Season } from "./plazaSeason";
import { Flicker } from "./PlazaMotion";
import { t } from "@/i18n";

export type TimeOfDay = "morning" | "day" | "evening" | "night";

export function timeOfDay(date: Date): TimeOfDay {
  const name = skyAt(date).name;
  return name === "朝" ? "morning" : name === "昼" ? "day" : name === "夕方" ? "evening" : "night";
}

/** 地面の色（昼の色。ほかの時刻は上に色を重ねる）。季節で草・木の色を替える（SEASON_COLORS） */
const BASE_COLORS = {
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
  /** 冬：木の葉と茂みに雪 */
  snow: "",
};
type Colors = typeof BASE_COLORS;

/** 季節ごとの地面・木の色（春は桜、秋は紅葉、冬は雪） */
const SEASON_COLORS: Record<Season, Partial<Colors>> = {
  spring: { grass: "#88d25c", grassDark: "#70bc46", grassLight: "#a8e47a", crown: "#f4a9c6", crownDark: "#d982a6", crownMid: "#f9c3d8", crownLight: "#ffe3ee", trunk: "#7a4a2a" },
  summer: { grass: "#6fc246", grassDark: "#58a935", grassLight: "#8ad65e" },
  autumn: { grass: "#a9bd58", grassDark: "#93a645", grassLight: "#c2d07a" },
  winter: {
    grass: "#eef3f8",
    grassDark: "#d5deea",
    grassLight: "#ffffff",
    bush: "#e9f0f7",
    bushDark: "#2e6a43",
    bushLight: "#ffffff",
    crown: "#3f7f55",
    crownDark: "#2e6a43",
    crownMid: "#4f8f65",
    crownLight: "#ffffff",
    snow: "#ffffff",
  },
};

/** 秋の木は、もみじ（赤・だいだい）といちょう（黄色）を混ぜる */
const AUTUMN_TREES: Partial<Colors>[] = [
  { crownDark: "#a8321e", crown: "#d9482c", crownMid: "#ef6a3c", crownLight: "#ffa06a" },
  { crownDark: "#b8541e", crown: "#e07a2a", crownMid: "#f39a3c", crownLight: "#ffc06a" },
  { crownDark: "#c09a1e", crown: "#e6c02a", crownMid: "#f3d44c", crownLight: "#fff08a" },
];

const FLOWERS_BY_SEASON: Record<Season, string[]> = {
  spring: ["#ff8fab", "#ffffff", "#ffe14a", "#ffb3c8", "#b388ff"],
  summer: ["#ff8fab", "#ffd166", "#ffffff", "#b388ff", "#ff9f68"],
  // コスモス
  autumn: ["#ff8fab", "#ffffff", "#e0559a", "#ffb3c8", "#ff9f68"],
  // 雪の中の南天の実
  winter: ["#e0482c"],
};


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
  /** 地面・木の色（季節で替える） */
  c: Colors = BASE_COLORS;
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
  /** 方眼（DotCanvas）にまとめた絵を、いまの描く順のところに足す */
  add(list: Layer[]) {
    this.flush("");
    this.layers.push(...list);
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
  p.rect(p.c.grass, 0, 0, w.width, w.height);
  // 草のすじ（濃い）と、明るいドット
  const cols = dotOf(w.width);
  const rows = dotOf(w.height);
  for (let i = 0; i < (cols * rows) / 30; i++) p.dot(p.c.grassDark, Math.floor(rand() * cols), Math.floor(rand() * rows), 1, 2);
  for (let i = 0; i < (cols * rows) / 60; i++) p.dot(p.c.grassLight, Math.floor(rand() * cols), Math.floor(rand() * rows));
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
  ring(p.c.bushDark, 0);
  const bumps: Point[] = [];
  for (let x = 0; x < cols; x += 7) bumps.push({ x, y: e - 1 }, { x, y: rows - e });
  for (let y = 0; y < rows; y += 7) bumps.push({ x: e - 1, y }, { x: cols - e, y });
  for (const b of bumps) p.disc(p.c.bushDark, b.x, b.y, 4 + Math.floor(rand() * 3));
  ring(p.c.bush, 3);
  for (const b of bumps) p.disc(p.c.bush, b.x + (b.x < e ? -1 : b.x > cols - e ? 1 : 0), b.y + (b.y < e ? -1 : b.y > rows - e ? 1 : 0), 3 + Math.floor(rand() * 2));
  for (const b of bumps) if (rand() < 0.6) p.dot(p.c.bushLight, b.x - 1, b.y - 2, 2, 1);
}

/** 石だたみ（れんがのようにずらした石） */
function stones(p: Painter, r: Box, rand: () => number) {
  const x0 = dotOf(r.x);
  const y0 = dotOf(r.y);
  const w = dotOf(r.w);
  const h = dotOf(r.h);
  p.dot(p.c.stoneEdge, x0 - 1, y0 - 1, w + 2, h + 3);
  p.dot(p.c.stone, x0, y0, w, h);
  const tw = 8;
  const th = 6;
  const tiles: { sx: number; ex: number; ty: number }[] = [];
  for (let ty = 0; ty < h; ty += th) {
    const off = (ty / th) % 2 ? tw / 2 : 0;
    for (let tx = -off; tx < w; tx += tw) tiles.push({ sx: Math.max(0, tx), ex: Math.min(w, tx + tw), ty });
  }
  // 少し色の違う石 → 目地（下と右）の順に、色ごとにまとめて
  for (const t of tiles) if (rand() < 0.25) p.dot(p.c.stoneAlt, x0 + t.sx, y0 + t.ty, t.ex - t.sx - 1, Math.min(th, h - t.ty) - 1);
  for (const t of tiles) {
    p.dot(p.c.grout, x0 + t.sx, y0 + Math.min(h, t.ty + th) - 1, t.ex - t.sx, 1);
    if (t.ex < w) p.dot(p.c.grout, x0 + t.ex - 1, y0 + t.ty, 1, Math.min(th, h - t.ty));
  }
}

/** 木の床（敷物）：板と、ひし形の模様 */
function deck(p: Painter, r: Box) {
  const x0 = dotOf(r.x);
  const y0 = dotOf(r.y);
  const w = dotOf(r.w);
  const h = dotOf(r.h);
  p.dot(p.c.woodEdge, x0 - 1, y0 - 1, w + 2, h + 3);
  p.dot(p.c.wood, x0, y0, w, h);
  for (let y = 4; y < h; y += 5) p.dot(p.c.woodLine, x0, y0 + y, w, 1);
  for (let y = 0; y < h; y += 5) {
    for (let x = ((y / 5) % 2) * 6; x < w; x += 12) {
      p.dot(p.c.woodLight, x0 + x + 2, y0 + y + 1, 2, 1);
      p.dot(p.c.woodLight, x0 + x + 1, y0 + y + 2, 4, 1);
      p.dot(p.c.woodLight, x0 + x + 2, y0 + y + 3, 2, 1);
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
  for (const s of list) p.dot(p.c.stoneEdge, s.x - 4, s.y - 2, 8, 6);
  for (const s of list) p.dot(p.c.stone, s.x - 3, s.y - 2, 6, 4);
  for (const s of list) p.dot("#ffffff", s.x - 2, s.y - 2, 2, 1);
}

/** 大きな木（全部の木をまとめて、影 → 幹 → 葉の順に重ねる。色ごとの path の数を増やさないため） */
function trees(p: Painter, bases: Point[], rand: () => number) {
  const list = [...bases].sort((a, b) => a.y - b.y).map((b) => ({ x: dotOf(b.x), y: dotOf(b.y), cy: dotOf(b.y) - 30 }));
  const blobs = [[-12, 4, 11], [12, 5, 11], [-6, -10, 12], [8, -12, 11], [0, 8, 12]];
  for (const t of list)
    for (let dy = -3; dy <= 3; dy++) {
      const half = Math.floor(22 * Math.sqrt(1 - (dy * dy) / 12));
      p.dot(p.c.shadow, t.x - half + 4, t.y + dy, half * 2, 1);
    }
  for (const t of list) p.dot(p.c.trunkDark, t.x - 3, t.y - 14, 7, 15);
  for (const t of list) p.dot(p.c.trunk, t.x - 3, t.y - 14, 4, 15);
  for (const t of list) {
    p.disc(p.c.crownDark, t.x, t.cy + 1, 21);
    for (const [dx, dy, r] of blobs) p.disc(p.c.crownDark, t.x + dx, t.cy + dy, r + 1);
  }
  for (const t of list) {
    p.disc(p.c.crown, t.x, t.cy, 19);
    for (const [dx, dy, r] of blobs) p.disc(p.c.crown, t.x + dx, t.cy + dy - 1, r);
  }
  // 葉のかたまりごとに、左上を明るく（見本の木のように、もこもこに見せる）
  const clusters = [[0, -2, 16], ...blobs];
  for (const t of list) for (const [dx, dy, r] of clusters) p.disc(p.c.crownMid, t.x + dx - 2, t.cy + dy - 3, Math.max(3, r - 5));
  const leaf = (color: string, n: number) => {
    for (const t of list)
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const rr = rand() * 19;
        p.dot(color, t.x + Math.round(Math.cos(a) * rr), t.cy + Math.round(Math.sin(a) * rr));
      }
  };
  leaf(p.c.crown, 40);
  for (const t of list) for (const [dx, dy, r] of clusters) p.disc(p.c.crownLight, t.x + dx - Math.round(r / 2), t.cy + dy - Math.round(r / 2), Math.max(1, Math.round(r / 4)));
  leaf(p.c.crownDark, 30);
  // 冬：葉のかたまりの上に積もった雪
  if (p.c.snow)
    for (const t of list)
      for (const [dx, dy, r] of clusters) {
        p.dot(p.c.snow, t.x + dx - Math.round(r * 0.7), t.cy + dy - r, Math.round(r * 1.4), 2);
        p.dot(p.c.snow, t.x + dx - Math.round(r * 0.4), t.cy + dy - r - 1, Math.round(r * 0.8), 1);
      }
}

type Flower = { x: number; y: number; color: string };

/** 花だんの花の場所（描くのは flowers でまとめて） */
function flowerBed(cx: number, cy: number, rand: () => number, colors: string[]): Flower[] {
  const out: Flower[] = [];
  for (let i = 0; i < 9; i++)
    out.push({ x: dotOf(cx) + Math.floor(rand() * 14) - 7, y: dotOf(cy) + Math.floor(rand() * 8) - 4, color: colors[Math.floor(rand() * colors.length)] });
  return out;
}

function flowers(p: Painter, list: Flower[], colors: string[]) {
  for (const f of list) p.dot(p.c.grassDark, f.x, f.y + 1);
  for (const color of colors)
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
  p.disc(p.c.bushDark, x, y, 6);
  p.disc(p.c.bush, x, y - 1, 5);
  p.dot(p.c.bushLight, x - 3, y - 4, 3, 1);
}

function bench(p: Painter, c: Point) {
  const x = dotOf(c.x);
  const y = dotOf(c.y);
  p.dot(p.c.trunkDark, x - 9, y - 4, 18, 6);
  p.dot(p.c.woodLine, x - 8, y - 4, 16, 2);
  p.dot(p.c.wood, x - 8, y - 1, 16, 2);
  p.dot(p.c.trunkDark, x - 7, y + 2, 2, 2);
  p.dot(p.c.trunkDark, x + 5, y + 2, 2, 2);
}

function lamp(p: Painter, c: Point, lit: boolean) {
  const x = dotOf(c.x);
  const y = dotOf(c.y);
  p.dot(p.c.lampPost, x - 2, y - 1, 5, 2);
  p.dot(p.c.lampPost, x - 1, y - 13, 2, 13);
  p.dot(OUTLINE, x - 3, y - 18, 6, 6);
  p.dot(lit ? "#ffe9a8" : "#ece6f2", x - 2, y - 17, 4, 4);
  p.dot(OUTLINE, x - 2, y - 19, 4, 1);
}

/** 春の花びら・秋の落ち葉（地面にちらす） */
const SCATTER: Partial<Record<Season, string[]>> = {
  spring: ["#ffc3d6", "#ffe3ee"],
  autumn: ["#d9482c", "#e07a2a", "#e6c02a"],
};

type Painted = { layers: Layer[]; labels: Label[]; glows: Glow[] };

/** 広場の地面のドット（世界の大きさ・季節・時刻の帯・縁日が変わるまで同じ） */
function paint(w: World, o: ArtOpts): Painted {
  const rand = seeded(w.width * 7 + w.height);
  const p = new Painter();
  p.c = { ...BASE_COLORS, ...SEASON_COLORS[o.season] };
  const colors = FLOWERS_BY_SEASON[o.season];
  grass(p, w, rand);
  // 花だん（石だたみのまわり）と、ところどころの花
  const pl = w.plaza;
  const beds: Flower[] = [];
  const bedSpots = [
    { x: pl.x - 40, y: pl.y + 60 },
    { x: pl.x + pl.w + 40, y: pl.y + pl.h - 60 },
    { x: pl.x + pl.w / 2 - 140, y: pl.y + pl.h + 44 },
    { x: pl.x + pl.w / 2 - 40, y: pl.y - 44 },
    { x: w.deck.x + w.deck.w + 40, y: w.deck.y + 30 },
    { x: w.deck.x - 30, y: w.deck.y + w.deck.h + 20 },
  ];
  for (const f of bedSpots) beds.push(...flowerBed(f.x, f.y, rand, colors));
  const onLandmark = (c: Point) => w.landmarks.some((l) => c.x > l.x - 20 && c.x < l.x + l.w + 20 && c.y > l.y - 20 && c.y < l.y + l.h + 20);
  for (let i = 0; i < 40; i++) {
    const c = { x: EDGE + rand() * (w.width - EDGE * 2), y: EDGE + rand() * (w.height - EDGE * 2) };
    if (w.slots.some((s) => Math.hypot(s.x - c.x, s.y - c.y) < 60)) continue;
    if (c.x > pl.x - 30 && c.x < pl.x + pl.w + 30 && c.y > pl.y - 30 && c.y < pl.y + pl.h + 30) continue;
    if (onLandmark(c)) continue;
    beds.push({ x: dotOf(c.x), y: dotOf(c.y), color: colors[i % colors.length] });
  }
  // 夏の花だんは、ひまわり（方眼に描く）
  if (o.season !== "summer") flowers(p, beds, colors);
  // 石だたみの上の飛び石は、銭湯の入口へ
  const sento = w.landmarks.find((l) => l.kind === "sento");
  stepping(p, [
    ...steppingPath({ x: w.deck.x + w.deck.w, y: w.deck.y + w.deck.h / 2 + 20 }, { x: pl.x, y: pl.y + 90 }),
    ...steppingPath({ x: pl.x + pl.w / 2, y: pl.y + pl.h }, { x: pl.x + pl.w / 2 - 20, y: w.height - EDGE }),
    ...steppingPath({ x: pl.x + pl.w, y: pl.y + pl.h / 2 }, { x: w.width - EDGE, y: pl.y + pl.h / 2 + 30 }),
    ...steppingPath({ x: pl.x + pl.w / 2 + 20, y: pl.y }, sento ? { x: sento.x + sento.w / 2, y: sento.y + sento.h + 8 } : { x: pl.x + pl.w / 2 + 40, y: EDGE }),
  ]);
  stones(p, pl, rand);
  deck(p, w.deck);
  bush(p, { x: pl.x - 24, y: pl.y - 16 });
  bush(p, { x: pl.x + pl.w + 22, y: pl.y + pl.h + 16 });
  bush(p, { x: w.deck.x - 20, y: w.deck.y - 12 });
  for (const b of w.benches) bench(p, b);
  for (const l of w.lamps) lamp(p, l, o.lit);
  // 春の花びら・秋の落ち葉（色ごとにまとめて）
  const scatter = SCATTER[o.season];
  if (scatter) {
    const cols = dotOf(w.width);
    const rows = dotOf(w.height);
    const pts = Array.from({ length: Math.round((cols * rows) / 700) }, () => ({ x: Math.floor(rand() * cols), y: Math.floor(rand() * rows) }));
    scatter.forEach((color, k) => pts.forEach((pt, i) => i % scatter.length === k && p.dot(color, pt.x, pt.y, 1 + (i % 2), 1)));
  }
  // 日本の建物・季節の飾り（方眼にまとめて描いて、色ごとに 1 本ずつ）
  const cv = new DotCanvas(dotOf(w.width), dotOf(w.height));
  if (o.season === "summer") for (const f of beds) if (rand() < 0.45) sunflower(cv, f.x, f.y);
  const art = paintJapan(cv, w.landmarks, o, rand);
  p.add(cv.layers());
  // 秋の木は、もみじといちょうを混ぜる（3 つに分けて、色ごとにまとめて描く）
  if (o.season === "autumn") {
    const base = p.c;
    AUTUMN_TREES.forEach((pal, k) => {
      p.c = { ...base, ...pal };
      trees(
        p,
        w.trees.filter((_, i) => i % AUTUMN_TREES.length === k),
        rand,
      );
    });
    p.c = base;
  } else trees(p, w.trees, rand);
  border(p, w, rand);
  return { layers: p.done(), labels: art.labels, glows: art.glows };
}

/** 広場の地面（人より下に描くもの）。季節（日本時間）で木・草・飾りが替わり、縁日のあいだは屋台が並ぶ */
export const PlazaGround = memo(function PlazaGround({
  world,
  tod,
  season,
  festival,
  newYear,
}: {
  world: World;
  tod: TimeOfDay;
  season: Season;
  festival: boolean;
  newYear: boolean;
}) {
  const id = useSvgId("plaza");
  const lit = tod === "evening" || tod === "night";
  const { layers, labels, glows } = useMemo(() => paint(world, { season, lit, festival, newYear }), [world, season, lit, festival, newYear]);
  const tint = TINT[tod];
  const { width: W, height: H, fire } = world;
  return (
    <View
      pointerEvents="none"
      testID={`plaza-ground-${season}${festival ? "-festival" : ""}${newYear ? "-newyear" : ""}`}
      accessibilityLabel={t("広場の季節：{season}", { season: t(SEASON_NAME[season]) }) + (festival ? t("（夏祭り）") : "")}
      style={{ position: "absolute", left: 0, top: 0, width: W, height: H }}
    >
      <Svg width={W} height={H}>
        <Defs>
          <RadialGradient id={`${id}-glow`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#ffd27a" stopOpacity={tod === "night" ? 0.6 : 0.35} />
            <Stop offset="1" stopColor="#ffd27a" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id={`${id}-warm`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#ff9a4a" stopOpacity={tod === "night" ? 0.55 : 0.35} />
            <Stop offset="1" stopColor="#ff9a4a" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        {layers.map((l, i) => (
          <Path key={i} d={l.d} fill={l.color} />
        ))}
        {tint ? <Rect x={0} y={0} width={W} height={H} fill={tint.color} opacity={tint.opacity} /> : null}
        {lit ? world.lamps.map((l, i) => <Circle key={i} cx={l.x} cy={l.y - 40} r={80} fill={`url(#${id}-glow)`} />) : null}
        {lit ? <Circle cx={fire.x} cy={fire.y - 10} r={170} fill={`url(#${id}-glow)`} /> : null}
        {glows.map((g, i) => (
          <Circle key={`g${i}`} cx={g.x} cy={g.y} r={g.r} fill={`url(#${id}-${g.warm ? "warm" : "glow"})`} />
        ))}
      </Svg>
      {/* 看板の字（「ゆ」・だがし・屋台の名前） */}
      {labels.map((l, i) => (
        <Text
          key={`t${i}`}
          allowFontScaling={false}
          style={{ position: "absolute", left: l.x - 50, top: l.y - l.size * 0.66, width: 100, textAlign: "center", fontSize: l.size, lineHeight: l.size * 1.3, fontWeight: "900", color: l.color }}
        >
          {l.text}
        </Text>
      ))}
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
