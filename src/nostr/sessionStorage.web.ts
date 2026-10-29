import { NDKSessionLocalStorage, type NDKSessionStorageAdapter } from "@nostr-dev-kit/react";

import { desktop } from "@/lib/desktop";

// ログインの記録（NDK のセッション：公開鍵と、署名者を作り直すための記録）。
// - ブラウザの Web 版：localStorage。リモート署名（NIP-46）の「この端末の鍵」（署名アプリに許してもらった鍵）と接続の secret も入る。
//   ブラウザの中では、ほかに守れる置き場がない（秘密鍵そのもの（nsec）は置かない。置くのはパスワードで暗号化した ncryptsec だけ）
// - Mac アプリ：キーチェーンで暗号化して置く（desktop/main.js の session:op）。前の版が localStorage に置いた記録は、読んだときに移す

const local = new NDKSessionLocalStorage();

/** Mac アプリ：キーチェーンで暗号化した置き場。使えなければ localStorage */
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
    if (s?.set(key, value).ok) local.deleteItem(key);
    else local.setItem(key, value);
  },
  deleteItem(key) {
    desktop()?.session?.remove(key);
    local.deleteItem(key);
  },
};

export const sessionStorage: NDKSessionStorageAdapter = desktop()?.session ? desktopStorage : local;
