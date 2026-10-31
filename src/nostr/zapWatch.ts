// ウォレットのアプリで払う Zap（wallet.ts の requestZapInvoices）が払われたかを、届いた受領（kind 9735）で知る。
// 受領はだれでも作れるので、次のすべてが合うときだけ「払われた」とする：
// - 受領の署名が正しい（verified）
// - 中の Zap リクエストが自分の作ったもの（id が同じ）で、署名・宛先・金額が合う（readZapReceipt）
// - 受領の請求書（bolt11）が、自分に渡された請求書と同じ
// - 受領を書いたのが相手の LNURL の nostrPubkey（わかっているとき）
// - 受領に preimage があれば、それが請求書の支払いの証拠になっている
// iPhone は裏にいる間に接続が切れ、NDK はつなぎ直しても購読を送り直さないので、戻ったとき・つなぎ直したときに作り直す
import { NDKRelaySet, NDKSubscriptionCacheUsage, type NDKEvent, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { AppState } from "react-native";

import { ndk } from "./ndk";
import { preimageMatches } from "./nwc";
import { onReconnect } from "./reconnect";
import { verified } from "./sigQueue";
import type { ZapInvoice } from "./wallet";
import { readZapReceipt } from "./zapReceipt";

const norm = (pr: string) => pr.trim().toLowerCase().replace(/^lightning:/, "");

/** 受領が、この請求書の支払いを知らせる本物か */
export async function receiptPays(event: NDKEvent, invoice: ZapInvoice): Promise<boolean> {
  if (event.kind !== 9735) return false;
  const bolt11 = event.tagValue("bolt11");
  if (!bolt11 || norm(bolt11) !== norm(invoice.pr)) return false;
  if (invoice.provider && event.pubkey !== invoice.provider) return false;
  const zap = readZapReceipt(event);
  if (!zap || zap.requestId !== invoice.requestId) return false;
  const preimage = event.tagValue("preimage");
  if (preimage !== undefined && !preimageMatches(invoice.pr, preimage)) return false;
  return verified(event);
}

/**
 * 請求書が払われたら onPaid（Zap のリクエストの id）を呼ぶ。止めるときは返した関数を呼ぶ。
 * 同じ請求書について onPaid は 1 回だけ
 */
export function watchZapReceipts(invoices: ZapInvoice[], onPaid: (requestId: string) => void): () => void {
  if (invoices.length === 0) return () => {};
  const left = new Map(invoices.map((i) => [i.requestId, i]));
  const byPr = new Map(invoices.map((i) => [norm(i.pr), i]));
  const recipients = [...new Set(invoices.map((i) => i.recipient))];
  // 受領の時刻は払った時刻のことが多い。請求書を受け取る少し前から読む
  const since = Math.min(...invoices.map((i) => i.at)) - 120;
  const relays = [...new Set(invoices.flatMap((i) => i.relays))];
  let stopped = false;
  let sub: NDKSubscription | null = null;

  const onEvent = (event: NDKEvent) => {
    if (stopped) return;
    const bolt11 = event.tagValue("bolt11");
    const invoice = bolt11 ? byPr.get(norm(bolt11)) : undefined;
    if (!invoice || !left.has(invoice.requestId)) return;
    void receiptPays(event, invoice).then((ok) => {
      if (!ok || stopped || !left.delete(invoice.requestId)) return;
      onPaid(invoice.requestId);
      if (left.size === 0) stop();
    });
  };

  const start = () => {
    sub?.stop();
    if (stopped) return;
    sub = ndk.subscribe(
      { kinds: [9735], "#p": recipients, since },
      {
        closeOnEose: false,
        groupable: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        // 受領は相手のサーバーが、Zap のリクエストに書いたリレー（いまつないでいるアプリのリレー）に出す
        ...(relays.length > 0 ? { relaySet: NDKRelaySet.fromRelayUrls(relays, ndk) } : {}),
        onEvent,
      },
    );
  };

  start();
  // ウォレットのアプリから戻ってきたとき、リレーをつなぎ直したときに作り直す
  const app = AppState.addEventListener("change", (s) => {
    if (s === "active") start();
  });
  const offReconnect = onReconnect(start);

  function stop() {
    if (stopped) return;
    stopped = true;
    sub?.stop();
    sub = null;
    app.remove();
    offReconnect();
  }
  return stop;
}
