// ウォレット（NIP-47、Nostr Wallet Connect）とのやり取り。@nostr-dev-kit/wallet の NDKNWCWallet をそのまま使うと
// 困るところを、ここで補う：
// 1. 接続文字列の読み取り：ライブラリは new URL() で読むが、iPhone の URL（React Native）は http(s) のほかのホスト名を読めず、
//    ウォレットの公開鍵が空になって「Incomplete initialization parameters」で、iPhone では一度もつながらなかった。自分で読む
// 2. 返事の確かめ：ライブラリは返事（kind 23195）を書いた人を見ずに、最初に届いたものを受け取っていた。NWC のリレーを読める人なら
//    だれでも、自分の鍵で暗号化した偽の返事を返せた（偽の「失敗」＝本当は払っていて、もう一度押すと二重に払う。偽の「成功」）。
//    ウォレットの公開鍵が書いた、署名の正しい、頼んだ中身（result_type）への返事だけを受ける
// 3. 支払いの確かめ：返ってきた preimage が請求書の payment_hash に合うときだけ「払った」とする（`preimageMatches`）
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKPrivateKeySigner, type NDKRelaySet, type NDKSubscription, type NDKUser } from "@nostr-dev-kit/ndk";
import { NDKNWCWallet } from "@nostr-dev-kit/wallet";
import { decode } from "light-bolt11-decoder";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";
import { t } from "@/i18n";

const HEX64 = /^[0-9a-f]{64}$/;
const REQ_KIND = 23194;
const RES_KIND = 23195;
/** 返事の購読の始まり（EOSE）を待たずに頼みを送るまで（ライブラリと同じ） */
const SEND_AFTER_MS = 2500;

export type NwcInfo = { pubkey: string; relays: string[]; secret: string };

/** NWC に使ってよいリレー（wss://。ws:// はこのパソコン・開発リレーだけ） */
function isNwcRelay(url: string): boolean {
  if (/^wss:\/\/[^\s/?#]+[^\s]*$/i.test(url)) return url.length <= 200;
  return /^ws:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)(:\d+)?\/?$/i.test(url);
}

/**
 * nostr+walletconnect://<ウォレットの公開鍵>?relay=wss://…&secret=<64 桁> を読む（読めなければ null）。
 * new URL() に渡さない（iPhone では読めない）
 */
export function parseNwcUri(input: string): NwcInfo | null {
  const m = input.trim().match(/^nostr\+walletconnect:(?:\/\/)?([0-9a-f]{64})\/?\?([^#]*)$/i);
  if (!m) return null;
  const relays: string[] = [];
  let secret: string | undefined;
  for (const part of m[2].split("&")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    let value: string;
    try {
      value = decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " ")).trim();
    } catch {
      continue;
    }
    const key = part.slice(0, eq);
    if (key === "relay" && isNwcRelay(value) && !relays.includes(value) && relays.length < 6) relays.push(value);
    else if (key === "secret" && HEX64.test(value.toLowerCase())) secret = value.toLowerCase();
  }
  if (relays.length === 0 || !secret) return null;
  return { pubkey: m[1].toLowerCase(), relays, secret };
}

/** ウォレットが断った・読めない返事（メッセージはウォレットのもの） */
export class NwcError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** 時間内に返事がなかった（払えたかどうかわからない） */
export class NwcTimeoutError extends Error {
  constructor() {
    super(t("ウォレットから返事がありません"));
  }
}

type WalletInternals = {
  walletService: NDKUser;
  signer: NDKPrivateKeySigner;
  relaySet: NDKRelaySet;
  pool: NDKRelaySet["pool"];
  timeout?: number;
  req: (method: string, params: Record<string, unknown>) => Promise<unknown>;
};

/** NWC の頼みを送り、ウォレット本人からの返事だけを待つ */
async function request(w: WalletInternals, method: string, params: Record<string, unknown>): Promise<{ result_type?: string; result?: unknown }> {
  const walletPubkey = w.walletService.pubkey;
  const event = new NDKEvent(ndk, { kind: REQ_KIND, tags: [["p", walletPubkey]], content: JSON.stringify({ method, params }) });
  // NIP-47 の暗号化は、いまは NIP-04 がいちばん広く通る（ライブラリと同じ）
  await event.encrypt(w.walletService, w.signer, "nip04");
  await event.sign(w.signer);
  return new Promise((resolve, reject) => {
    let done = false;
    let sent = false;
    let sub: NDKSubscription | undefined;
    const send = () => {
      if (sent) return;
      sent = true;
      event.publish(w.relaySet).catch(() => {});
    };
    const early = setTimeout(send, SEND_AFTER_MS);
    const timer = setTimeout(() => finish(() => reject(new NwcTimeoutError())), w.timeout ?? 30_000);
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(early);
      clearTimeout(timer);
      sub?.stop();
      fn();
    };
    sub = ndk.subscribe(
      { kinds: [RES_KIND], authors: [walletPubkey], "#e": [event.id] },
      {
        groupable: false,
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        pool: w.pool,
        relaySet: w.relaySet,
        onEvent: async (res: NDKEvent) => {
          if (done) return;
          // ウォレット本人の、署名の正しい、この頼みへの返事だけ
          if (res.pubkey !== walletPubkey || !res.tags.some((t) => t[0] === "e" && t[1] === event.id)) return;
          if (!(await verified(res))) return;
          let body: { result_type?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } | null };
          try {
            const scheme = res.content.includes("?iv=") ? "nip04" : "nip44";
            body = JSON.parse(await w.signer.decrypt(w.walletService, res.content, scheme));
          } catch {
            return;
          }
          if (!body || typeof body !== "object") return;
          if (typeof body.result_type === "string" && body.result_type !== method) return;
          if (body.error) {
            const message = typeof body.error.message === "string" && body.error.message.trim() ? body.error.message.trim().slice(0, 200) : t("ウォレットが断りました");
            finish(() => reject(new NwcError(message, typeof body.error?.code === "string" ? body.error.code : undefined)));
          } else finish(() => resolve(body as { result_type?: string; result?: unknown }));
        },
        onEose: send,
      },
    );
  });
}

/** 接続文字列からウォレットを作る（頼みはここの request で送る） */
export function openNwcWallet(uri: string, timeout: number): NDKNWCWallet {
  const info = parseNwcUri(uri);
  if (!info) throw new Error(t("接続文字列を読み取れませんでした。nostr+walletconnect:// から始まる、relay と secret の入ったものを貼り付けてください"));
  const w = new NDKNWCWallet(ndk, { pubkey: info.pubkey, relayUrls: info.relays, secret: info.secret, timeout });
  const inner = w as unknown as WalletInternals;
  inner.req = (method, params) => request(inner, method, params);
  return w;
}

/** つないだウォレットに、ライブラリにない頼み（list_transactions など）を送る。返事はウォレット本人のものだけ（request） */
export function nwcRequest(w: NDKNWCWallet, method: string, params: Record<string, unknown>): Promise<{ result_type?: string; result?: unknown }> {
  return request(w as unknown as WalletInternals, method, params);
}

/** 請求書（BOLT11）の payment_hash（読めなければ undefined） */
export function paymentHash(pr: string): string | undefined {
  try {
    const section = decode(pr.trim().replace(/^lightning:/i, "")).sections.find((s) => s.name === "payment_hash");
    const value = section && "value" in section ? section.value : undefined;
    return typeof value === "string" && HEX64.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** ウォレットが返した preimage が、その請求書の支払いの証拠になっているか（sha256(preimage) = payment_hash） */
export function preimageMatches(pr: string, preimage: unknown): boolean {
  if (typeof preimage !== "string" || !HEX64.test(preimage.toLowerCase())) return false;
  const hash = paymentHash(pr);
  return !!hash && bytesToHex(sha256(hexToBytes(preimage.toLowerCase()))) === hash;
}
