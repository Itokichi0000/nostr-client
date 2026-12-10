// Tor のようすの見せ方（#115）：ホームの「N/M リレー」の札の色・リレーごとの道
import { getGate, liveRouteOf } from "./gate";
import { useTorStore } from "./index";
import { chipTone, gateFromStatus, relayVia, type ChipTone, type RelayVia } from "./torMath";

/** Tor の札の青（どのテーマ・メインの色でも同じ。Tor で守っているときだけ使う） */
export const TOR_BLUE = "#2f6fde";
export const TOR_BLUE_BG = "rgba(47, 111, 222, 0.14)";

/** ホームの札の色。札（RelayChip）だけが読む（変わったときだけ描き直す） */
export function useTorChipTone(): ChipTone {
  return useTorStore((s) => chipTone(gateFromStatus(s.status), s.leak, s.status.warning));
}

/** リレー 1 つがいまどの道か（押したときの一覧で読む。描き直しのたびには読まない） */
export function relayViaNow(url: string): RelayVia {
  return relayVia(url, getGate(), liveRouteOf(url));
}

/** Tor をオンにしているか（同期） */
export function torEnabledNow(): boolean {
  return getGate().enabled;
}
