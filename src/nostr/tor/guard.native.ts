// iPhone・Android の関所。Tor を使っていない人の通信には触らない（実機で確かめていない包みが、ふつうの通信に影響しないように）。
// - 起動のとき：Tor をオンにしている（印がある）か、今回の起動で Tor の道を敷いたときだけ、guardCore.ts の関所を付ける
// - Tor をオンにするとき（startTor）：その前に付ける
// - iPhone で Tor の道を敷いた起動では、関所より先に、グローバルの WebSocket を Tor の道で開くもの（torWebSocket.ts）に替える
//   （React Native の WebSocket（SocketRocket）は URLSession の SOCKS の設定を読まないため）
import { Platform } from "react-native";

import { installTorGuard as installCore } from "./guardCore";
import { getTorProvider, nativeTor } from "./provider.native";
import { installTorWebSocket } from "./torWebSocket";

let done = false;

export function ensureTorGuard() {
  if (done) return;
  done = true;
  let active = false;
  try {
    active = getTorProvider().initial().activeThisLaunch === true;
  } catch {
    active = false;
  }
  if (Platform.OS === "ios" && active) {
    const mod = nativeTor();
    if (mod) installTorWebSocket(mod);
  }
  installCore();
}

export function installTorGuard() {
  let enabled = false;
  try {
    const st = getTorProvider().initial();
    enabled = st.enabled || st.activeThisLaunch === true;
  } catch {
    // 窓口が読めなければ、Tor は使っていない（部品のない前のビルド）
  }
  if (enabled) ensureTorGuard();
}
