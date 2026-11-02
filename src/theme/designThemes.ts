// 投稿のデザインの枠の中だけで使う色（ターミナル・ネオン・RPG は決まった色、新聞・和紙は紙の色と墨）。
// 枠（components/note/PostFrame.tsx）が PaletteScope で中の色を替える。中の className（text-fg など）も useTheme() の色も替わる。
// 同じテーマ・同じ枠には同じものを返す（一覧の行ごとに作らない）
import type { PostFrameId } from "./postLook";
import type { Palette, Theme } from "./themes";

/** いつも同じ色の枠（明るさの設定・アクセントの色によらない） */
const FIXED: Record<"terminal" | "neon" | "rpg", Palette> = {
  // 黒い画面に、緑がかった白い文字と緑の光
  terminal: { page: "#070a0f", panel: "#0d1117", chip: "#161c25", line: "#263241", fg: "#d2f8dc", sub: "#7d9b88", accent: "#3ee07f", soft: "#12301f", hot: "#ff6b7a", deep: "#2bb36a" },
  // 夜の地に、水色とピンクの光
  neon: { page: "#07051a", panel: "#0d0a22", chip: "#1a1538", line: "#2c2457", fg: "#f4f1ff", sub: "#a69dd2", accent: "#19e3ff", soft: "#0f2c3d", hot: "#ff3dbb", deep: "#12b8d6" },
  // ゲームのメッセージの窓：青い地に白い文字、選んでいるものは黄色
  rpg: { page: "#0b1250", panel: "#18238a", chip: "#25329f", line: "#3d4cb9", fg: "#ffffff", sub: "#c3cbff", accent: "#ffd84a", soft: "#2c3aa6", hot: "#ff8a96", deep: "#e0b52a" },
};

/** 紙の色だけを替える枠（アクセントの色は選んだもののまま）。昼と夜で違う紙 */
type PaperColors = Pick<Palette, "page" | "panel" | "chip" | "line" | "fg" | "sub" | "hot">;
const PAPER: Record<"news" | "washi", { light: PaperColors; dark: PaperColors }> = {
  // 新聞：生成りの紙に黒いインク、赤は号外の赤
  news: {
    light: { page: "#e9e4d6", panel: "#f7f4ec", chip: "#ede8db", line: "#d9d2c1", fg: "#171512", sub: "#615c52", hot: "#c8102e" },
    dark: { page: "#11100f", panel: "#1c1b19", chip: "#292724", line: "#3a3732", fg: "#efebe1", sub: "#a49e92", hot: "#ff6066" },
  },
  // 和紙と墨：昼は和紙に墨、夜は墨の地に生成りの字
  washi: {
    light: { page: "#ebe3d1", panel: "#f8f3e6", chip: "#efe7d5", line: "#e2d7c0", fg: "#2a2420", sub: "#6f6354", hot: "#c8102e" },
    dark: { page: "#100f0e", panel: "#1c1a18", chip: "#292623", line: "#35312c", fg: "#efe6d4", sub: "#a59a89", hot: "#ff6b6b" },
  },
};

/** 和紙の判子・済んだボタンの朱（墨の地でも見える明るさ） */
export const SHU = { light: "#c23a2b", dark: "#e0574a" } as const;

/** 枠の中の色を替えるデザインか */
export const SCOPED_FRAMES: readonly PostFrameId[] = ["terminal", "neon", "rpg", "news", "washi"];

const cache = new WeakMap<Theme, Map<PostFrameId, Theme>>();

/** 枠の中で使うテーマ（替えない枠なら null） */
export function scopedTheme(frame: PostFrameId, base: Theme): Theme | null {
  if (!SCOPED_FRAMES.includes(frame)) return null;
  let m = cache.get(base);
  if (!m) cache.set(base, (m = new Map()));
  let t = m.get(frame);
  if (!t) {
    if (frame === "terminal" || frame === "neon" || frame === "rpg") t = { id: "dark", label: frame, light: false, colors: FIXED[frame] };
    else {
      const paper = PAPER[frame as "news" | "washi"][base.light ? "light" : "dark"];
      t = { ...base, colors: { ...base.colors, ...paper } };
    }
    m.set(frame, t);
  }
  return t;
}

/** 決まった色の枠の色（見本の小さな絵に使う） */
export function fixedColors(frame: "terminal" | "neon" | "rpg"): Palette {
  return FIXED[frame];
}

// ─── デザインごとの決まった色（枠の外で混ぜて使っても見えるよう、明るい地と暗い地の両方を持つ） ───

/** ネオンの操作ごとの色（暗い地は光る色、明るい地は濃くした色） */
const NEON: Record<"reply" | "repost" | "react" | "zap", { dark: string; light: string }> = {
  reply: { dark: "#19e3ff", light: "#0089a8" },
  repost: { dark: "#b8ff3d", light: "#3f8a00" },
  react: { dark: "#ff3dbb", light: "#c8127f" },
  zap: { dark: "#ffe14d", light: "#a87c00" },
};
export function neonOf(kind: "reply" | "repost" | "react" | "zap", light: boolean): string {
  return NEON[kind][light ? "light" : "dark"];
}
/** 済んだネオンのボタンの上の文字（光る色の上は暗い字） */
export const NEON_INK = "#0d0a22";

/** 人ごとのネオンの色（暗い地向けの明るい色と、明るい地向けの濃い色） */
const NEON_PEOPLE: [string, string][] = [
  ["#19e3ff", "#0089a8"],
  ["#ff3dbb", "#c8127f"],
  ["#b8ff3d", "#3f8a00"],
  ["#ffe14d", "#a87c00"],
  ["#a98bff", "#6a3fe0"],
  ["#ff9a3d", "#c45a00"],
];
export function neonPerson(pubkey: string, light: boolean): string {
  const n = parseInt(pubkey.slice(8, 14), 16);
  const c = NEON_PEOPLE[(Number.isFinite(n) ? n : 0) % NEON_PEOPLE.length];
  return light ? c[1] : c[0];
}

/** コミックの線（明るい地は黒いインク、暗い地は白いインク） */
export const comicInk = (light: boolean) => (light ? "#1d1a24" : "#f1ecfa");
/** コミックの名前の札の黄色と、その上の字 */
export const COMIC_YELLOW = "#ffe14d";
export const COMIC_DARK = "#1d1a24";
