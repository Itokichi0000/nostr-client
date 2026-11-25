// Zap の受領（kind 9735）を読む。だれでも「X から 100 万 sats」と書いた受領を作れるので、
// 中の Zap リクエスト（kind 9734）の署名と、宛先・金額が受領と合っているかを確かめてから信じる
import { zapInvoiceFromEvent, type NDKEvent } from "@nostr-dev-kit/ndk";
import { getEventHash, verifyEvent, type Event as NostrEvent } from "nostr-tools/pure";

import { onMemoryPressure } from "@/lib/memoryTrim";

import { verifyRawInSlices } from "./sigQueue";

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
 * 確かめた Zap リクエストの署名（id と署名の組 → 正しいか）。同じ受領は、いくつものリレー・購読・画面から何度も読まれる
 * （反応した人の一覧は、反応が届くたびに全部を読み直す）。署名の確かめ（schnorr）は iPhone の Hermes では重いので、
 * 同じ id と署名の組は 2 回確かめない。id は毎回中身から計算し直して比べる（中身を変えて、前に確かめた id と署名を付けたものを通さない。
 * sigQueue.ts の known と同じ考え）
 */
const MAX_CHECKED = 4000;
const checkedSigs = new Map<string, boolean>();

onMemoryPressure((level) => {
  if (level === "hard") checkedSigs.clear();
});

/** description を読み、形が正しく、中身から計算した id が合う kind 9734 ならそれを返す（署名はまだ見ていない） */
function parseRequestShape(description: string): NostrEvent | null {
  let request: NostrEvent;
  try {
    request = JSON.parse(description) as NostrEvent;
  } catch {
    return null;
  }
  if (!request || typeof request !== "object" || request.kind !== 9734) return null;
  if (typeof request.pubkey !== "string" || !HEX64.test(request.pubkey) || !Array.isArray(request.tags)) return null;
  if (typeof request.id !== "string" || typeof request.sig !== "string") return null;
  try {
    // 中身から計算した id と合わなければ、署名を見るまでもなく偽物（計算は署名の確かめよりずっと軽い）
    if (getEventHash(request) !== request.id) return null;
  } catch {
    return null;
  }
  // 前に偽物とわかった署名
  if (checkedSigs.get(sigKey(request)) === false) return null;
  return request;
}

const sigKey = (request: NostrEvent) => `${request.id}:${request.sig}`;
function rememberSig(key: string, ok: boolean) {
  checkedSigs.set(key, ok);
  if (checkedSigs.size > MAX_CHECKED) checkedSigs.delete(checkedSigs.keys().next().value as string);
}

/** description を読み、署名の正しい kind 9734 ならそれを返す（署名をその場で確かめる） */
function parseRequest(description: string): NostrEvent | null {
  const request = parseRequestShape(description);
  if (!request) return null;
  try {
    const key = sigKey(request);
    let ok = checkedSigs.get(key);
    if (ok === undefined) {
      ok = verifyEvent(request);
      rememberSig(key, ok);
    }
    return ok ? request : null;
  } catch {
    return null;
  }
}

/**
 * 受領を確かめて、送った人と額を返す。おかしければ null：
 * - description が署名の正しい kind 9734 でない
 * - リクエストの宛先（p・e）が受領のものと違う
 * - 請求書（bolt11）に額がない（額は請求書だけを信じる。リクエストの amount は送る人が好きに書ける）
 * - リクエストの amount と、請求書の額が違う（amount があるとき）
 * 受領を書いた人（LNURL の提供者）の鍵は、ここでは確かめない（自分宛ての通知は zapProvider.ts で確かめる）
 */
export function readZapReceipt(event: NDKEvent): ZapInfo | null {
  const request = parseRequest(event.tagValue("description") ?? "");
  return request ? infoOf(event, request) : null;
}

/**
 * readZapReceipt の、署名の確かめをその場でしない版。中の Zap リクエストの署名は checkZapRequest で確かめてから使う。
 * 通知のように受領がまとめて何百と届くところで使う（iPhone の Hermes では 1 件 15ms ほどかかり、
 * その場で確かめると、フォローの多い人の通知を読み込むあいだ JS が数秒止まっていた。2026-11-26）
 */
export function previewZapReceipt(event: NDKEvent): { info: ZapInfo; request: NostrEvent } | null {
  const request = parseRequestShape(event.tagValue("description") ?? "");
  const info = request ? infoOf(event, request) : null;
  return request && info ? { info, request } : null;
}

/** previewZapReceipt が返した Zap リクエストの署名を、署名の確かめの列（sigQueue.ts）で確かめる。soon：先に回す列で */
export async function checkZapRequest(request: NostrEvent, soon = false): Promise<boolean> {
  const key = sigKey(request);
  const known = checkedSigs.get(key);
  if (known !== undefined) return known;
  const ok = await verifyRawInSlices(request, soon);
  rememberSig(key, ok);
  return ok;
}

function infoOf(event: NDKEvent, request: NostrEvent): ZapInfo | null {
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
