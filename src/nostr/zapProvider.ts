// Zap の受領（kind 9735）が、受け取った人の Lightning アドレスのサーバーが書いたものか。
// 受領はだれでも作れる（中の Zap リクエストは自分で署名すればよく、請求書の額も好きに書ける）ので、
// 通知・花火・投稿の Zap の額に使う前に、受領を書いた人が受け取った人の LNURL の nostrPubkey と同じかを確かめる（NIP-57 Appendix F）。
// 受け取った人の Lightning アドレスは、署名を確かめたいちばん新しい kind 0 から読む（verifiedProfile.ts）。前は NDK の
// fetchProfile（端末のキャッシュの profiles 表・確かめていない fetchEvent）から読み、偽の自分のプロフィール
// （lud16 を偽のサーバーに差し替えたもの）が 1 つ届くと、そのサーバーが書いた偽の受領を本物として通していた。
//
// 確かめられないとき（サーバーに聞けない・古い形の lud06 が読めない）は通さない（2026-11-27）。前は「通す」で、
// サーバーが落ちている・Web で CORS に断られた人には、だれでも書ける偽の受領で、好きな額の Zap を出させられた。
// 聞けなかったものは 3 分だけ覚える（前は覚えず、届いた受領ごとに相手のサーバーに聞き直していた）。
//
// サーバーに聞くと、見ている人の IP がそのサーバーにわかる。設定の「リンクのプレビュー」がオフのときは、自分のもの
// （自分の Lightning アドレスのサーバー）のほかは聞かない（receivedZaps.ts・10-69 章と同じ）。聞かないものは「確かめられない」
//
// 投稿の Zap の数に足すときは、受け取った人（p タグ）が投稿の作者か zap タグの人かも確かめる（zapRecipients.ts。2026-11-27）
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { usePrefs } from "@/lib/prefs";
import { useAccount } from "./account";
import { verified } from "./sigQueue";
import { providerVerdict, recipientAllowed, type ZapVerdict } from "./zapRecipients";
import { newestVerifiedProfile } from "./verifiedProfile";
import { zapProviderPubkey, zapProviderPubkeyOfLud06 } from "./wallet";

const TTL_MS = 30 * 60_000;
/** 聞けなかった答え（undefined）を覚えておく時間 */
const MISS_TTL_MS = 3 * 60_000;
const MAX_CACHE = 2000;
const cache = new Map<string, { at: number; value: Promise<string | null | undefined>; miss?: boolean }>();
const HEX64 = /^[0-9a-f]{64}$/;

/** owner の Zap のサーバーの鍵。Zap を受け取れない人は null、聞けなかったときは undefined */
export function zapProviderOf(owner: string): Promise<string | null | undefined> {
  // 「リンクのプレビュー」がオフなら、自分のほかは聞かない（IP を知らせない）
  if (!usePrefs.getState().linkPreviews && owner !== useAccount.getState().pubkey) return Promise.resolve(undefined);
  const hit = cache.get(owner);
  if (hit && Date.now() - hit.at < (hit.miss ? MISS_TTL_MS : TTL_MS)) return hit.value;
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
  // 読めなかったときは、少しだけ覚えて（届いた受領ごとに聞き直さない）、そのあとでまた聞く
  void value.then((v) => {
    const held = cache.get(owner);
    if (v === undefined && held?.value === value) held.miss = true;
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
 * 投稿の Zap の受領を数えてよいか。recipients はその投稿の Zap を受け取れる人（zapRecipientsOf：作者と zap タグの人）。
 * - 受け取った人（p タグ）が recipients にいなければ偽物（ほかの人の投稿に、自分宛ての受領で額を足させない）
 * - 受領の署名が本物で（verified）、書いたのが受け取った人の Zap のサーバーなら ok
 * - サーバーに聞けない・聞かない設定・作者がまだわからない（recipients が null）ときは unknown（数に足さない）
 * 中の Zap リクエストの署名・宛先・額は readZapReceipt / checkZapRequest が見る。
 * soon：署名の確かめを先に回す列で（数を数えるだけのところは false）
 */
export async function zapReceiptVerdict(receipt: NDKEvent, recipients: readonly string[] | null, soon = false): Promise<ZapVerdict> {
  const recipient = receipt.tagValue("p");
  if (!recipient || !HEX64.test(recipient) || !HEX64.test(receipt.pubkey ?? "")) return "bad";
  if (recipients && !recipientAllowed(recipient, recipients)) return "bad";
  if (!(await verified(receipt, soon))) return "bad";
  if (!recipients) return "unknown";
  return providerVerdict(await zapProviderOf(recipient), receipt.pubkey);
}

/** zapReceiptVerdict が ok か */
export async function isGenuineZapReceipt(receipt: NDKEvent, recipients: readonly string[], soon = false): Promise<boolean> {
  return (await zapReceiptVerdict(receipt, recipients, soon)) === "ok";
}

export function forgetZapProviders() {
  cache.clear();
}
