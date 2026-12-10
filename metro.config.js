const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

// Web 版：NDK が使うイベントの部品（tseep）は、ふだんは new Function / eval で関数を組み立てる。
// 公開している Web 版は CSP（vercel.json）で eval を禁じているので、そこで止まって画面がエラーになっていた。
// tseep に同梱の、eval を使わない版（ee-safe）を Web 版だけで使う（iPhone 版は CSP がないので、速い方のまま）。
// ee-safe は配っている途中で聞き手が外れると止まる（v[l] is not a function）ので、emit を直したもの（src/lib/shims/tseep-safe.js）を通す
const TSEEP_SAFE = path.join(__dirname, "src/lib/shims/tseep-safe.js");
// expo-router が使う decode-uri-component 0.2.2 は、壊れた %XX の多い URL で画面が固まる（GHSA-vcc3-ghjq-m6fr）。
// 直った版は require できないので、同じ働きのもの（src/lib/shims/decode-uri-component.js）に差し替える
const DECODE_URI_SAFE = path.join(__dirname, "src/lib/shims/decode-uri-component.js");
// 音声ルーム（MoQ）：WebCodecs がないブラウザのための libav.js（wasm）の道は使わない（src/lib/shims/moq-no-libav.js）
const MOQ_NO_LIBAV = path.join(__dirname, "src/lib/shims/moq-no-libav.js");
const MOQ_LIBAV_CHUNK = /^\.\/(libav-opus-af|main)-[A-Za-z0-9_-]+\.js$/;
// iPhone・Android：expo-image を Tor の関所に通す（src/lib/shims/expo-image-tor.tsx。そこからの import だけは本物の expo-image へ）
const EXPO_IMAGE_TOR = path.join(__dirname, "src/lib/shims/expo-image-tor.tsx");
const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === "web" && moduleName === "tseep") return { type: "sourceFile", filePath: TSEEP_SAFE };
  if (MOQ_LIBAV_CHUNK.test(moduleName) && /[\\/]node_modules[\\/]@moq[\\/]/.test(context.originModulePath)) return { type: "sourceFile", filePath: MOQ_NO_LIBAV };
  if (platform !== "web" && moduleName === "expo-image" && context.originModulePath !== EXPO_IMAGE_TOR) return { type: "sourceFile", filePath: EXPO_IMAGE_TOR };
  if (moduleName === "decode-uri-component") return { type: "sourceFile", filePath: DECODE_URI_SAFE };
  return resolveRequest ? resolveRequest(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
};

module.exports = withNativeWind(config, { input: "./src/global.css" });
