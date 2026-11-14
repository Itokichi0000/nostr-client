// Marmot（marmot-ts）を動かす準備。Web 版・Mac アプリはブラウザの WebCrypto と URL をそのまま使う
// （iPhone・Android は runtime.native.ts）
import type { CryptoProvider } from "@internet-privacy/marmot-ts/mls";
import { t } from "@/i18n";

export type MarmotRuntime = { cryptoProvider?: CryptoProvider };

export async function prepareMarmotRuntime(): Promise<MarmotRuntime> {
  // http の（localhost でない）ページでは WebCrypto が使えない
  if (!globalThis.crypto?.subtle) throw new Error(t("このブラウザでは暗号の機能（WebCrypto）が使えないので、Marmot のグループを使えません"));
  return {};
}
