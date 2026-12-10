// 翻訳サーバーの API キー（LibreTranslate・DeepL）。置くのは secrets だけ：iPhone・Android は Keychain・Keystore
// （expo-secure-store、この端末だけ・ロック中は読めない）、Web 版・Mac アプリはメモリだけ（開き直すと消える。保存しない）。
// kv・AsyncStorage・記録には書かない。最後のアカウントのログアウトで forgetTranslateSettings が消す（forgetAccount.ts）
import { create } from "zustand";

import { secrets } from "./secrets";
import { TRANSLATE_DEFAULTS, useTranslatePrefs } from "./translatePrefs";

export type TranslateKeyKind = "libre" | "deepl";

const STORE_KEY: Record<TranslateKeyKind, string> = {
  libre: "noroshi.translate.key.libre",
  deepl: "noroshi.translate.key.deepl",
};

/** 読んだ値（メモリの写し）。undefined はまだ読んでいない */
const cache: Partial<Record<TranslateKeyKind, string | null>> = {};

/** 画面に出すための「キーがあるか」だけ（値そのものは画面の置き場に入れない） */
export const useTranslateKeys = create<{ libre: boolean; deepl: boolean }>()(() => ({ libre: false, deepl: false }));

/** API キーを読む（なければ null）。Keychain が読めないとき（ロック中など）も null */
export async function getTranslateKey(kind: TranslateKeyKind): Promise<string | null> {
  if (cache[kind] !== undefined) return cache[kind] ?? null;
  let v: string | null = null;
  try {
    v = await secrets.get(STORE_KEY[kind]);
  } catch {
    return null;
  }
  cache[kind] = v || null;
  useTranslateKeys.setState({ [kind]: !!v });
  return v || null;
}

/** 設定の画面を開いたときに「キーがあるか」を読む */
export function loadTranslateKeys() {
  void getTranslateKey("libre");
  void getTranslateKey("deepl");
}

/** API キーを置く・消す（null）。置けなかったら投げる */
export async function setTranslateKey(kind: TranslateKeyKind, value: string | null): Promise<void> {
  const v = value?.trim() || null;
  if (v) await secrets.set(STORE_KEY[kind], v);
  else await secrets.remove(STORE_KEY[kind]).catch(() => {});
  cache[kind] = v;
  useTranslateKeys.setState({ [kind]: !!v });
}

/** 最後のアカウントのログアウト：API キーを消し、翻訳のしかたを初めの値（端末の中）に戻す */
export async function forgetTranslateSettings(): Promise<void> {
  await Promise.all((Object.keys(STORE_KEY) as TranslateKeyKind[]).map((k) => setTranslateKey(k, null).catch(() => {})));
  useTranslatePrefs.setState({
    backend: TRANSLATE_DEFAULTS.backend,
    libreUrl: TRANSLATE_DEFAULTS.libreUrl,
    deeplPlan: TRANSLATE_DEFAULTS.deeplPlan,
    autoServer: TRANSLATE_DEFAULTS.autoServer,
  });
}
