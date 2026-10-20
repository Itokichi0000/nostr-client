// Zap（フェーズ4）。NWC（NIP-47）でウォレットにつなぎ、NIP-57 の Zap を送る。
// 接続文字列は Keychain にだけ保存し、画面・ログ・設定ファイルには出さない
import { NDKZapper, type NDKEvent, type NDKUser } from "@nostr-dev-kit/ndk";
import { NDKNWCWallet } from "@nostr-dev-kit/wallet";
import { create } from "zustand";

import { secrets } from "@/lib/secrets";
import { ndk } from "./ndk";
import { bumpStats } from "./stats";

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
  const info = await w.getInfo().catch(() => undefined);
  const balanceOk = await w.updateBalance().then(
    () => true,
    () => false,
  );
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

/** Zap を送る（NIP-57）。target は投稿か人 */
export async function sendZap(target: NDKEvent | NDKUser, sats: number, comment: string): Promise<void> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  if (!wallet) await loadWallet();
  const w = wallet;
  if (!w) throw new Error("ウォレットがつながっていません。設定から NWC でつないでください");

  const zapper = new NDKZapper(target, sats * 1000, "msat", {
    comment: comment.trim() || undefined,
    lnPay: (payment) => w.lnPay(payment),
  });
  // 署名（リモート署名なら署名アプリ）・請求書の取得・支払いのどこかで止まっても、待ち続けない
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Zap が終わりませんでした。署名アプリとウォレットを確かめてください")), 90_000);
  });
  const results = await Promise.race([zapper.zap(["nip57"]), timeout]).finally(() => clearTimeout(timer));
  const errors = [...results.values()].filter((r): r is Error => r instanceof Error);
  const paid = [...results.values()].some((r) => r && !(r instanceof Error));
  if (!paid) throw errors[0] ?? new Error("支払いを確認できませんでした");

  if ("kind" in target) bumpStats(target.id, (s) => ({ ...s, zapSats: s.zapSats + sats, zappedByMe: true }));
  refreshBalance();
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
