// Marmot（marmot-ts）を iPhone・Android で動かす準備（足りないものを足し、WebCrypto を使わない暗号の部品を渡す）
import structuredClone from "@ungap/structured-clone";
// 入口（index.js）ではなく中身を直に読む（入口は古い iOS 向けの直しまで読み込む）
import { URL, URLSearchParams } from "react-native-url-polyfill/js/URL";

import type { MarmotRuntime } from "./runtime";
import { installMarmotGlobals } from "./nativeGlobals";

export async function prepareMarmotRuntime(): Promise<MarmotRuntime> {
  installMarmotGlobals(globalThis as unknown as Record<string, unknown>, { URL, URLSearchParams, structuredClone });
  // 足したあとで読む（marmot-ts は読み込むときに URL などを見ることがある）
  const { hermesCryptoProvider, routeDefaultCryptoToHermes } = await import("./cryptoNative");
  routeDefaultCryptoToHermes();
  return { cryptoProvider: hermesCryptoProvider };
}
