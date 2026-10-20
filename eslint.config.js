const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", "node_modules/*", "server/*"],
  },
  // 開発用のスクリプト（Node で動かす。playwright-core などはアプリの依存に入れていない）
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: { Buffer: "readonly", process: "readonly", console: "readonly" } },
    rules: { "import/no-unresolved": "off" },
  },
]);
