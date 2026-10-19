// 色は src/theme/themes.ts のトークンを CSS 変数で受け取る（テーマ切り替えは vars() で行う）
const tokens = ["papier", "bg-lo", "grid", "rouille", "braise", "encre", "creme", "dim", "line"];

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  // app.json の userInterfaceStyle を固定しているため、OS の明暗には追従させない
  darkMode: "class",
  theme: {
    extend: {
      colors: Object.fromEntries(tokens.map((t) => [t, `rgb(var(--${t}) / <alpha-value>)`])),
      fontFamily: {
        pixel: ["Jacquard12_400Regular"],
        dot: ["DotGothic16_400Regular"],
      },
    },
  },
  plugins: [],
};
