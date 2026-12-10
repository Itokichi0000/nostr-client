// Tor の窓口の形。Mac アプリ（desktop/main.js が tor を動かす）・iPhone・Android（第 2・3 段）・自動の確認のまねが、同じ形で答える
import type { TorStatus } from "./torMath";

/** 使えないわけ：Web 版（Tor Browser を使う）・iPhone と Android の前のビルド（Tor の部品が入っていない）・古い Mac アプリ */
export type TorUnavailable = "web" | "native-pending" | "old-desktop" | null;

export type TorProvider = {
  kind: "desktop" | "native" | "stub" | "none";
  available: boolean;
  unavailable: TorUnavailable;
  /** 起動したときのようす（同期で返す。Tor をオンにしたまま開いたら、NDK がつなぐより先に関所を閉じるため） */
  initial: () => TorStatus;
  start: () => Promise<TorStatus>;
  stop: () => Promise<TorStatus>;
  /** Mac アプリ：開き直す（DNS を止めて開いたあと、ふつうの接続に戻すとき）。Android：開き直して Tor の道を敷く・外す */
  relaunch?: () => void;
  onStatus: (fn: (s: TorStatus) => void) => () => void;
};
