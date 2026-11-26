// Zap の受領（kind 9735）が、受け取った人の Lightning アドレスのサーバーが書いたものか。
// 受領はだれでも作れる（中の Zap リクエストは自分で署名すればよく、請求書の額も好きに書ける）ので、
// 通知・花火・投稿の Zap の額に使う前に、受領を書いた人が受け取った人の LNURL の nostrPubkey と同じかを確かめる（NIP-57 Appendix F）。
// 受け取った人の Lightning アドレスは、署名を確かめたいちばん新しい kind 0 から読む（verifiedProfile.ts）。前は NDK の
// fetchProfile（端末のキャッシュの profiles 表・確かめていない fetchEvent）から読み、偽の自分のプロフィール
// （lud16 を偽のサーバーに差し替えたもの）が 1 つ届くと、そのサーバーが書いた偽の受領を本物として通していた。
//
// 確かめられないとき（サーバーに聞けない・古い形の lud06 が読めない）は通さない（2026-11-27）。前は「通す」で、
// サーバーが落ちている・Web で CORS に断られた人には、だれでも書ける偽の受領で、好きな額の Zap を出させられた。
// 聞けなかったものは覚えないので、次に届いた受領でまた聞く
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { verified } from "./sigQueue";
import { newestVerifiedProfile } from "./verifiedProfile";
import { zapProviderPubkey, zapProviderPubkeyOfLud06 } from "./wallet";

const TTL_MS = 30 * 60_000;
const MAX_CACHE = 2000;
const cache = new Map<string, { at: number; value: Promise<string | null | undefined> }>();
const HEX64 = /^[0-9a-f]{64}$/;

/** owner の Zap のサーバーの鍵。Zap を受け取れない人は null、聞けなかったときは undefined */
export function zapProviderOf(owner: string): Promise<string | null | undefined> {
  const hit = cache.get(owner);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = newestVerifiedProfile(owner)
    .then((found) => {
      const p = found?.profile;
      const lud16 = typeof p?.lud16 === "string" ? p.lud16.trim() : "";
      if (lud16) return zapProviderPubkey(lud16);
      // 古い形（lud06）だけの人は、LNURL の bech32 を URL に戻して聞く
      const lud06 = typeof p?.lud06 === "string" ? p.lud06.trim() : "";
      return lud06 ? zapProviderPubkeyOfLud06(lud06) : null;
    })
    .catch(() => undefined);
  cache.set(owner, { at: Date.now(), value });
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string);
  // 読めなかったときは、次に届いたときにまた聞く
  void value.then((v) => {
    if (v === undefined && cache.get(owner)?.value === value) cache.delete(owner);
  });
  return value;
}

/**
 * 受領を書いた人（receiptSigner）が owner の Zap のサーバーか。
 * Lightning アドレスがない・Zap に対応していない人への受領は偽物。サーバーに聞けなかったときも、確かめられないので通さない
 */
export async function isOwnZapProvider(owner: string, receiptSigner: string): Promise<boolean> {
  const provider = await zapProviderOf(owner);
  return typeof provider === "string" && provider === receiptSigner;
}

/**
 * 受領そのものを信じてよいか：受領の署名が本物で（verified）、書いたのが受け取った人（p タグ）の Zap のサーバーか。
 * 中の Zap リクエストの署名・宛先・額は readZapReceipt / checkZapRequest が見る。
 * soon：署名の確かめを先に回す列で（数を数えるだけのところは false）
 */
export async function isGenuineZapReceipt(receipt: NDKEvent, soon = false): Promise<boolean> {
  const recipient = receipt.tagValue("p");
  if (!recipient || !HEX64.test(recipient) || !HEX64.test(receipt.pubkey ?? "")) return false;
  if (!(await verified(receipt, soon))) return false;
  return isOwnZapProvider(recipient, receipt.pubkey);
}

export function forgetZapProviders() {
  cache.clear();
}
