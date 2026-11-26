import type { NDKSessionStorageAdapter } from "@nostr-dev-kit/react";

import { toast } from "@/components/overlay/Toast";
import { atRest } from "@/lib/atRestKeyStore";
import { desktop } from "@/lib/desktop";
import { createSealedKv, localStorageBacking } from "@/lib/sealedKv";
import { t } from "@/i18n";

// ログインの記録（NDK のセッション：公開鍵と、署名者を作り直すための記録）。
// - ブラウザの Web 版：localStorage に、暗号化して置く（lib/atRest.ts。鍵は取り出せない形で IndexedDB に置く）。
//   リモート署名（NIP-46）の「この端末の鍵」（署名アプリに許してもらった鍵）と接続の secret も入るので、平文では置かない。
//   前の版が平文で置いた記録は、起動のときに読んで暗号化して置き直す。
//   守れるのは、プロフィールのフォルダ・バックアップの写し・localStorage を読む拡張機能。このページの中で動くスクリプトからは守れない
//   （秘密鍵そのもの（nsec）は置かない。置くのはパスワードで暗号化した ncryptsec だけ）
// - Mac アプリ：キーチェーンで暗号化して置く（desktop/main.js の session:op）。前の版が localStorage に置いた記録は、読んだときに移す。
//   キーチェーンが使えないときも、平文の localStorage には置かない（上の暗号化した置き場に置いて、知らせる）
// NDK の置き場は同期（getItem がすぐ返す）なので、起動のときに sessionStorageReady を待ってから読む（app/_layout.tsx）

/** NDK が使う名前（ndk-saved-sessions・ndk-active-pubkey） */
const owns = (key: string) => key.startsWith("ndk-");

let warned = false;
function warnNotSaved() {
  if (warned) return;
  warned = true;
  toast(t("ログインの記録を暗号化して保存できませんでした。このタブを閉じると、もう一度ログインが要ります"), "error", { ms: 12_000 });
}

const sealed = createSealedKv(atRest, localStorageBacking(), owns, { onWriteError: warnNotSaved });

/** 開くのをこれだけ待つ（IndexedDB が返事をしないと、起動の画面のまま進まなかった） */
const READY_TIMEOUT_MS = 5000;

function warnDetached() {
  toast(t("ログインの記録を読めませんでした（ブラウザの保存場所が返事をしません）。このタブでのログインの変更は保存しません"), "error", { ms: 12_000 });
}

/**
 * 暗号化した記録を開き終えたら解ける。これより前の getItem は何もないものとして返る。
 * 5 秒で開き終わらなければ先に進む。そのときは置き場から切り離し、このタブの書き込みはメモリーの中だけにする
 * （読めていない記録を、空の記録で上書き・消さない。平文でも書かない）
 */
export const sessionStorageReady: Promise<void> = Promise.race([
  sealed.load().catch(() => {}),
  new Promise<void>((resolve) =>
    setTimeout(() => {
      if (!sealed.loaded) {
        sealed.detach();
        warnDetached();
      }
      resolve();
    }, READY_TIMEOUT_MS),
  ),
]);

// ほかのタブがログイン・ログアウトしたら、その記録を読み直す（古い記録で上書きしないように）
if (typeof globalThis.addEventListener === "function") {
  globalThis.addEventListener("storage", (e: StorageEvent) => {
    if (e.storageArea && e.storageArea !== globalThis.localStorage) return;
    void sealed.reload(e.key);
  });
}

const local: NDKSessionStorageAdapter = {
  getItem: (key) => sealed.getItem(key),
  setItem: (key, value) => sealed.setItem(key, value),
  deleteItem: (key) => sealed.deleteItem(key),
};

let keychainWarned = false;
function warnKeychain() {
  if (keychainWarned) return;
  keychainWarned = true;
  toast(t("キーチェーンが使えないため、ログインの記録はこのアプリの中で暗号化して保存しました"), "error", { ms: 12_000 });
}

/** Mac アプリ：キーチェーンで暗号化した置き場。使えなければ、暗号化した localStorage（平文では置かない） */
const desktopStorage: NDKSessionStorageAdapter = {
  getItem(key) {
    const s = desktop()?.session;
    const res = s?.get(key);
    if (!s || !res?.ok) return local.getItem(key);
    if (res.value !== null) return res.value;
    // 前の版が localStorage に置いた記録を移す
    const old = local.getItem(key);
    if (old !== null && s.set(key, old).ok) local.deleteItem(key);
    return old;
  },
  setItem(key, value) {
    const s = desktop()?.session;
    if (s?.set(key, value).ok) {
      local.deleteItem(key);
      return;
    }
    warnKeychain();
    local.setItem(key, value);
  },
  deleteItem(key) {
    desktop()?.session?.remove(key);
    local.deleteItem(key);
  },
};

export const sessionStorage: NDKSessionStorageAdapter = desktop()?.session ? desktopStorage : local;
