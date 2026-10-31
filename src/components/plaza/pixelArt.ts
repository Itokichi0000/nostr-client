// 広場のドット絵。人（16×20 ドット）は、体の型に髪型を重ねて作り、色は公開鍵から決める（同じ人はいつも同じ見た目）。
// 描くときは色ごとに 1 本の SVG の path にまとめる（ドット 1 つずつ部品にすると重い）
import { personColor } from "@/theme/postLook";
import type { PlazaOutfit } from "./plazaSeason";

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

export type Look = {
  hair: string;
  hairColor: string;
  skin: string;
  shirt: string;
  pants: string;
  capColor: string;
  /** 服（ふだん・法被・浴衣・甚平・ねこ・たぬき）。plazaSeason.ts */
  outfit: PlazaOutfit;
  /** 法被・浴衣・甚平・着ぐるみの地の色と、帯・柄の色 */
  robe: string;
  trim: string;
};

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

// 服の色（公開鍵から選ぶ）。[地, 帯・柄]
const ROBES: Record<PlazaOutfit, [string, string][]> = {
  normal: [["#ffffff", "#ffffff"]],
  happi: [["#2f4a8a", "#f6c343"], ["#d9412b", "#2b2433"], ["#2f7f5a", "#f6c343"]],
  yukata: [["#2c3e7a", "#ff8fab"], ["#f7a8c4", "#d9412b"], ["#e8e4ee", "#4a6fa5"], ["#7a4fb0", "#ffd166"], ["#3f8f8a", "#ffe9a8"]],
  jinbei: [["#7fb8e6", "#2f5f8a"], ["#8fd18f", "#2f7f34"], ["#c9b28a", "#6b4424"], ["#4a5a8a", "#cdd6ff"]],
  neko: [["#f2a65a", "#fff4e6"], ["#b8b8c4", "#f4f4f8"], ["#fff4e6", "#ffffff"], ["#3d3550", "#e8e4ee"]],
  tanuki: [["#9a6b43", "#f1dcc0"]],
};

/** 公開鍵から決まる見た目（ふだんの服はその人の色＝投稿の枠と同じ色）。outfit は服（自分は設定、ほかの人は plazaSeason の outfitOf） */
export function lookOf(pubkey: string, outfit: PlazaOutfit = "normal"): Look {
  const [robe, trim] = pick(ROBES[outfit], pubkey, 52);
  const hair = pick(HAIR_STYLES, pubkey, 16);
  return {
    // はちまきは帽子の上に巻かない
    hair: outfit === "happi" && hair === "cap" ? "short" : hair,
    hairColor: pick(HAIR_COLORS, pubkey, 22),
    skin: pick(SKIN_COLORS, pubkey, 28),
    shirt: personColor(pubkey),
    pants: pick(PANTS_COLORS, pubkey, 34),
    capColor: pick(["#ff7a2f", "#4cc9f0", "#6fcf97", "#ff5268"], pubkey, 40),
    outfit,
    robe,
    trim,
  };
}

// 服の体の部分（13〜17 段目を置きかえる）。c 地・C 地の影・w 襟・y 帯・d 柄・B おなか・k 手・s 肌
const CLOTHES: Partial<Record<PlazaOutfit, string[]>> = {
  // 法被：前の襟を白く、帯をしめる
  happi: ["...ocwwccccwwco.", "..okcwcccccwcCko", "..okcwcccccwcCko", "..oscwyyyyywcCso", "...ocwcccccwCCo."],
  // 浴衣：前で合わせた襟・柄・帯
  yukata: ["...occwsswccCco.", "..okccwwcdccdCko", "..okcdcwcccccCko", "..osyyyyyyyyyyso", "...ocdccccdcCCo."],
  // 甚平：格子の線と、ひも
  jinbei: ["...occwsswccCco.", "..okccCwcccCcCko", "..okcwwCcccCcCko", "..osccCccccCcCso", "...occCccccCCCo."],
  // 着ぐるみ：おなかだけ色を変える（手も着ぐるみの色）
  neko: ["...occcccccccco.", "..okccBBBBBccCko", "..okcBBBBBBBcCko", "..okcBBBBBBBcCko", "...occccccccCCo."],
  tanuki: ["...occcccccccco.", "..okccBBBBBccCko", "..okcBBBBBBBcCko", "..okcBBBBBBBcCko", "...occccccccCCo."],
};

// 着ぐるみのフード（髪の代わり。x 地・X 地の影・p 耳の中）。顔は体のまま見せる
const HOOD: Record<"neko" | "tanuki", string[]> = {
  neko: [
    "................",
    "...oo......oo...",
    "..oxxo....oxxo..",
    "..oxpxooooxpxXo.",
    "..oxxxxxxxxxxXo.",
    "..oxxxxxxxxxxXo.",
    "..oxxxxxxxxxxXo.",
    "..oxx......xxXo.",
    "..ox.........Xo.",
    "..ox.........Xo.",
    "..ox...nn....Xo.",
    "...ox.......Xo..",
  ],
  tanuki: [
    "................",
    "................",
    "...ooo....ooo...",
    "..oXpXooooXpXo..",
    "..oxxxxxxxxxxXo.",
    "..oxxxxxxxxxxXo.",
    "..oxxxxxxxxxxXo.",
    "..oxx......xxXo.",
    "..ox.........Xo.",
    "..ox.........Xo.",
    "..ox...nn....Xo.",
    "...ox.......Xo..",
  ],
};

const overlay = (rows: string[][], over: string[], from = 0) =>
  over.forEach((r, i) => {
    for (let x = 0; x < r.length; x++) if (r[x] !== ".") rows[from + i][x] = r[x];
  });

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
  const o = look.outfit;
  const suit = o === "neko" || o === "tanuki";
  if (suit) overlay(rows, HOOD[o]);
  else overlay(rows, HAIR[look.hair] ?? HAIR.short);
  const clothes = CLOTHES[o];
  if (clothes) overlay(rows, clothes, 13);
  if (o === "happi") {
    // はちまき（白い布と、横の結び目）
    for (let x = 3; x <= 13; x++) if (rows[5][x] !== ".") rows[5][x] = "W";
    rows[6][14] = "W";
    rows[7][15] = "W";
  }
  if (o === "tanuki") {
    // 目のまわりの、たぬきの模様
    for (let y = 8; y <= 10; y++) for (const x of [4, 5, 6, 9, 10, 11]) if (rows[y][x] === "s" || rows[y][x] === "b") rows[y][x] = "m";
  }
  const cloth = o === "normal" ? look.shirt : look.robe;
  return gridToLayers(
    rows.map((r) => r.join("")),
    {
      o: OUTLINE,
      s: look.skin,
      k: suit ? look.robe : look.skin,
      S: shade(look.skin, 0.86),
      e: OUTLINE,
      b: "#ff8fab",
      c: cloth,
      C: shade(cloth, 0.78),
      w: "#ffffff",
      W: "#ffffff",
      y: look.trim,
      d: look.trim,
      B: look.trim,
      h: look.hairColor,
      H: shade(look.hairColor, 0.72),
      L: shade(look.hairColor, 1.4),
      x: suit ? look.robe : look.capColor,
      X: suit ? shade(look.robe, 0.78) : shade(look.capColor, 0.78),
      p: "#ff8fab",
      n: o === "tanuki" ? "#3a2a1a" : "#ff8fab",
      m: "#7a5636",
    },
  );
}

/** 足（1 本、3×3 ドット）：上 2 段がズボン、下 1 段が靴（浴衣・甚平は下駄、着ぐるみは足まで着ぐるみ） */
export function footLayers(look: Look): Layer[] {
  const geta = "#b07a45";
  switch (look.outfit) {
    case "yukata":
      return gridToLayers(["ppp", "ppp", "zzz"], { p: look.robe, z: geta });
    case "jinbei":
      return gridToLayers(["ppp", "sss", "zzz"], { p: look.robe, s: look.skin, z: geta });
    case "neko":
    case "tanuki":
      return gridToLayers(["ppp", "ppp", "zzz"], { p: look.robe, z: shade(look.robe, 0.7) });
    default:
      return gridToLayers(["ppp", "ppp", "zzz"], { p: look.pants, z: OUTLINE });
  }
}

export { OUTLINE, shade };
