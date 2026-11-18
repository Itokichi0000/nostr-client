// 署名（遊び機能 signature）：置いた署名の絵の URL を、アカウントごとに端末に覚える。リレーには出さない
// （投稿に付くのは、ふつうの画像の URL と imeta だけ。lib/signatureText.ts）。
// ログアウト・アカウントを外すときに消す（nostr/forgetAccount.ts）。置いた絵そのものは、置き場所（Blossom）に残る
import { useSyncExternalStore } from "react";

import { kv } from "./kv";
import { isMediaUrl } from "./mediaUrl";
import { cleanSignature, type Signature } from "./signatureText";

const keyOf = (pubkey: string) => `noroshi.signature.${pubkey}`;

// 投稿画面は打つたびに読むので、端末の保存（同期で重い）は 1 回だけ読んで覚える
const cache = new Map<string, Signature | null>();
const listeners = new Set<() => void>();
const notify = () => {
  for (const fn of [...listeners]) fn();
};

/** そのアカウントの署名（なければ null）。URL は https だけ（開発のテスト用リレーのときだけ、このパソコンの http も） */
export function signatureOf(pubkey: string | null | undefined): Signature | null {
  if (!pubkey) return null;
  const hit = cache.get(pubkey);
  if (hit !== undefined) return hit;
  let sig: Signature | null = null;
  try {
    const raw = kv.getItem(keyOf(pubkey));
    sig = raw ? cleanSignature(JSON.parse(raw)) : null;
  } catch {
    sig = null;
  }
  if (sig && !isMediaUrl(sig.url)) sig = null;
  cache.set(pubkey, sig);
  return sig;
}

export function saveSignature(pubkey: string, sig: Signature) {
  const clean = cleanSignature(sig);
  if (!clean || !isMediaUrl(clean.url)) return;
  try {
    kv.setItem(keyOf(pubkey), JSON.stringify(clean));
  } catch {
    // 端末に残せなくても、このあいだは使える
  }
  cache.set(pubkey, clean);
  notify();
}

/** 署名を外す（ログアウト・アカウントを外すときも） */
export function forgetSignature(pubkey: string) {
  try {
    kv.removeItem(keyOf(pubkey));
  } catch {
    // 消せなくても困らない
  }
  cache.set(pubkey, null);
  notify();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** そのアカウントの署名（画面の部品から。置く・外すと描き直す） */
export function useSignature(pubkey: string | null | undefined): Signature | null {
  return useSyncExternalStore(
    subscribe,
    () => signatureOf(pubkey),
    () => signatureOf(pubkey),
  );
}
