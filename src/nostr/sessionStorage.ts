import type { NDKSessionStorageAdapter } from "@nostr-dev-kit/react";
import * as SecureStore from "expo-secure-store";

// ログイン情報は iOS Keychain・Android Keystore（expo-secure-store）に保存する。
// リモート署名（NIP-46）の記録には、署名アプリに許してもらった「この端末の鍵」と接続の secret が入るので、
// 秘密鍵（biometricSigner.ts）と同じく「この端末だけ・ロックを外しているあいだだけ」読める形で置く
// （NDK の NDKSessionExpoSecureStore は既定の守り方で置き、iPhone のバックアップでほかの端末に移る）。
// expo-secure-store は、すでにある項目に書き直しても守り方を変えない（中身だけ替える）ので、別の置き場（keychainService）に移す

const OPTS: SecureStore.SecureStoreOptions = {
  keychainService: "noroshi.session",
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/** 前の置き場（NDK の既定）から消したもの（開くたびに 1 回だけ試す） */
const cleaned = new Set<string>();

function dropOld(key: string) {
  if (cleaned.has(key)) return;
  cleaned.add(key);
  void SecureStore.deleteItemAsync(key).catch(() => cleaned.delete(key));
}

export const sessionStorage: NDKSessionStorageAdapter = {
  getItem(key) {
    const now = SecureStore.getItem(key, OPTS);
    if (now !== null) {
      // 移したあと、前の置き場を消せずに残っていたら消す
      dropOld(key);
      return now;
    }
    // 前の版が NDK の既定の置き場に置いた記録を移す
    const old = SecureStore.getItem(key);
    if (old === null) return null;
    try {
      SecureStore.setItem(key, old, OPTS);
      dropOld(key);
    } catch {
      // 移せなければ、前の置き場のまま使う（次に開いたときにまた試す）
    }
    return old;
  },
  setItem(key, value) {
    SecureStore.setItem(key, value, OPTS);
    dropOld(key);
  },
  deleteItem(key) {
    void SecureStore.deleteItemAsync(key, OPTS).catch(() => {});
    void SecureStore.deleteItemAsync(key).catch(() => {});
  },
};

/** Web 版は、暗号化した記録を開き終えるまで待つ（sessionStorage.web.ts）。iPhone・Android はすぐ読めるので待たない */
export const sessionStorageReady: Promise<void> = Promise.resolve();
