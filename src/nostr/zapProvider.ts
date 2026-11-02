// 自分宛ての Zap の受領（kind 9735）が、自分の Lightning アドレスのサーバーが書いたものか。
// 受領はだれでも作れる（中の Zap リクエストは自分で署名すればよく、請求書の額も好きに書ける）ので、
// 通知と花火に出す前に、受領を書いた人が自分の LNURL の nostrPubkey と同じかを確かめる（NIP-57 Appendix F）。
// 自分の Lightning アドレスは、署名を確かめたいちばん新しい kind 0 から読む（verifiedProfile.ts）。前は NDK の
// fetchProfile（端末のキャッシュの profiles 表・確かめていない fetchEvent）から読み、偽の自分のプロフィール
// （lud16 を偽のサーバーに差し替えたもの）が 1 つ届くと、そのサーバーが書いた偽の受領を本物として通していた
import { newestVerifiedProfile } from "./verifiedProfile";
import { zapProviderPubkey } from "./wallet";

const TTL_MS = 30 * 60_000;
const cache = new Map<string, { at: number; value: Promise<string | null | undefined> }>();

function providerOf(owner: string): Promise<string | null | undefined> {
  const hit = cache.get(owner);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = newestVerifiedProfile(owner)
    .then((found) => {
      const p = found?.profile;
      const lud16 = typeof p?.lud16 === "string" ? p.lud16.trim() : "";
      // lud16 がなく、古い形（lud06）だけの人は確かめられない（読めないものとして通す）
      if (!lud16) return typeof p?.lud06 === "string" && p.lud06 ? undefined : null;
      return zapProviderPubkey(lud16);
    })
    .catch(() => undefined);
  cache.set(owner, { at: Date.now(), value });
  // 読めなかったときは、次に届いたときにまた聞く
  void value.then((v) => {
    if (v === undefined) cache.delete(owner);
  });
  return value;
}

/**
 * 受領を書いた人（receiptSigner）が owner の Zap のサーバーか。
 * Lightning アドレスがない・Zap に対応していない人への受領は偽物。サーバーに聞けなかったときは通す
 * （本物の Zap を落とさないため。偽物は中のリクエストの署名と請求書の額で、ほかの確かめも受けている）
 */
export async function isOwnZapProvider(owner: string, receiptSigner: string): Promise<boolean> {
  const provider = await providerOf(owner);
  if (provider === undefined) return true;
  return provider === receiptSigner;
}

export function forgetZapProviders() {
  cache.clear();
}
