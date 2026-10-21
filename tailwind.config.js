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
        round: ["MPLUSRounded1c_800ExtraBold"],
        "round-bold": ["MPLUSRounded1c_700Bold"],
      },
    },
  },
  plugins: [],
};
