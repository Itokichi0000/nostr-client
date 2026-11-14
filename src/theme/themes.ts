// 画面の言葉：名前（label・name）と説明（hint・desc）は日本語のまま持ち、出すところで t(item.label) する（英語の訳は src/i18n/en/lib.ts）。
// Noroshi のテーマ。トークン名は共通で、ライト（昼）とダーク（夜）で値だけ差し替える。
// 色は className（bg-panel・text-fg など）でも、useTheme().colors でも使える

export const TOKENS = ["page", "panel", "chip", "line", "fg", "sub", "accent", "soft", "hot", "deep"] as const;

export type Token = (typeof TOKENS)[number];
export type Palette = Record<Token, string>;

export type ThemeId = "light" | "dark";
/** 設定の「見た目」：端末に合わせる・いつもライト・いつもダーク */
export type ThemeMode = "system" | ThemeId;

export type Theme = {
  id: ThemeId;
  label: string;
  /** 明るいテーマ（ステータスバーの文字色などに使う） */
  light: boolean;
  colors: Palette;
};

export const THEMES: Record<ThemeId, Theme> = {
  light: {
    id: "light",
    label: "ライト", // i18n-ignore
    light: true,
    colors: {
      // 画面の地（パネルの外側）
      page: "#f1eef5",
      // 一覧・カード・シートの地
      panel: "#ffffff",
      // ボタン・リアクション・入力欄の薄い地
      chip: "#f4f1f8",
      // 区切り線
      line: "#ebe6f0",
      // 文字・補足の文字（補足は白い地でも読めるよう、やや濃いめ。panel 上でコントラスト比 5 以上）
      fg: "#2f2a3b",
      sub: "#6e6880",
      // 炎のオレンジ（主ボタン・選択中・自分のリアクション）と、その薄い地
      accent: "#ff7a2f",
      soft: "#fff0e6",
      // 未読のバッジ・赤寄りの強調
      hot: "#ff5268",
      // 押したとき・影などの濃いオレンジ
      deep: "#d9541a",
    },
  },
  dark: {
    id: "dark",
    label: "ダーク", // i18n-ignore
    light: false,
    colors: {
      page: "#0f0c1c",
      panel: "#1b1729",
      chip: "#262137",
      line: "#2a2540",
      fg: "#ece7f7",
      sub: "#8f88a8",
      accent: "#ff8a3d",
      soft: "#3f292c",
      hot: "#ff6b7a",
      deep: "#e0661f",
    },
  },
};

/**
 * アクセントの色（設定 → 投稿の見た目 の「アクセントの色」）。炎のオレンジが既定。Misskey の標準の黄緑なども選べる。
 * プロフィールの「名刺の色」（lib/cardColor.ts）もこの一覧から選ぶ
 */
export type AccentId = "flame" | "misskey" | "sky" | "sakura" | "lavender" | "matcha" | "ai" | "beni" | "kin" | "mint" | "neon" | "sumi";
/** 設定に入れる値：アクセントの色か、"theme"（色のテーマにもとからある色を使う） */
export type AccentPref = AccentId | "theme";

type AccentColors = Pick<Palette, "accent" | "soft" | "deep">;

export const ACCENTS: { id: AccentId; label: string; light: AccentColors; dark: AccentColors }[] = [
  { id: "flame", label: "炎", light: { accent: "#ff7a2f", soft: "#fff0e6", deep: "#d9541a" }, dark: { accent: "#ff8a3d", soft: "#3f292c", deep: "#e0661f" } }, // i18n-ignore
  { id: "misskey", label: "Misskey", light: { accent: "#86b300", soft: "#f0f6dc", deep: "#6a8f00" }, dark: { accent: "#9bcc0e", soft: "#29311a", deep: "#7aa600" } },
  { id: "sky", label: "空", light: { accent: "#2f8cf0", soft: "#e6f1fe", deep: "#1c6fcc" }, dark: { accent: "#4da3ff", soft: "#1d2b44", deep: "#2f86e6" } }, // i18n-ignore
  { id: "sakura", label: "さくら", light: { accent: "#f05f96", soft: "#fdeaf2", deep: "#d03f78" }, dark: { accent: "#ff7aa8", soft: "#3d2233", deep: "#e65a8f" } }, // i18n-ignore
  { id: "lavender", label: "ラベンダー", light: { accent: "#8a63f0", soft: "#f0eafe", deep: "#6c45d6" }, dark: { accent: "#a084ff", soft: "#2c2547", deep: "#8a66f0" } }, // i18n-ignore
  // 2026-11-02：くせのある色を足した（和の色・金・ネオン・墨）
  { id: "matcha", label: "抹茶", light: { accent: "#5c8a2e", soft: "#edf4e3", deep: "#46701f" }, dark: { accent: "#8cc152", soft: "#26301b", deep: "#6fa336" } }, // i18n-ignore
  { id: "ai", label: "藍", light: { accent: "#2d4f9e", soft: "#e6ecf8", deep: "#1f3b7d" }, dark: { accent: "#7393e6", soft: "#1f2742", deep: "#5677cc" } }, // i18n-ignore
  { id: "beni", label: "紅", light: { accent: "#d42a4a", soft: "#fde6ea", deep: "#ad1d38" }, dark: { accent: "#ff5a74", soft: "#3d1f28", deep: "#e0435e" } }, // i18n-ignore
  { id: "kin", label: "金", light: { accent: "#b07f08", soft: "#f8f0d8", deep: "#8c6406" }, dark: { accent: "#e6b422", soft: "#352c14", deep: "#c99a14" } }, // i18n-ignore
  { id: "mint", label: "ミント", light: { accent: "#119c83", soft: "#e2f6f1", deep: "#0c7d69" }, dark: { accent: "#3fd6b6", soft: "#173530", deep: "#25b898" } }, // i18n-ignore
  { id: "neon", label: "ネオン", light: { accent: "#e0249a", soft: "#fde4f3", deep: "#b8157c" }, dark: { accent: "#ff4fd0", soft: "#3d1a37", deep: "#e030b5" } }, // i18n-ignore
  { id: "sumi", label: "墨", light: { accent: "#3b3640", soft: "#ecebef", deep: "#25222a" }, dark: { accent: "#d8d4e0", soft: "#2e2b36", deep: "#b8b3c4" } }, // i18n-ignore
];

export const isAccentPref = (v: unknown): v is AccentPref => v === "theme" || ACCENTS.some((a) => a.id === v);

/** テーマ（ライト・ダーク、または色のテーマ）に、選んだアクセントの色をあてる。"theme" ならテーマのもとの色のまま */
export function themeWithAccent(base: Theme, accent: AccentPref): Theme {
  if (accent === "theme") return base;
  const a = ACCENTS.find((x) => x.id === accent);
  if (!a) return base;
  const add = base.light ? a.light : a.dark;
  if (add.accent === base.colors.accent && add.soft === base.colors.soft && add.deep === base.colors.deep) return base;
  return { ...base, colors: { ...base.colors, ...add } };
}

/**
 * 色のテーマ（アプリ全体の色。設定 → 投稿の見た目 の「色」）。
 * 昼と夜の両方があるテーマは、明るさの設定（端末に合わせる・ライト・ダーク）に従う。片方しかないテーマは、いつもその色
 */
export type PaletteId = "noroshi" | "genesis" | "cold" | "lightning" | "mempool" | "paper" | "washi" | "sakura";

export type PaletteDef = { id: PaletteId; label: string; hint: string; light?: Palette; dark?: Palette };

export const PALETTES: PaletteDef[] = [
  { id: "noroshi", label: "いつもの", hint: "Noroshi の色。昼と夜", light: THEMES.light.colors, dark: THEMES.dark.colors }, // i18n-ignore
  {
    id: "genesis",
    label: "Genesis",
    hint: "Sats-OS の焦げ茶とビットコインの橙", // i18n-ignore
    dark: { page: "#0c0906", panel: "#18110b", chip: "#2a1d10", line: "#3b2a17", fg: "#f3e3c3", sub: "#a88a60", accent: "#f7931a", soft: "#3a2410", hot: "#ff6a3d", deep: "#d9481c" },
  },
  {
    id: "cold",
    label: "Cold Storage",
    hint: "冷たい金庫の青", // i18n-ignore
    dark: { page: "#060b14", panel: "#0c1526", chip: "#15253d", line: "#1f3452", fg: "#e6f6ff", sub: "#7d9cbd", accent: "#8fd3ff", soft: "#14304a", hot: "#ff7a8a", deep: "#3b7fc4" },
  },
  {
    id: "lightning",
    label: "Lightning",
    hint: "紫の夜に、稲妻の黄色", // i18n-ignore
    dark: { page: "#0a0610", panel: "#140b1e", chip: "#25153b", line: "#33204d", fg: "#fff6c8", sub: "#ab97c4", accent: "#ffd31a", soft: "#33280f", hot: "#ff6b9a", deep: "#9b4dff" },
  },
  {
    id: "mempool",
    label: "Mempool",
    hint: "ブロックを待つ緑の画面", // i18n-ignore
    dark: { page: "#050b06", panel: "#0b160d", chip: "#14281b", line: "#1e3826", fg: "#eaffd0", sub: "#86a87f", accent: "#b8f046", soft: "#1f3416", hot: "#ff7070", deep: "#3fa34d" },
  },
  {
    id: "paper",
    label: "Paper Wallet",
    hint: "紙のウォレット。生成りの紙に焦げ茶", // i18n-ignore
    light: { page: "#e0d4ba", panel: "#f1e9d6", chip: "#e7dcc4", line: "#d8caa9", fg: "#1a130b", sub: "#6e5a40", accent: "#3a2c1c", soft: "#e4d5b4", hot: "#b5452a", deep: "#b5452a" },
  },
  {
    id: "washi",
    label: "和紙と墨", // i18n-ignore
    hint: "昼は和紙に朱、夜は墨の黒", // i18n-ignore
    light: { page: "#ebe3d1", panel: "#f8f3e6", chip: "#efe7d5", line: "#e2d7c0", fg: "#2a2420", sub: "#6f6354", accent: "#b7282e", soft: "#f6e1da", hot: "#c8102e", deep: "#8e1d22" },
    dark: { page: "#100f0e", panel: "#1c1a18", chip: "#292623", line: "#35312c", fg: "#efe6d4", sub: "#a59a89", accent: "#e0574a", soft: "#3a221e", hot: "#ff6b6b", deep: "#b8392f" },
  },
  {
    id: "sakura",
    label: "桜", // i18n-ignore
    hint: "昼は春の桜、夜は夜桜", // i18n-ignore
    light: { page: "#f8eef2", panel: "#fffafc", chip: "#fbeff4", line: "#f2e1e8", fg: "#3a2a33", sub: "#82687a", accent: "#e8538b", soft: "#fde7ef", hot: "#e8384f", deep: "#c23a70" },
    dark: { page: "#0f0a14", panel: "#1b1322", chip: "#291c31", line: "#34243d", fg: "#f8eaf2", sub: "#ad94aa", accent: "#ff8fb8", soft: "#40253a", hot: "#ff6b8a", deep: "#e0608f" },
  },
];

export const isPaletteId = (v: unknown): v is PaletteId => PALETTES.some((p) => p.id === v);
export const isThemeMode = (v: unknown): v is ThemeMode => v === "system" || v === "light" || v === "dark";

/** そのテーマにある明るさ（"both" なら明るさの設定に従う） */
export function paletteModes(p: PaletteDef): "both" | "light" | "dark" {
  return p.light && p.dark ? "both" : p.dark ? "dark" : "light";
}

/** 色のテーマ・明るさの設定・端末の明るさから、使うテーマ（アクセントの色をあてる前）。同じ組には同じものを返す */
const paletteThemes = new Map<string, Theme>();
export function paletteTheme(palette: PaletteId, mode: ThemeMode, scheme: string | null | undefined): Theme {
  const p = PALETTES.find((x) => x.id === palette) ?? PALETTES[0];
  const wantDark = mode === "system" ? scheme === "dark" : mode === "dark";
  const dark = p.light && p.dark ? wantDark : !!p.dark;
  if (p.id === "noroshi") return dark ? THEMES.dark : THEMES.light;
  const key = `${p.id}:${dark ? "dark" : "light"}`;
  let t = paletteThemes.get(key);
  if (!t) {
    t = { id: dark ? "dark" : "light", label: p.label, light: !dark, colors: (dark ? p.dark : p.light)! };
    paletteThemes.set(key, t);
  }
  return t;
}

/** "#86b300" と 0.5 → "rgba(134,179,0,0.5)"（影・点線の縁などの薄い色） */
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** 2 つの色を混ぜた、透けない色（t が 0 なら a、1 なら b）。うすく色を付けた地の上で、ぼかしの色を合わせるのに使う */
export function mixColor(a: string, b: string, t: number): string {
  const x = parseInt(a.slice(1), 16);
  const y = parseInt(b.slice(1), 16);
  const ch = (shift: number) => Math.round(((x >> shift) & 255) * (1 - t) + ((y >> shift) & 255) * t);
  return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
}

export const THEME_MODES: { id: ThemeMode; label: string }[] = [
  { id: "system", label: "端末に合わせる" }, // i18n-ignore
  { id: "light", label: "ライト" }, // i18n-ignore
  { id: "dark", label: "ダーク" }, // i18n-ignore
];

/** "#f7931a" → "247 147 26"（tailwind の rgb(var(--x) / a) 用） */
export function hexToTriplet(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

export function cssVarsFor(theme: Theme): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of TOKENS) out[`--${t}`] = hexToTriplet(theme.colors[t]);
  return out;
}
