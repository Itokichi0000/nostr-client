// 広場の日本の建物と、季節の飾り（ドット絵）。銭湯・駄菓子屋とガチャガチャ・こたつとみかん・鳥居とお社・自販機・提灯の並び、
// 夏祭りの屋台（たこ焼き・かき氷・金魚すくい・射的）、季節の飾り（菜の花・ひまわり・すすき・お月見だんご・雪だるま・門松）。
// 描くのは DotCanvas（ドットの方眼。あとから描いた色で上書きする）に。最後に色ごとに 1 本の path にまとめるので、
// 建物を 1 つずつ描いても path の数は増えない（色が交互に出ても、まとめてから出す）
import type { Layer } from "./pixelArt";
import type { Season } from "./plazaSeason";
import { TILE, type Landmark } from "./plazaModel";

/** ドットの方眼。あとから描いた色で上書きする（建物の部品は重ねて描く） */
export class DotCanvas {
  private cells: Uint16Array;
  private colors: string[] = [""];
  private index = new Map<string, number>();
  constructor(
    readonly cols: number,
    readonly rows: number,
  ) {
    this.cells = new Uint16Array(cols * rows);
  }
  private id(color: string): number {
    let i = this.index.get(color);
    if (i === undefined) {
      i = this.colors.length;
      this.colors.push(color);
      this.index.set(color, i);
    }
    return i;
  }
  rect(color: string, x: number, y: number, w = 1, h = 1) {
    const c = this.id(color);
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.cols, Math.round(x + w));
    const y1 = Math.min(this.rows, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) this.cells.fill(c, yy * this.cols + x0, yy * this.cols + Math.max(x0, x1));
  }
  disc(color: string, cx: number, cy: number, r: number) {
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.floor(Math.sqrt(r * r - dy * dy));
      this.rect(color, cx - half, cy + dy, half * 2 + 1, 1);
    }
  }
  /** 上が狭く下が広い台形（屋根）。cx は真ん中、top・bottom は幅 */
  trap(color: string, cx: number, y: number, top: number, bottom: number, h: number) {
    for (let i = 0; i < h; i++) {
      const w = Math.round(top + ((bottom - top) * i) / Math.max(1, h - 1));
      this.rect(color, cx - w / 2, y + i, w, 1);
    }
  }
  /** 横に続くドットを 1 つの長方形にして、色ごとに 1 本の path にする */
  layers(): Layer[] {
    const parts = new Map<number, string[]>();
    const { cols, rows, cells } = this;
    for (let y = 0; y < rows; y++) {
      let x = 0;
      const row = y * cols;
      while (x < cols) {
        const c = cells[row + x];
        if (!c) {
          x++;
          continue;
        }
        let w = 1;
        while (x + w < cols && cells[row + x + w] === c) w++;
        let list = parts.get(c);
        if (!list) parts.set(c, (list = []));
        list.push(`M${x * TILE} ${y * TILE}h${w * TILE}v${TILE}h${-w * TILE}z`);
        x += w;
      }
    }
    return [...parts.entries()].map(([c, d]) => ({ color: this.colors[c], d: d.join("") }));
  }
}

/** 看板の字（SVG の外に、ふつうの文字で重ねる。px） */
export type Label = { x: number; y: number; text: string; color: string; size: number; bg?: string };
/** 夕方・夜に灯るところ（px） */
export type Glow = { x: number; y: number; r: number; warm?: boolean };

export type ArtOpts = { season: Season; lit: boolean; festival: boolean; newYear: boolean };

type Ctx = { cv: DotCanvas; labels: Label[]; glows: Glow[]; o: ArtOpts };

const INK = "#2b2433";
const WHITE = "#ffffff";
const SNOW = "#f4f8fc";
const WOOD = "#8a5a32";
const WOOD_DARK = "#6b4424";
const WOOD_LIGHT = "#c8935a";
const SHU = "#e0482c";
const SHU_DARK = "#b8361f";
const LANTERN = "#e0482c";
const LANTERN_LIT = "#ff8a4a";
const LANTERN_CORE = "#ffe08a";
const CANDY = ["#ff5268", "#4cc9f0", "#6fcf97", "#ffd166", "#b388ff", "#ff9f68"];

/** 風鈴（夏）：ガラスの鈴と短冊 */
function furin(c: Ctx, x: number, y: number) {
  const { cv } = c;
  cv.rect(INK, x + 1, y, 1, 1);
  cv.rect("#9fd8f0", x, y + 1, 3, 2);
  cv.rect(WHITE, x, y + 1, 1, 1);
  cv.rect(SHU, x + 1, y + 3, 1, 3);
}

/** 屋根の雪（冬） */
function snowCap(c: Ctx, cx: number, y: number, w: number) {
  if (c.o.season !== "winter") return;
  c.cv.rect(SNOW, cx - w / 2, y, w, 1);
  c.cv.rect(SNOW, cx - w / 2 + 1, y - 1, w - 2, 1);
}

/** 銭湯：瓦の屋根・唐破風・煙突と湯気・「ゆ」ののれん（50×44 ドット） */
function sento(c: Ctx, x: number, y: number) {
  const { cv } = c;
  const cx = x + 25;
  // 煙突と湯気
  cv.rect("#a0563a", x + 41, y + 3, 4, 22);
  cv.rect(WHITE, x + 41, y + 8, 4, 1);
  cv.rect(WHITE, x + 41, y + 14, 4, 1);
  cv.rect(INK, x + 40, y + 1, 6, 2);
  for (const [dx, dy, r] of [
    [43, -2, 2],
    [46, -6, 2],
    [49, -9, 1],
  ])
    cv.disc("#e6e8ee", x + dx, y + dy, r);
  // 瓦の屋根（2 段ごとに明るい筋）
  cv.trap("#4b5874", cx, y + 14, 38, 52, 10);
  for (let i = 1; i < 10; i += 2) cv.trap("#6d7a98", cx, y + 14 + i, 38 + (14 * i) / 9, 38 + (14 * i) / 9, 1);
  cv.rect("#2f3850", x + 6, y + 13, 38, 1);
  cv.rect("#2f3850", x - 1, y + 23, 52, 1);
  // 唐破風（入口の上の、まるい屋根）と金の飾り
  cv.trap("#5a6888", cx, y + 16, 6, 22, 7);
  cv.rect("#e8e4ee", cx - 11, y + 23, 22, 1);
  cv.rect("#f6c343", cx - 1, y + 17, 2, 2);
  snowCap(c, cx, y + 13, 40);
  // 壁と柱
  cv.rect("#f6ecd6", x + 3, y + 24, 44, 18);
  cv.rect("#3a2a1a", x + 3, y + 24, 44, 1);
  for (const px of [3, 15, 34, 46]) cv.rect(WOOD_DARK, x + px, y + 24, 1, 18);
  cv.rect("#9a9aa8", x + 1, y + 42, 48, 2);
  // 窓（格子。夜は灯る）
  const glass = c.o.lit ? "#ffe9a8" : "#cfe6f2";
  for (const wx of [6, 37]) {
    cv.rect(glass, x + wx, y + 28, 7, 6);
    for (let k = 0; k < 7; k += 2) cv.rect(WOOD_DARK, x + wx + k, y + 28, 1, 6);
    cv.rect(WOOD_DARK, x + wx, y + 31, 7, 1);
    if (c.o.lit) c.glows.push({ x: (x + wx + 3.5) * TILE, y: (y + 31) * TILE, r: 46, warm: true });
  }
  // 入口と、藍ののれん（「ゆ」）
  cv.rect("#3a2a1a", x + 18, y + 26, 14, 16);
  cv.rect("#c8a070", x + 19, y + 34, 12, 8);
  for (let k = 0; k < 12; k += 3) cv.rect(WOOD_DARK, x + 19 + k, y + 34, 1, 8);
  cv.rect("#2f4a8a", x + 18, y + 25, 14, 9);
  cv.rect("#3a2a1a", x + 22, y + 29, 1, 5);
  cv.rect("#3a2a1a", x + 27, y + 29, 1, 5);
  c.labels.push({ x: cx * TILE, y: (y + 29) * TILE, text: "ゆ", color: WHITE, size: 20 }); // i18n-ignore（ドット絵の看板。日本の街の飾り）
  if (c.o.season === "summer") {
    furin(c, x + 9, y + 24);
    furin(c, x + 40, y + 24);
  }
}

/** 自販機 2 台（22×19 ドット） */
function vending(c: Ctx, x: number, y: number) {
  const { cv } = c;
  ["#d9412b", "#3a6fc4"].forEach((body, i) => {
    const mx = x + i * 12;
    cv.rect(INK, mx, y, 10, 19);
    cv.rect(body, mx + 1, y + 1, 8, 17);
    cv.rect(c.o.lit ? "#fffbe0" : "#f4f4f8", mx + 1, y + 2, 8, 8);
    for (let row = 0; row < 2; row++)
      for (let k = 0; k < 4; k++) {
        cv.rect(CANDY[(k + row * 2 + i) % CANDY.length], mx + 1 + k * 2, y + 3 + row * 4, 1, 2);
        cv.rect(INK, mx + 1 + k * 2, y + 6 + row * 4, 1, 1);
      }
    cv.rect(INK, mx + 7, y + 11, 1, 2);
    cv.rect(INK, mx + 1, y + 14, 8, 3);
    cv.rect("#9a9aa8", mx + 2, y + 15, 6, 1);
    if (c.o.season === "winter") cv.rect(SNOW, mx, y - 1, 10, 1);
    if (c.o.lit) c.glows.push({ x: (mx + 5) * TILE, y: (y + 6) * TILE, r: 40 });
  });
}

/** お社：銅の屋根・しめ縄・さい銭箱（26×25 ドット） */
function shrine(c: Ctx, x: number, y: number) {
  const { cv } = c;
  const cx = x + 13;
  cv.rect("#8f8fa0", x + 1, y + 21, 24, 4);
  cv.rect("#b9b9c6", x + 2, y + 21, 22, 1);
  cv.rect(SHU, x + 6, y + 11, 14, 10);
  cv.rect(SHU_DARK, x + 18, y + 11, 2, 10);
  cv.rect("#5a3a22", x + 9, y + 13, 8, 8);
  for (let k = 0; k < 8; k += 2) cv.rect("#f6c343", x + 9 + k, y + 13, 1, 8);
  cv.trap("#4f9a85", cx, y + 4, 10, 24, 7);
  cv.rect("#2f6f5a", x + 7, y + 3, 12, 1);
  cv.rect("#2f6f5a", x + 1, y + 10, 24, 1);
  cv.rect(INK, x + 7, y + 1, 1, 2);
  cv.rect(INK, x + 18, y + 1, 1, 2);
  snowCap(c, cx, y + 3, 14);
  // しめ縄と紙垂
  cv.rect("#d8c48a", x + 6, y + 11, 14, 1);
  for (const k of [8, 12, 16]) {
    cv.rect(WHITE, x + k, y + 12, 1, 1);
    cv.rect(WHITE, x + k + 1, y + 13, 1, 1);
    cv.rect(WHITE, x + k, y + 14, 1, 1);
  }
  // さい銭箱
  cv.rect(WOOD, x + 9, y + 18, 8, 3);
  for (let k = 0; k < 8; k += 2) cv.rect(WOOD_DARK, x + 9 + k, y + 18, 1, 1);
  // 狐の石像
  for (const fx of [2, 22]) {
    cv.rect("#e8e4ee", fx + x, y + 17, 2, 4);
    cv.rect("#e8e4ee", fx + x, y + 16, 1, 1);
    cv.rect(SHU, fx + x, y + 19, 2, 1);
  }
}

/** 門松（年末年始）：竹 3 本と松とわら */
function kadomatsu(c: Ctx, x: number, y: number) {
  const { cv } = c;
  for (const [dx, top] of [
    [1, 0],
    [2, 2],
    [3, 1],
  ]) {
    cv.rect("#3f9a3f", x + dx, y + top, 1, 10 - top);
    cv.rect("#a8e47a", x + dx, y + top, 1, 1);
  }
  cv.disc("#2f7f34", x + 2, y + 10, 2);
  cv.rect("#d8c48a", x, y + 11, 5, 4);
  cv.rect(WOOD, x, y + 12, 5, 1);
}

/** 鳥居（30×24 ドット） */
function torii(c: Ctx, x: number, y: number) {
  const { cv } = c;
  cv.rect(INK, x, y + 2, 30, 2);
  cv.rect(INK, x, y + 1, 2, 1);
  cv.rect(INK, x + 28, y + 1, 2, 1);
  if (c.o.season === "winter") cv.rect(SNOW, x + 1, y + 1, 28, 1);
  cv.rect(SHU, x + 1, y + 4, 28, 1);
  cv.rect(SHU, x + 2, y + 8, 26, 2);
  cv.rect(INK, x + 13, y + 4, 4, 4);
  cv.rect("#f6c343", x + 14, y + 5, 2, 2);
  for (const px of [5, 23]) {
    cv.rect(SHU, x + px, y + 4, 3, 20);
    cv.rect(SHU_DARK, x + px + 2, y + 4, 1, 20);
    cv.rect(INK, x + px, y + 21, 3, 3);
  }
  if (c.o.newYear) {
    kadomatsu(c, x - 7, y + 9);
    kadomatsu(c, x + 32, y + 9);
  }
  if (c.o.season === "autumn") {
    // お月見だんご（三方の上に）とすすき
    const dx = x + 33;
    cv.rect("#d8b07a", dx, y + 20, 7, 2);
    cv.rect("#b98a4a", dx + 1, y + 22, 5, 2);
    for (const [ox, oy] of [
      [0, 17],
      [2, 17],
      [4, 17],
      [1, 15],
      [3, 15],
      [2, 13],
    ]) {
      cv.rect("#d8d8e0", dx + ox + 0.5, oy + y + 1, 2, 1);
      cv.rect(WHITE, dx + ox + 0.5, oy + y, 2, 1);
    }
    susuki(c, x + 41, y + 14);
  }
}

/** すすき（秋）：細い葉と、ふさふさの穂 */
function susuki(c: Ctx, x: number, y: number) {
  const { cv } = c;
  for (const [dx, h] of [
    [0, 9],
    [2, 11],
    [4, 8],
  ]) {
    cv.rect("#a89a5a", x + dx, y + 10 - h, 1, h);
    cv.rect("#efe2b8", x + dx - 1 + (dx % 2), y + 10 - h, 2, 3);
  }
  cv.rect("#6f8f3f", x - 1, y + 9, 7, 1);
}

/** こたつとみかん（畳の上。34×25 ドット）。冬は、こたつで寝ているねこ */
function kotatsu(c: Ctx, x: number, y: number) {
  const { cv } = c;
  cv.rect("#3f6f3f", x, y + 4, 34, 21);
  cv.rect("#cdd68e", x + 1, y + 5, 15, 19);
  cv.rect("#cdd68e", x + 18, y + 5, 15, 19);
  for (let k = 6; k < 24; k += 2) {
    cv.rect("#bcc57c", x + 1, y + k, 15, 1);
    cv.rect("#bcc57c", x + 18, y + k, 15, 1);
  }
  // 座ぶとん
  cv.rect("#8e6bd8", x + 1, y + 11, 5, 6);
  cv.rect("#8e6bd8", x + 28, y + 11, 5, 6);
  cv.rect("#a98bf0", x + 2, y + 12, 3, 1);
  cv.rect("#a98bf0", x + 29, y + 12, 3, 1);
  // ふとんと天板
  cv.rect("#c24a38", x + 7, y + 8, 20, 15);
  cv.rect("#e8604c", x + 7, y + 8, 20, 13);
  for (let i = 0; i < 20; i += 4) for (let j = 0; j < 13; j += 4) cv.rect("#ffd166", x + 8 + i + ((j / 4) % 2) * 2, y + 9 + j, 1, 1);
  cv.rect("#8a5a32", x + 9, y + 9, 16, 10);
  cv.rect(WOOD_LIGHT, x + 9, y + 9, 16, 9);
  // かごとみかん・お茶
  cv.rect("#b07a45", x + 13, y + 13, 7, 3);
  for (const [mx, my] of [
    [13, 11],
    [15, 11],
    [17, 11],
    [14, 9],
    [16, 9],
  ]) {
    cv.rect("#ff9a3d", x + mx, y + my, 2, 2);
    cv.rect("#ffc06a", x + mx, y + my, 1, 1);
  }
  cv.rect("#3f9a3f", x + 16, y + 9, 1, 1);
  cv.rect("#e8e4ee", x + 21, y + 13, 2, 2);
  cv.rect("#8fbf5a", x + 21, y + 13, 2, 1);
  if (c.o.season === "winter") {
    // こたつで丸くなるねこ
    cv.rect("#f2a65a", x + 18, y + 21, 5, 2);
    cv.rect("#f2a65a", x + 22, y + 20, 2, 1);
    cv.rect(INK, x + 23, y + 21, 1, 1);
    cv.rect("#c87a3a", x + 19, y + 22, 3, 1);
  }
}

/** 駄菓子屋：トタン屋根・看板・しましまの軒先・お菓子の棚、ガチャガチャ 2 台（48×33 ドット） */
function dagashiya(c: Ctx, x: number, y: number) {
  const { cv } = c;
  const cx = x + 19;
  cv.trap("#3f6f5a", cx, y + 1, 32, 40, 8);
  for (let k = 0; k < 40; k += 3) cv.rect("#5a8f78", x + k, y + 4, 1, 4);
  snowCap(c, cx, y + 1, 32);
  cv.rect(WOOD_DARK, x + 5, y + 9, 28, 5);
  cv.rect("#f4ead2", x + 6, y + 10, 26, 3);
  c.labels.push({ x: cx * TILE, y: (y + 11.5) * TILE, text: "だがし", color: "#d9412b", size: 11 }); // i18n-ignore（ドット絵の看板。日本の街の飾り）
  cv.rect("#b9824a", x + 1, y + 14, 36, 17);
  for (let k = 0; k < 36; k += 3) cv.rect("#9a6b3a", x + 1 + k, y + 14, 1, 17);
  // 中の棚とお菓子
  cv.rect("#5a3a22", x + 5, y + 19, 28, 11);
  for (const sy of [22, 26]) {
    cv.rect(WOOD, x + 5, y + sy, 28, 1);
    for (let k = 0; k < 28; k += 2) cv.rect(CANDY[(k / 2 + sy) % CANDY.length], x + 5 + k, y + sy - 2, 1, 2);
  }
  // 軒先（しましま。夏は水色）
  const stripe = c.o.season === "summer" ? "#4aa8e0" : "#e0482c";
  for (let k = 0; k < 38; k++) cv.rect(Math.floor(k / 3) % 2 ? WHITE : stripe, x + k, y + 14, 1, 4);
  for (let k = 0; k < 38; k += 2) cv.rect(Math.floor(k / 3) % 2 ? WHITE : stripe, x + k, y + 18, 1, 1);
  // 店先のガラスのケース
  cv.rect(WOOD_LIGHT, x + 7, y + 27, 24, 4);
  cv.rect("#cfe6f2", x + 8, y + 27, 22, 2);
  for (let k = 0; k < 22; k += 3) cv.rect(CANDY[k % CANDY.length], x + 9 + k, y + 28, 1, 1);
  cv.rect("#7a6a5a", x, y + 31, 38, 2);
  if (c.o.season === "summer") {
    furin(c, x + 3, y + 19);
    furin(c, x + 33, y + 19);
    // 「氷」の旗
    cv.rect(WOOD_DARK, x + 35, y + 16, 1, 15);
    cv.rect(WHITE, x + 36, y + 17, 6, 7);
    cv.rect("#3a6fc4", x + 36, y + 23, 6, 1);
    c.labels.push({ x: (x + 39) * TILE, y: (y + 20) * TILE, text: "氷", color: "#d9412b", size: 13 }); // i18n-ignore（ドット絵の看板。日本の街の飾り）
  }
  // ガチャガチャ
  ["#e0482c", "#3a6fc4"].forEach((body, i) => {
    const gx = x + 39 + i * 5 - (c.o.season === "summer" ? -1 : 0);
    const gy = y + 22;
    cv.rect(INK, gx, gy, 4, 10);
    cv.rect("#e8f4fb", gx, gy, 4, 4);
    cv.rect(CANDY[i * 2], gx, gy + 1, 1, 1);
    cv.rect(CANDY[i * 2 + 1], gx + 2, gy + 2, 1, 1);
    cv.rect(CANDY[i * 2 + 2], gx + 1, gy + 3, 1, 1);
    cv.rect(CANDY[(i * 2 + 3) % CANDY.length], gx + 3, gy, 1, 1);
    cv.rect(body, gx, gy + 4, 4, 5);
    cv.rect(WHITE, gx + 1, gy + 5, 2, 2);
    cv.rect(INK, gx + 1, gy + 8, 2, 1);
  });
}

/** 提灯の並び（70×16 ドット）。夕方・夜・縁日は灯る */
function lanterns(c: Ctx, x: number, y: number, w: number) {
  const { cv } = c;
  const lit = c.o.lit || c.o.festival;
  cv.rect(WOOD_DARK, x, y, 2, 16);
  cv.rect(WOOD_DARK, x + w - 2, y, 2, 16);
  const mid = (w - 2) / 2;
  const ropeY = (k: number) => y + 2 + Math.round(4 * (1 - ((k - mid) / mid) ** 2));
  for (let k = 2; k < w - 2; k++) cv.rect("#3a2a1a", x + k, ropeY(k), 1, 1);
  for (let k = 6; k < w - 5; k += 6) {
    const ly = ropeY(k) + 1;
    cv.rect(INK, x + k - 1, ly, 3, 1);
    cv.rect(lit ? LANTERN_LIT : LANTERN, x + k - 1, ly + 1, 3, 3);
    cv.rect(lit ? LANTERN_CORE : "#ff9a7a", x + k, ly + 2, 1, 1);
    cv.rect(INK, x + k - 1, ly + 4, 3, 1);
    if (lit) c.glows.push({ x: (x + k + 0.5) * TILE, y: (ly + 2.5) * TILE, r: 26, warm: true });
  }
}

const STALLS: { name: string; color: string; size: number }[] = [
  { name: "たこ焼", color: "#e0482c", size: 11 }, // i18n-ignore（ドット絵の看板。日本の街の飾り）
  { name: "かき氷", color: "#3a6fc4", size: 11 }, // i18n-ignore（ドット絵の看板。日本の街の飾り）
  { name: "金魚すくい", color: "#d9412b", size: 8.5 }, // i18n-ignore（ドット絵の看板。日本の街の飾り）
  { name: "射的", color: "#2f7f5a", size: 11 }, // i18n-ignore（ドット絵の看板。日本の街の飾り）
];

/** 屋台 1 つ（25×30 ドット） */
function stall(c: Ctx, x: number, y: number, kind: number) {
  const { cv } = c;
  const s = STALLS[kind];
  cv.rect(WOOD, x + 1, y + 6, 1, 24);
  cv.rect(WOOD, x + 23, y + 6, 1, 24);
  cv.rect(c.o.lit ? "#7a4a2a" : "#5a3a22", x + 2, y + 12, 21, 12);
  // しましまの屋根
  for (let k = 0; k < 25; k++) cv.rect(Math.floor(k / 3) % 2 ? WHITE : s.color, x + k, y, 1, 5);
  for (let k = 0; k < 25; k += 2) cv.rect(Math.floor(k / 3) % 2 ? WHITE : s.color, x + k, y + 5, 1, 1);
  // 看板
  cv.rect(INK, x + 2, y + 7, 21, 5);
  cv.rect(WHITE, x + 3, y + 8, 19, 3);
  c.labels.push({ x: (x + 12.5) * TILE, y: (y + 9.5) * TILE, text: s.name, color: s.color, size: s.size });
  // 屋根の下の小さな提灯
  for (const lx of [4, 20]) {
    cv.rect(LANTERN_LIT, x + lx, y + 6, 2, 2);
    cv.rect(LANTERN_CORE, x + lx, y + 6, 1, 1);
    c.glows.push({ x: (x + lx + 1) * TILE, y: (y + 7) * TILE, r: 22, warm: true });
  }
  // 台と、前の布
  cv.rect(WOOD_LIGHT, x, y + 22, 25, 3);
  cv.rect(s.color, x + 1, y + 25, 23, 5);
  cv.rect(WHITE, x + 1, y + 27, 23, 1);
  if (kind === 0) {
    // たこ焼き：鉄板にまるい玉
    cv.rect("#3a3a48", x + 4, y + 19, 17, 3);
    for (let k = 0; k < 16; k += 2) {
      cv.rect("#c88a4a", x + 5 + k, y + 19, 1, 1);
      cv.rect("#c88a4a", x + 4 + k, y + 20, 1, 1);
    }
    cv.rect("#5a3a22", x + 8, y + 19, 1, 1);
  } else if (kind === 1) {
    // かき氷：白い山にシロップ
    ["#ff5268", "#6fcf97", "#4cc9f0", "#ffd166"].forEach((syrup, i) => {
      const gx = x + 4 + i * 5;
      cv.rect(WHITE, gx, y + 20, 3, 2);
      cv.rect(syrup, gx, y + 18, 3, 2);
      cv.rect(WHITE, gx + 1, y + 17, 1, 1);
    });
  } else if (kind === 2) {
    // 金魚すくい：水そうと金魚
    cv.rect("#3a6fc4", x - 1, y + 21, 27, 9);
    cv.rect("#4aa8e0", x, y + 22, 25, 7);
    for (let k = 1; k < 24; k += 5) cv.rect("#8fd3ff", x + k, y + 23 + (k % 3), 2, 1);
    for (const [fx, fy, col] of [
      [3, 24, "#ff7a2f"],
      [9, 26, "#e0482c"],
      [14, 23, "#ff7a2f"],
      [19, 25, "#e0482c"],
      [21, 22, "#2b2433"],
    ] as const) {
      cv.rect(col, x + fx, y + fy, 2, 1);
      cv.rect(col, x + fx + 2, y + fy - 0.5, 1, 1);
    }
  } else {
    // 射的：景品の棚
    for (const sy of [14, 18]) {
      cv.rect(WOOD_LIGHT, x + 3, y + sy + 2, 19, 1);
      for (let k = 0; k < 18; k += 3) cv.rect(CANDY[(k / 3 + sy) % CANDY.length], x + 4 + k, y + sy, 2, 2);
    }
    cv.rect(WOOD_DARK, x + 6, y + 21, 8, 1);
  }
}

/** 季節の飾りの場所（縁日のあいだは屋台）。菜の花・ひまわり・すすき・雪だるま */
function seasonPatch(c: Ctx, x: number, y: number, w: number, h: number, rand: () => number) {
  const { cv } = c;
  const season = c.o.season;
  if (season === "winter") {
    for (const [sx, big] of [
      [w * 0.3, 5],
      [w * 0.68, 4],
    ] as const) {
      const bx = Math.round(x + sx);
      const by = y + h - 6;
      cv.disc("#c9d4e2", bx, by + 1, big);
      cv.disc(WHITE, bx, by, big);
      cv.disc("#c9d4e2", bx, by - big - 2, big - 1);
      cv.disc(WHITE, bx, by - big - 3, big - 1);
      cv.rect(INK, bx - 1, by - big - 4, 1, 1);
      cv.rect(INK, bx + 1, by - big - 4, 1, 1);
      cv.rect("#ff9a3d", bx, by - big - 3, 1, 1);
      cv.rect("#d9412b", bx - big + 1, by - big + 1, big * 2 - 1, 1);
      cv.rect("#3a6fc4", bx - 2, by - big * 2 - 3, 5, 2);
    }
    return;
  }
  const n = season === "summer" ? 14 : 34;
  for (let i = 0; i < n; i++) {
    const fx = Math.round(x + 3 + rand() * (w - 6));
    const fy = Math.round(y + 6 + rand() * (h - 9));
    if (season === "spring") {
      // 菜の花
      cv.rect("#58a935", fx, fy, 1, 3);
      cv.rect("#ffe14a", fx - 1, fy - 1, 3, 1);
      cv.rect("#ffd21a", fx, fy - 2, 1, 1);
    } else if (season === "summer") sunflower(cv, fx, fy);
    else susuki(c, fx, fy - 6);
  }
}

/** ひまわり（夏）：茎・葉・黄色い花びらと茶色のまんなか */
export function sunflower(cv: DotCanvas, x: number, y: number) {
  cv.rect("#3f8f3f", x, y, 1, 5);
  cv.rect("#58a935", x + 1, y + 2, 2, 1);
  cv.rect("#ffcf1a", x - 2, y - 3, 5, 3);
  cv.rect("#ffcf1a", x - 1, y - 4, 3, 5);
  cv.rect("#7a4a1a", x - 1, y - 3, 3, 3);
  cv.rect("#a86e2a", x, y - 2, 1, 1);
}

/** 日本の建物と季節の飾りを、方眼に描く。landmarks の位置は px（TILE の倍数） */
export function paintJapan(cv: DotCanvas, landmarks: Landmark[], o: ArtOpts, rand: () => number): { labels: Label[]; glows: Glow[] } {
  const c: Ctx = { cv, labels: [], glows: [], o };
  const d = (n: number) => Math.round(n / TILE);
  for (const l of landmarks) {
    const x = d(l.x);
    const y = d(l.y);
    switch (l.kind) {
      case "sento":
        sento(c, x, y + 1);
        break;
      case "vending":
        vending(c, x, y);
        break;
      case "shrine":
        shrine(c, x, y);
        break;
      case "torii":
        torii(c, x, y);
        break;
      case "kotatsu":
        kotatsu(c, x, y);
        break;
      case "dagashiya":
        dagashiya(c, x, y);
        break;
      case "lanterns":
        lanterns(c, x, y, d(l.w));
        break;
      case "stalls":
        // 屋台は 2 つずつ、まんなか（飛び石の道）をあけて並べる
        if (o.festival) [0, 27, d(l.w) - 52, d(l.w) - 25].forEach((dx, i) => stall(c, x + dx, y, i));
        else seasonPatch(c, x, y, d(l.w), d(l.h), rand);
        break;
    }
  }
  return { labels: c.labels, glows: c.glows };
}
