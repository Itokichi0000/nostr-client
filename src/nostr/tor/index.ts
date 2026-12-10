// Tor（第 1 段：Mac アプリ）。どの端末でも同じ口で使う：torAvailable・startTor・stopTor・useTorState。
// 実際に tor を動かすのは窓口（provider.*.ts）。関所（guard.ts）は、Tor をオンにしたのに Tor につながっていないあいだ、
// 画面から外への通信を 1 つも出さない
import { Platform } from "react-native";
import { create } from "zustand";

import { t } from "@/i18n";
import { ensureTorGuard } from "./guard";
import { getGate, hasDirectLeak, onGateChange, onLiveChange, setBlockedMessage } from "./gate";
import { applyTorStatus, latestTorStatus, onTorStatus } from "./install";
import { getTorProvider } from "./provider";
import { disconnectAllRelays } from "./relays";
import { STATUS_OFF, type TorStatus } from "./torMath";

export type { TorStatus } from "./torMath";
export type { TorUnavailable } from "./providerTypes";

type State = {
  status: TorStatus;
  /** Tor をオンにしているのに、ふつうの道で開いている接続がある */
  leak: boolean;
  /** 押したあと、窓口の答えを待っている */
  busy: boolean;
};

export const useTorStore = create<State>()(() => ({ status: latestTorStatus() ?? STATUS_OFF, leak: false, busy: false }));

setBlockedMessage((reason) =>
  reason === "onion-needs-tor" ? t(".onion には Tor をオンにしたときだけつなぎます") : t("Tor につながるまで、外への通信を止めています"),
);

onTorStatus((status) => useTorStore.setState({ status }));
const updateLeak = () => {
  const leak = hasDirectLeak();
  if (useTorStore.getState().leak !== leak) useTorStore.setState({ leak });
};
onLiveChange(updateLeak);
onGateChange(updateLeak);

export function torAvailable(): boolean {
  return getTorProvider().available;
}

export function torUnavailableReason() {
  return getTorProvider().unavailable;
}

/** いまの Tor のようす（設定の画面・ホームの札が読む。変わったときだけ描き直す） */
export function useTorState(): TorStatus {
  return useTorStore((s) => s.status);
}

export function useTorLeak(): boolean {
  return useTorStore((s) => s.leak);
}

async function run(fn: () => Promise<TorStatus>) {
  useTorStore.setState({ busy: true });
  try {
    applyTorStatus(await fn());
  } finally {
    useTorStore.setState({ busy: false });
  }
}

/** Tor をオンにして、つなぎはじめる（つながるまで、外への通信は止まる） */
export async function startTor() {
  const provider = getTorProvider();
  if (!provider.available) throw new Error(t("この端末では、まだ Tor を使えません"));
  // iPhone・Android は、Tor を使っていない人には関所を付けていない。オンにする前に付ける（Web 版・Mac アプリは付いている）
  ensureTorGuard();
  await run(() => provider.start());
}

/** Tor をオフにする。先にリレーの接続を閉じてから、窓口に Tor を止めてもらう（Tor の道で開いた接続を、ふつうの道に残さない） */
export async function stopTor() {
  const provider = getTorProvider();
  disconnectAllRelays();
  await run(() => provider.stop());
}

/** 開き直す：Mac アプリ（名前の問い合わせを止めて開いたあと、ふつうの接続に戻すとき）・Android（Tor の道を敷く・外す） */
export function relaunchForTor() {
  getTorProvider().relaunch?.();
}

/** 開き直す（アプリから開き直せる）か。iPhone は本人に閉じて開き直してもらう */
export function canRelaunchForTor(): boolean {
  return typeof getTorProvider().relaunch === "function";
}

/** iPhone・Android：オンにしたが、Tor の道を敷くには開き直す必要がある */
export function torNeedsRelaunchToStart(s: TorStatus): boolean {
  return s.enabled && s.reason === "restart-required";
}

/** 関所がいま Tor を通しているか（同期で読む） */
export function torConnected(): boolean {
  const g = getGate();
  return g.enabled && g.phase === "connected";
}

// 窓口が知らせるわけの鍵 → 画面に出す文（ほかの文は出さない）
// i18n-ignore
const REASONS: Record<string, string> = {
  "binary-missing": "Tor の本体が見つかりません。Mac アプリを入れ直してください", // i18n-ignore
  "spawn-failed": "Tor を起動できませんでした", // i18n-ignore
  exited: "Tor が止まりました", // i18n-ignore
  timeout: "Tor につながりませんでした（時間切れ）。回線で Tor が止められているのかもしれません", // i18n-ignore
  "bootstrap-error": "Tor が Tor のネットワークにつながりませんでした", // i18n-ignore
  "status-unreadable": "Tor のようすを読めませんでした", // i18n-ignore
  "proxy-not-applied": "Tor の道を設定できませんでした", // i18n-ignore
};

export function torReasonText(reason: string | null | undefined): string | null {
  if (!reason) return null;
  if (reason === "restart-required") {
    return Platform.OS === "ios"
      ? t("Tor を使うには、アプリを一度閉じて（アプリの切り替え画面で上へはらう）、開き直してください。それまでは外への通信を止めています")
      : t("Tor を使うには、アプリを開き直します。それまでは外への通信を止めています");
  }
  return Object.hasOwn(REASONS, reason) ? t(REASONS[reason]) : t("Tor につながりませんでした");
}
