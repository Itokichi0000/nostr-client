// 色は src/theme/themes.ts のトークンを CSS 変数で受け取る（テーマ切り替えは vars() で行う）
const tokens = ["page", "panel", "chip", "line", "fg", "sub", "accent", "soft", "hot", "deep"];

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  // 明暗は ThemeProvider が CSS 変数を差し替えて切り替える（dark: の書き分けは使わない）
  darkMode: "class",
  theme: {
    extend: {
      colors: Object.fromEntries(tokens.map((t) => [t, `rgb(var(--${t}) / <alpha-value>)`])),
      fontFamily: {
        // 見出し・ロゴ・数字の丸ゴシック。本文は端末の標準フォント（iOS ではヒラギノ）
        // iPhone 版は同梱の TTF（先頭の名前）。Web 版は Google Fonts の "M PLUS Rounded 1c"（public/index.html で読む）に落ちる
        round: ["MPLUSRounded1c_800ExtraBold", '"M PLUS Rounded 1c"', "sans-serif"],
        "round-bold": ["MPLUSRounded1c_700Bold", '"M PLUS Rounded 1c"', "sans-serif"],
        // Mac 版のレトロ表示（昔の Windows 風）のドットの書体。Google Fonts の DotGothic16（public/index.html で読む）
        dot: ['"DotGothic16"', "sans-serif"],
      },
    },
  },
  plugins: [],
};
