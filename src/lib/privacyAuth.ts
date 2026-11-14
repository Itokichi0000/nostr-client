// プライバシーロックの本人の確かめ（iPhone・Android）。新しいネイティブの部品は足さず、すでに使っている
// expo-secure-store の「本人の確かめが要る項目」（requireAuthentication）を読み出すことで Face ID・指紋などを出す
// （nostr/biometricSigner.ts と同じしくみ）。中身は「1」だけで、秘密のものは入れない
import * as SecureStore from "expo-secure-store";

import { trackPrompt } from "@/nostr/keyUnlock";
import { bioName, isAndroid } from "./deviceWords";
import { t } from "@/i18n";

export type LockSupport = { ok: true; name: string } | { ok: false; reason: string };
export type LockReason = "app" | "dm" | "setup";

const PROBE = "noroshi.privacyLock.probe";

// 出すときに t() する
const PROMPT: Record<LockReason, string> = {
  app: "Noroshi を開きます", // i18n-ignore
  dm: "DM を開きます", // i18n-ignore
  setup: "プライバシーロックを使えるようにします", // i18n-ignore
};

const opts = (reason: LockReason): SecureStore.SecureStoreOptions => ({
  requireAuthentication: true,
  authenticationPrompt: t(PROMPT[reason]),
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
});

/** この端末で使えるか */
export async function lockSupport(): Promise<LockSupport> {
  if (!SecureStore.canUseBiometricAuthentication()) {
    return {
      ok: false,
      reason: isAndroid
        ? t("この端末で指紋・顔の認証が使えないため使えません（Android の設定 →「セキュリティ」で登録してください）")
        : t("この iPhone で Face ID（またはパスコード）が使えないため使えません（設定 →「Face ID とパスコード」）"),
    };
  }
  return { ok: true, name: t(bioName) };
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

export type ProbeResult = "ok" | "gone" | "failed";

/**
 * 端末が「Face ID・指紋は使えない」と答えたときに、置いた項目を読んでみる。
 * 失敗が続いて一時的に止まっているあいだも「使えない」になる（iPhone は Face ID を 5 回まちがえると止まる）。
 * そのあいだは読めない（投げる）ので、外さない（前は、わざと失敗させると確かめずに開いた）。
 * 項目が消えていたら（Face ID を切った・登録し直した。どちらも端末のパスコードが要る）"gone"
 */
export async function probeWhenUnsupported(reason: LockReason): Promise<ProbeResult> {
  let value: string | null;
  try {
    value = await trackPrompt(SecureStore.getItemAsync(PROBE, opts(reason)));
  } catch {
    return "failed";
  }
  if (value === "1") return "ok";
  return value === null ? "gone" : "failed";
}

/** 一時的に使えないときに出す文（出すときに t() する） */
// i18n-ignore
export const unavailableNow: string | null = isAndroid
  ? // i18n-ignore
    "いま指紋・顔の認証が使えません。しばらく待つか、端末を一度ロックして解除してから、もう一度お試しください"
  : // i18n-ignore
    "いま Face ID が使えません。続けて失敗したときは、iPhone を一度ロックしてパスコードで解除すると、また使えます（設定 → Noroshi で Face ID を切ったときは、オンに戻してください）";
