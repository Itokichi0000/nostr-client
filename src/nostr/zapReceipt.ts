// Zap の受領（kind 9735）を読む。だれでも「X から 100 万 sats」と書いた受領を作れるので、
// 中の Zap リクエスト（kind 9734）の署名と、宛先・金額が受領と合っているかを確かめてから信じる
import { zapInvoiceFromEvent, type NDKEvent } from "@nostr-dev-kit/ndk";
import { verifyEvent, type Event as NostrEvent } from "nostr-tools/pure";

export type ZapInfo = {
  /** 送った人（Zap リクエストの署名者） */
  sender: string;
  sats: number;
  comment?: string;
  /** Zap された投稿 */
  eventId?: string;
  /** 中の Zap リクエストの id（同じリクエストを包み直した受領を 2 回数えないため） */
  requestId: string;
  /** 名前を出さない Zap（リクエストに ["anon"]。sender は使い捨ての鍵で、送った人ではない） */
  anon: boolean;
};

const HEX64 = /^[0-9a-f]{64}$/;
/** これより大きい額はおかしい（2,100 万 BTC） */
const MAX_SATS = 21e14;

/**
 * 受領を確かめて、送った人と額を返す。おかしければ null：
 * - description が署名の正しい kind 9734 でない
 * - リクエストの宛先（p・e）が受領のものと違う
 * - 請求書（bolt11）に額がない（額は請求書だけを信じる。リクエストの amount は送る人が好きに書ける）
 * - リクエストの amount と、請求書の額が違う（amount があるとき）
 * 受領を書いた人（LNURL の提供者）の鍵は、ここでは確かめない（自分宛ての通知は zapProvider.ts で確かめる）
 */
export function readZapReceipt(event: NDKEvent): ZapInfo | null {
  let request: NostrEvent;
  try {
    request = JSON.parse(event.tagValue("description") ?? "") as NostrEvent;
  } catch {
    return null;
  }
  if (!request || typeof request !== "object" || request.kind !== 9734) return null;
  if (typeof request.pubkey !== "string" || !HEX64.test(request.pubkey) || !Array.isArray(request.tags)) return null;
  try {
    if (!verifyEvent(request)) return null;
  } catch {
    return null;
  }
  const tagOf = (tags: string[][], name: string) => tags.find((t) => t[0] === name && typeof t[1] === "string")?.[1];
  const reqP = tagOf(request.tags, "p");
  const recP = event.tagValue("p");
  if (!reqP || reqP !== recP) return null;
  const reqE = tagOf(request.tags, "e");
  const recE = event.tagValue("e");
  if ((reqE || recE) && reqE !== recE) return null;

  const invoice = zapInvoiceFromEvent(event);
  const fromInvoice = invoice?.amount ? Math.floor(invoice.amount / 1000) : 0;
  const amountTag = Number(tagOf(request.tags, "amount") ?? 0);
  const fromRequest = Number.isFinite(amountTag) && amountTag > 0 ? Math.floor(amountTag / 1000) : 0;
  if (!fromInvoice) return null;
  if (fromRequest && fromInvoice !== fromRequest) return null;
  const sats = fromInvoice;
  if (!Number.isFinite(sats) || sats <= 0 || sats > MAX_SATS) return null;
  return {
    sender: request.pubkey,
    sats,
    comment: typeof request.content === "string" && request.content.trim() ? request.content.trim() : undefined,
    eventId: recE,
    requestId: request.id,
    anon: request.tags.some((t) => Array.isArray(t) && t[0] === "anon"),
  };
}
