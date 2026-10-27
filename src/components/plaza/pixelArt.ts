// 広場のドット絵。人（16×20 ドット）は、体の型に髪型を重ねて作り、色は公開鍵から決める（同じ人はいつも同じ見た目）。
// 描くときは色ごとに 1 本の SVG の path にまとめる（ドット 1 つずつ部品にすると重い）
import { personColor } from "@/theme/postLook";

/** 人の絵の大きさ（ドット） */
export const SPRITE_W = 16;
export const SPRITE_H = 20;

// o 線・s 肌・S 肌の影・e 目・b 頬・c 服・C 服の影・w 襟・k 手（肌）
const BODY = [
  "................",
  "................",
  "................",
  "................",
  "................",
  "....oooooooo....",
  "...osssssssso...",
  "..ossssssssssSo.",
  "..oseesssseesSo.",
  "..oseesssseesSo.",
  "..obssssssssbSo.",
  "...osssssssssSo.",
  "....ooossssooo..",
  "...ocwwccccwwco.",
  "..okcccccccccCko",
  "..okcccccccccCko",
  "..oscccccccccCso",
  "...occccccccCCo.",
  "....oooooooooo..",
  "................",
];

// 髪型（h 髪・H 髪の影・L 髪のつや。'.' は体のまま。cap は c が帽子の色）
const HAIR: Record<string, string[]> = {
  short: [
    "................",
    "................",
    "....oooooooo....",
    "...ohLLhhhhhho..",
    "..ohLhhhhhhhhHo.",
    "..ohhhhhhhhhhHo.",
    "..ohhhhhhhhhhHo.",
    "..ohhh......hHo.",
  ],
  long: [
    "................",
    "................",
    "....oooooooo....",
    "...ohLLhhhhhho..",
    "..ohLhhhhhhhhHo.",
    "..ohhhhhhhhhhHo.",
    "..ohhhhhhhhhhHo.",
    "..ohh.......hHo.",
    "..ohh.......hHo.",
    "..ohh.......hHo.",
    "..ohh.......hHo.",
    "..ohH.......HHo.",
    "..ooo........oo.",
  ],
  spiky: [
    "................",
    "...o..o..o..o...",
    "..ohoohoohoohoo.",
    "..ohLhhhhhhhhHo.",
    "..ohLhhhhhhhhHo.",
    "..ohhhhhhhhhhHo.",
    "..ohhhhhhhhhhHo.",
    "..oh.h......hHo.",
  ],
  bun: [
    "......oooo......",
    ".....ohLhHo.....",
    "....oooooooo....",
    "...ohLLhhhhhho..",
    "..ohLhhhhhhhhHo.",
    "..ohhhhhhhhhhHo.",
    "..ohhhhhhhhhhHo.",
    "..ohhhh....hhHo.",
  ],
  cap: [
    "................",
    "................",
    "....oooooooo....",
    "...oxxxwxxxxxoo.",
    "..oxxxwxxxxxxXo.",
    "..oxxxxxxxxxXXo.",
    ".ooooooooooooooo",
    "..ohh.......hHo.",
  ],
};
const HAIR_STYLES = Object.keys(HAIR);

const OUTLINE = "#2b2433";
const HAIR_COLORS = ["#5a3a22", "#2b2433", "#f6c343", "#a0522d", "#e8e4ee", "#d9541a", "#3a2a1a", "#8e6bd8", "#4a6fa5"];
const SKIN_COLORS = ["#f7d6b5", "#f2c9a0", "#e8b48c", "#c68a5e", "#a86b45", "#8d5b3c"];
const PANTS_COLORS = ["#3d3550", "#4a5a8a", "#5a4632", "#2f4f4f"];

export type Look = { hair: string; hairColor: string; skin: string; shirt: string; pants: string; capColor: string };

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  const r = ch((n >> 16) & 255);
  const g = ch((n >> 8) & 255);
  const b = ch(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

const pick = <T,>(list: T[], pubkey: string, from: number) => {
  const n = parseInt(pubkey.slice(from, from + 6), 16);
  return list[(Number.isFinite(n) ? n : 0) % list.length];
};

/** 公開鍵から決まる見た目（服はその人の色＝投稿の枠と同じ色） */
export function lookOf(pubkey: string): Look {
  return {
    hair: pick(HAIR_STYLES, pubkey, 16),
    hairColor: pick(HAIR_COLORS, pubkey, 22),
    skin: pick(SKIN_COLORS, pubkey, 28),
    shirt: personColor(pubkey),
    pants: pick(PANTS_COLORS, pubkey, 34),
    capColor: pick(["#ff7a2f", "#4cc9f0", "#6fcf97", "#ff5268"], pubkey, 40),
  };
}

/** ドットを色ごとにまとめた path（横に続くドットは 1 つの長方形にする） */
export type Layer = { color: string; d: string };

export function gridToLayers(rows: string[], palette: Record<string, string>, scale = 1): Layer[] {
  const parts = new Map<string, string[]>();
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      const color = palette[ch];
      if (!color) {
        x++;
        continue;
      }
      let w = 1;
      while (x + w < row.length && row[x + w] === ch) w++;
      const list = parts.get(color) ?? [];
      list.push(`M${x * scale} ${y * scale}h${w * scale}v${scale}h${-w * scale}z`);
      parts.set(color, list);
      x += w;
    }
  });
  return [...parts.entries()].map(([color, d]) => ({ color, d: d.join("") }));
}

/** 人の絵（頭と体）。足は別に描いて、歩くときに動かす */
export function spriteLayers(look: Look): Layer[] {
  const rows = BODY.map((r) => r.split(""));
  (HAIR[look.hair] ?? HAIR.short).forEach((r, y) => {
    for (let x = 0; x < r.length; x++) if (r[x] !== ".") rows[y][x] = r[x];
  });
  return gridToLayers(
    rows.map((r) => r.join("")),
    {
      o: OUTLINE,
      s: look.skin,
      k: look.skin,
      S: shade(look.skin, 0.86),
      e: OUTLINE,
      b: "#ff8fab",
      c: look.shirt,
      C: shade(look.shirt, 0.78),
      w: "#ffffff",
      h: look.hairColor,
      H: shade(look.hairColor, 0.72),
      L: shade(look.hairColor, 1.4),
      x: look.capColor,
      X: shade(look.capColor, 0.78),
    },
  );
}

/** 足（1 本、3×3 ドット）：上 2 段がズボン、下 1 段が靴 */
export function footLayers(look: Look): Layer[] {
  return gridToLayers(["ppp", "ppp", "zzz"], { p: look.pants, z: OUTLINE });
}

export { OUTLINE, shade };
