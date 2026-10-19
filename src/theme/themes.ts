// Sats-OS のテーマ（CLAUDE.md 7章）。トークン名は共通で、値だけ差し替える。

export const TOKENS = [
  "papier",
  "bg-lo",
  "grid",
  "rouille",
  "braise",
  "encre",
  "creme",
  "dim",
  "line",
] as const;

export type Token = (typeof TOKENS)[number];
export type Palette = Record<Token, string>;

export type ThemeId = "genesis" | "cold-storage" | "lightning" | "mempool" | "paper-wallet" | "fiat";

export type Theme = {
  id: ThemeId;
  label: string;
  /** 明るいテーマ（ステータスバーの文字色などに使う） */
  light: boolean;
  /** 主ボタン（encre 塗り）の上の文字は、どのテーマでも papier を使う */
  colors: Palette;
};

export const THEMES: Record<ThemeId, Theme> = {
  genesis: {
    id: "genesis",
    label: "Genesis",
    light: false,
    colors: {
      papier: "#120e09",
      grid: "#2a1d10",
      rouille: "#7e2a16",
      braise: "#d9481c",
      encre: "#f7931a",
      creme: "#f3e3c3",
      dim: "#9a7a52",
      line: "#5a4020",
      "bg-lo": "#0c0906",
    },
  },
  "cold-storage": {
    id: "cold-storage",
    label: "Cold Storage",
    light: false,
    colors: {
      papier: "#0a1220",
      grid: "#14243a",
      rouille: "#1d3a5c",
      braise: "#3b7fc4",
      encre: "#8fd3ff",
      creme: "#e6f6ff",
      dim: "#6f8fb0",
      line: "#24405f",
      "bg-lo": "#060b14",
    },
  },
  lightning: {
    id: "lightning",
    label: "Lightning",
    light: false,
    colors: {
      papier: "#120a1a",
      grid: "#24143a",
      rouille: "#4a2a6e",
      braise: "#9b4dff",
      encre: "#ffd31a",
      creme: "#fff6c8",
      dim: "#a08bb8",
      line: "#3d2760",
      "bg-lo": "#0a0610",
    },
  },
  mempool: {
    id: "mempool",
    label: "Mempool",
    light: false,
    colors: {
      papier: "#0a140c",
      grid: "#13261a",
      rouille: "#1f4a2a",
      braise: "#3fa34d",
      encre: "#b8f046",
      creme: "#eaffd0",
      dim: "#7fa078",
      line: "#24452c",
      "bg-lo": "#050b06",
    },
  },
  "paper-wallet": {
    id: "paper-wallet",
    label: "Paper Wallet",
    light: true,
    colors: {
      papier: "#efe6d2",
      grid: "#e0d4ba",
      rouille: "#cdb994",
      braise: "#b5452a",
      encre: "#3a2c1c",
      creme: "#0e0a06",
      dim: "#7a6448",
      line: "#cdb994",
      "bg-lo": "#e0d4ba",
    },
  },
  fiat: {
    id: "fiat",
    label: "Fiat",
    light: false,
    colors: {
      papier: "#1a1a1a",
      grid: "#262626",
      rouille: "#3a3a3a",
      braise: "#6a6a6a",
      encre: "#a0a0a0",
      creme: "#d0d0d0",
      dim: "#808080",
      line: "#3a3a3a",
      "bg-lo": "#111111",
    },
  },
};

export const THEME_ORDER: ThemeId[] = [
  "genesis",
  "cold-storage",
  "lightning",
  "mempool",
  "paper-wallet",
  "fiat",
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
