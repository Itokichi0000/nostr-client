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
    label: "ライト",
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
    label: "ダーク",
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

/** アクセントの色（設定の「アクセントの色」）。炎のオレンジが既定。Misskey の標準の黄緑なども選べる */
export type AccentId = "flame" | "misskey" | "sky" | "sakura" | "lavender";

type AccentColors = Pick<Palette, "accent" | "soft" | "deep">;

export const ACCENTS: { id: AccentId; label: string; light: AccentColors; dark: AccentColors }[] = [
  { id: "flame", label: "炎", light: { accent: "#ff7a2f", soft: "#fff0e6", deep: "#d9541a" }, dark: { accent: "#ff8a3d", soft: "#3f292c", deep: "#e0661f" } },
  { id: "misskey", label: "Misskey", light: { accent: "#86b300", soft: "#f0f6dc", deep: "#6a8f00" }, dark: { accent: "#9bcc0e", soft: "#29311a", deep: "#7aa600" } },
  { id: "sky", label: "空", light: { accent: "#2f8cf0", soft: "#e6f1fe", deep: "#1c6fcc" }, dark: { accent: "#4da3ff", soft: "#1d2b44", deep: "#2f86e6" } },
  { id: "sakura", label: "さくら", light: { accent: "#f05f96", soft: "#fdeaf2", deep: "#d03f78" }, dark: { accent: "#ff7aa8", soft: "#3d2233", deep: "#e65a8f" } },
  { id: "lavender", label: "ラベンダー", light: { accent: "#8a63f0", soft: "#f0eafe", deep: "#6c45d6" }, dark: { accent: "#a084ff", soft: "#2c2547", deep: "#8a66f0" } },
];

/** ライト・ダークのテーマに、選んだアクセントの色をあてる */
export function themeWithAccent(base: Theme, accent: AccentId): Theme {
  const a = ACCENTS.find((x) => x.id === accent);
  if (!a || accent === "flame") return base;
  return { ...base, colors: { ...base.colors, ...(base.light ? a.light : a.dark) } };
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
  { id: "system", label: "端末に合わせる" },
  { id: "light", label: "ライト" },
  { id: "dark", label: "ダーク" },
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
