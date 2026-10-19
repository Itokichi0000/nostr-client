// 7章の色トークン。テーマはサイト（Sats-OS）と同じ6種類で、トークン名は共通・値だけ差し替える

export type ColorToken = "papier" | "bgLo" | "grid" | "rouille" | "braise" | "encre" | "creme" | "dim" | "line";

export type ThemeId = "genesis" | "coldStorage" | "lightning" | "mempool" | "paperWallet" | "fiat";

export type Theme = {
  id: ThemeId;
  label: string;
  /** 明るいテーマ（ステータスバーの文字色を暗くする） */
  light: boolean;
  colors: Record<ColorToken, string>;
};

export const THEMES: Record<ThemeId, Theme> = {
  genesis: {
    id: "genesis",
    label: "Genesis",
    light: false,
    colors: {
      papier: "#120e09",
      bgLo: "#0c0906",
      grid: "#2a1d10",
      rouille: "#7e2a16",
      braise: "#d9481c",
      encre: "#f7931a",
      creme: "#f3e3c3",
      dim: "#9a7a52",
      line: "#5a4020",
    },
  },
  coldStorage: {
    id: "coldStorage",
    label: "Cold Storage",
    light: false,
    colors: {
      papier: "#0a1220",
      bgLo: "#060b14",
      grid: "#14243a",
      rouille: "#1d3a5c",
      braise: "#3b7fc4",
      encre: "#8fd3ff",
      creme: "#e6f6ff",
      dim: "#6f8fb0",
      line: "#24405f",
    },
  },
  lightning: {
    id: "lightning",
    label: "Lightning",
    light: false,
    colors: {
      papier: "#120a1a",
      bgLo: "#0a0610",
      grid: "#24143a",
      rouille: "#4a2a6e",
      braise: "#9b4dff",
      encre: "#ffd31a",
      creme: "#fff6c8",
      dim: "#a08bb8",
      line: "#3d2760",
    },
  },
  mempool: {
    id: "mempool",
    label: "Mempool",
    light: false,
    colors: {
      papier: "#0a140c",
      bgLo: "#050b06",
      grid: "#13261a",
      rouille: "#1f4a2a",
      braise: "#3fa34d",
      encre: "#b8f046",
      creme: "#eaffd0",
      dim: "#7fa078",
      line: "#24452c",
    },
  },
  paperWallet: {
    id: "paperWallet",
    label: "Paper Wallet",
    light: true,
    colors: {
      papier: "#efe6d2",
      bgLo: "#e0d4ba",
      grid: "#e0d4ba",
      rouille: "#cdb994",
      braise: "#b5452a",
      encre: "#3a2c1c",
      creme: "#0e0a06",
      dim: "#7a6448",
      line: "#cdb994",
    },
  },
  fiat: {
    id: "fiat",
    label: "Fiat",
    light: false,
    colors: {
      papier: "#1a1a1a",
      bgLo: "#111111",
      grid: "#262626",
      rouille: "#3a3a3a",
      braise: "#6a6a6a",
      encre: "#a0a0a0",
      creme: "#d0d0d0",
      dim: "#808080",
      line: "#3a3a3a",
    },
  },
};
