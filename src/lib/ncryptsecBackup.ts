// Web 版：パスワードで暗号化して保存した鍵（NIP-49 ncryptsec）の写しを、ログインの記録とは別に置く。
// ログインの記録（NDK のセッション）は、さらに暗号化して置く（sealedKv.ts。鍵は IndexedDB）。IndexedDB だけが消えると
// （ブラウザが容量のために消した、など）記録が開けなくなり、中の ncryptsec（ただ 1 つの写し）ごと使えなくなっていた。
// ncryptsec はもうパスワードで暗号化してあるので、その写しをそのまま localStorage に置き、ログインの画面から使えるようにする。
// ログアウトしたら消す（forgetNcryptsec。biometricSigner.web.ts の forget）
const PREFIX = "noroshi-ncryptsec:";

/**
 * パスワードで暗号化する（encrypt に scrypt の重さ logn を渡す）。2^18 は 256MB ほどのメモリーを使い、スマートフォンの
 * ブラウザでは取れずに失敗することがあるので、そのときは fallback の重さで作り直す。開くときは ncryptsec の中に書いてある
 * 重さで開く（NIP-49）ので、どちらで作っても同じように開ける
 */
export function encryptWithFallback(encrypt: (logn: number) => string, logn: number, fallback: number): string {
  try {
    return encrypt(logn);
  } catch {
    return encrypt(fallback);
  }
}
const HEX64 = /^[0-9a-f]{64}$/;
const NCRYPTSEC = /^ncryptsec1[02-9ac-hj-np-z]{80,600}$/;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
const storage = (): Store | undefined => {
  try {
    return (globalThis as { localStorage?: Store }).localStorage;
  } catch {
    return undefined;
  }
};

export function rememberNcryptsec(pubkey: string, ncryptsec: string, s: Store | undefined = storage()) {
  if (!s || !HEX64.test(pubkey) || !NCRYPTSEC.test(ncryptsec)) return;
  try {
    s.setItem(PREFIX + pubkey, ncryptsec);
  } catch {
    // 容量が足りないときは置かない（ログインの記録の中の写しはある）
  }
}

export function forgetNcryptsec(pubkey: string, s: Store | undefined = storage()) {
  try {
    s?.removeItem(PREFIX + pubkey);
  } catch {
    // 消せなくても続ける
  }
}

/** 置いてある写し（公開鍵と ncryptsec）。形の違うものは出さない */
export function savedNcryptsecs(s: Store | undefined = storage()): { pubkey: string; ncryptsec: string }[] {
  if (!s) return [];
  const out: { pubkey: string; ncryptsec: string }[] = [];
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      const pubkey = k.slice(PREFIX.length);
      const ncryptsec = s.getItem(k) ?? "";
      if (HEX64.test(pubkey) && NCRYPTSEC.test(ncryptsec)) out.push({ pubkey, ncryptsec });
    }
  } catch {
    return out;
  }
  return out;
}
