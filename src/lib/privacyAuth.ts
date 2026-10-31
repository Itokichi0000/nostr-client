// プライバシーロックの本人の確かめ（iPhone・Android）。新しいネイティブの部品は足さず、すでに使っている
// expo-secure-store の「本人の確かめが要る項目」（requireAuthentication）を読み出すことで Face ID・指紋などを出す
// （nostr/biometricSigner.ts と同じしくみ）。中身は「1」だけで、秘密のものは入れない
import * as SecureStore from "expo-secure-store";

import { trackPrompt } from "@/nostr/keyUnlock";
import { bioName, isAndroid } from "./deviceWords";

export type LockSupport = { ok: true; name: string } | { ok: false; reason: string };
export type LockReason = "app" | "dm" | "setup";

const PROBE = "noroshi.privacyLock.probe";

const PROMPT: Record<LockReason, string> = {
  app: "Noroshi を開きます",
  dm: "DM を開きます",
  setup: "プライバシーロックを使えるようにします",
};

const opts = (reason: LockReason): SecureStore.SecureStoreOptions => ({
  requireAuthentication: true,
  authenticationPrompt: PROMPT[reason],
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
});

/** この端末で使えるか */
export async function lockSupport(): Promise<LockSupport> {
  if (!SecureStore.canUseBiometricAuthentication()) {
    return {
      ok: false,
      reason: isAndroid
        ? "この端末で指紋・顔の認証が使えないため使えません（Android の設定 →「セキュリティ」で登録してください）"
        : "この iPhone で Face ID（またはパスコード）が使えないため使えません（設定 →「Face ID とパスコード」）",
    };
  }
  return { ok: true, name: bioName };
}

/** 本人を確かめる。確かめられたら true */
export async function authenticate(reason: LockReason): Promise<boolean> {
  let value: string | null;
  try {
    value = await trackPrompt(SecureStore.getItemAsync(PROBE, opts(reason)));
  } catch {
    // 断った・失敗した
    return false;
  }
  if (value === "1") return true;
  // 見つからない（Android で指紋・顔の登録を変えると読めなくなる・はじめて使う）。置き直して、もう一度確かめる
  try {
    await trackPrompt(SecureStore.setItemAsync(PROBE, "1", opts(reason)));
    value = await trackPrompt(SecureStore.getItemAsync(PROBE, opts(reason)));
  } catch {
    return false;
  }
  return value === "1";
}

/** 使いはじめ：確かめる項目を置いて、本人を確かめる */
export async function setupLock(): Promise<boolean> {
  try {
    await trackPrompt(SecureStore.setItemAsync(PROBE, "1", opts("setup")));
  } catch {
    return false;
  }
  return authenticate("setup");
}

/** やめたとき：置いた項目を消す */
export async function teardownLock(): Promise<void> {
  await SecureStore.deleteItemAsync(PROBE).catch(() => {});
}

/** 使えなくなった（Face ID・パスコードを切った）ときは、ロックを外してよいか（端末の設定を変えるには端末のパスコードが要る） */
export const unlockWhenUnsupported = true;
