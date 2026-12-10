// Web 版・Mac アプリ：起動のいちばん初めに関所を付ける（中身は guardCore.ts）
import { installTorGuard as installCore } from "./guardCore";

export function installTorGuard() {
  installCore();
}

/** Tor をオンにする前に呼ぶ（Web 版・Mac アプリでは、起動のときにもう付いている） */
export function ensureTorGuard() {
  installCore();
}
