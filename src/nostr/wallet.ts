// Zap（フェーズ4）。NWC（NIP-47）でウォレットにつなぎ、NIP-57 の Zap を送る。
// 接続文字列は Keychain にだけ保存し、画面・ログ・設定ファイルには出さない
import { NDKZapper, type NDKEvent, type NDKUser } from "@nostr-dev-kit/ndk";
import { NDKNWCWallet } from "@nostr-dev-kit/wallet";
import { create } from "zustand";

import { secrets } from "@/lib/secrets";
import { ndk } from "./ndk";
import { bumpZapStats } from "./stats";

const KEY = "nwc.connection";
const PREFIX = "nostr+walletconnect://";

type WalletState = {
  status: "none" | "loading" | "ready" | "error";
  balance?: number;
  alias?: string;
  error?: string;
};

export const useWallet = create<WalletState>()(() => ({ status: "none" }));

let wallet: NDKNWCWallet | null = null;

async function open(uri: string): Promise<NDKNWCWallet> {
  const w = new NDKNWCWallet(ndk, { pairingCode: uri, timeout: 30_000 });
  // 2 つの問い合わせは同時に出す（順に待つと、つなぐのに 2 倍かかっていた）
  const [info, balanceOk] = await Promise.all([
    w.getInfo().catch(() => undefined),
    w.updateBalance().then(
      () => true,
      () => false,
    ),
  ]);
  // どちらにも返事がなければ、つながっていない（接続文字列の誤り・ウォレットが止まっている）
  if (!info && !balanceOk) throw new Error("ウォレットから返事がありません。接続文字列と、ウォレットが動いているかを確かめてください");
  useWallet.setState({
    status: "ready",
    alias: info?.alias,
    balance: w.balance ? Math.floor(w.balance.amount) : undefined,
    error: undefined,
  });
  return w;
}

/** 保存済みのウォレットにつなぐ（起動後、Zap や設定を開いたときに呼ぶ） */
export async function loadWallet(): Promise<void> {
  if (wallet || useWallet.getState().status === "loading") return;
  const uri = await secrets.get(KEY);
  if (!uri) {
    useWallet.setState({ status: "none" });
    return;
  }
  useWallet.setState({ status: "loading" });
  try {
    wallet = await open(uri);
  } catch (e) {
    useWallet.setState({ status: "error", error: e instanceof Error ? e.message : String(e) });
  }
}

/** 接続文字列を受け取ってつなぐ。つながったら Keychain に保存する */
export async function connectWallet(uri: string): Promise<void> {
  const s = uri.trim();
  if (!s.startsWith(PREFIX)) throw new Error("nostr+walletconnect:// から始まる接続文字列を貼り付けてください");
  useWallet.setState({ status: "loading", error: undefined });
  try {
    wallet = await open(s);
    await secrets.set(KEY, s);
  } catch (e) {
    wallet = null;
    useWallet.setState({ status: "error", error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

export async function disconnectWallet(): Promise<void> {
  wallet = null;
  await secrets.remove(KEY);
  useWallet.setState({ status: "none", balance: undefined, alias: undefined, error: undefined });
}

export async function refreshBalance(): Promise<void> {
  if (!wallet) return;
  await wallet.updateBalance().catch(() => {});
  useWallet.setState({ balance: wallet.balance ? Math.floor(wallet.balance.amount) : undefined });
}

/**
 * 時間切れになった Zap の相手（投稿の id か公開鍵）。時間切れでも、あとで支払いが通っていることがある。
 * すぐに同じ相手へ送り直すと二重に払うおそれがあるので、1 回だけ止めて確かめてもらう
 */
const uncertain = new Map<string, number>();
const UNCERTAIN_MS = 10 * 60_000;
/** 送っている最中の相手（連打で二重に送らない） */
const sending = new Set<string>();

// ---- 速さのための下ごしらえ ----

/** 受け取る人の LNURL（lud16 の .well-known/lnurlp）の返事を覚えておく時間 */
const LNURL_TTL_MS = 10 * 60_000;
const lnurlCache = new Map<string, { at: number; body: string; status: number }>();
const LNURLP = /^https:\/\/[^/?#]+\/\.well-known\/lnurlp\/[^/?#]+$/;

/**
 * NDK が Zap のときに使う fetch。LNURL の問い合わせ（金額の決まっていない GET）だけを 10 分覚えて、
 * 同じ人へ続けて Zap するときに待たないようにする。請求書の取得（金額つき）は毎回取りに行く
 */
async function zapFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (!LNURLP.test(url) || (init?.method && init.method !== "GET")) return fetch(input, init);
  const hit = lnurlCache.get(url);
  if (hit && Date.now() - hit.at < LNURL_TTL_MS) return new Response(hit.body, { status: hit.status, headers: { "content-type": "application/json" } });
  const res = await fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(8000) });
  const body = await res.text();
  if (res.status === 200) lnurlCache.set(url, { at: Date.now(), body, status: res.status });
  return new Response(body, { status: res.status, headers: { "content-type": "application/json" } });
}
ndk.httpFetch = zapFetch;

/** Zap の画面を開いたとき・⚡ を長押ししたとき：相手の LNURL を先に取りに行く（押してから待たないように） */
export function prefetchZap(lud16?: string | null) {
  if (typeof lud16 !== "string" || !lud16.includes("@") || lud16.startsWith("LNURL")) return;
  const [name, domain] = lud16.split("@");
  if (!name || !domain || /[/?#\s]/.test(domain)) return;
  void zapFetch(`https://${domain}/.well-known/lnurlp/${encodeURIComponent(name)}`).catch(() => {});
}

export type ZapStep = "invoice" | "pay" | "done";

/** Zap を送る（NIP-57）。target は投稿か人。onStep で進み具合（請求書の取得 → 支払い）を知らせる */
export async function sendZap(target: NDKEvent | NDKUser, sats: number, comment: string, onStep?: (s: ZapStep) => void): Promise<void> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const key = "kind" in target ? target.id : target.pubkey;
  if (sending.has(key)) throw new Error("この相手への Zap を送っているところです");
  const since = uncertain.get(key);
  if (since && Date.now() - since < UNCERTAIN_MS) {
    uncertain.delete(key);
    throw new Error("前の Zap が届いたか、まだわかりません。ウォレットの履歴を確かめて、届いていなければもう一度押してください");
  }
  sending.add(key);
  try {
    await zapOnce(target, sats, comment, key, onStep);
  } finally {
    sending.delete(key);
  }
}

async function zapOnce(target: NDKEvent | NDKUser, sats: number, comment: string, key: string, onStep?: (s: ZapStep) => void): Promise<void> {
  if (!wallet) await loadWallet();
  const w = wallet;
  if (!w) throw new Error("ウォレットがつながっていません。設定から NWC でつないでください");

  onStep?.("invoice");
  const zapper = new NDKZapper(target, sats * 1000, "msat", {
    comment: comment.trim() || undefined,
    lnPay: (payment) => {
      onStep?.("pay");
      return w.lnPay(payment);
    },
  });
  // 署名（リモート署名なら署名アプリ）・請求書の取得・支払いのどこかで止まっても、待ち続けない
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      uncertain.set(key, Date.now());
      reject(new Error("Zap が終わりませんでした。署名アプリとウォレットを確かめてください"));
    }, 90_000);
  });
  const results = await Promise.race([zapper.zap(["nip57"]), timeout]).finally(() => clearTimeout(timer));
  const errors = [...results.values()].filter((r): r is Error => r instanceof Error);
  const paid = [...results.values()].some((r) => r && !(r instanceof Error));
  if (!paid) throw errors[0] ?? new Error("支払いを確認できませんでした");

  onStep?.("done");
  if ("kind" in target) bumpZapStats(target.id, sats);
  // 残高の取り直しは待たない
  void refreshBalance();
}

/** 投稿に貼られたライトニングの請求書（BOLT11）を NWC のウォレットで払う */
export async function payInvoice(pr: string): Promise<void> {
  if (!wallet) await loadWallet();
  const w = wallet;
  if (!w) throw new Error("ウォレットがつながっていません。設定から NWC でつないでください");
  const result = await w.lnPay({ pr });
  if (!result) throw new Error("支払いを確認できませんでした");
  refreshBalance();
}
