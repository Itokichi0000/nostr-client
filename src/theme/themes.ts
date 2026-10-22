// Noroshi のテーマ。トークン名は共通で、ライト（昼）とダーク（夜）で値だけ差し替える。
// 色は className（bg-panel・text-fg など）でも、useTheme().colors でも使える

export const TOKENS = ["page", "panel", "chip", "line", "fg", "sub", "accent", "soft", "hot", "deep"] as const;

export type Token = (typeof TOKENS)[number];
export type Palette = Record<Token, string>;

/** campfire は夜の焚き火モード（深夜だけ自動で使う。設定の「見た目」では選ばない） */
export type ThemeId = "light" | "dark" | "campfire";
/** 設定の「見た目」：端末に合わせる・いつもライト・いつもダーク */
export type ThemeMode = "system" | "light" | "dark";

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
  // 夜の焚き火：青い光を減らした、温かい暗さ（紫をやめて、炭と熾火の色に）
  campfire: {
    id: "campfire",
    label: "焚き火",
    light: false,
    colors: {
      page: "#120b07",
      panel: "#1b120c",
      chip: "#271a12",
      line: "#30211a",
      fg: "#f1e2d0",
      sub: "#a48b74",
      accent: "#ff9a4a",
      soft: "#3a2416",
      hot: "#ff7a5c",
      deep: "#e07a2a",
    },
  },
};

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
