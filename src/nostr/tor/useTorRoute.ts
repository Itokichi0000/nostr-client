// 画像・動画が Tor の関所を通れるか（React の部品から読む）。Tor を使っていないときは、いつも通れる（何もしない）
import { useSyncExternalStore } from "react";

import { decideNow, getGate, onGateChange } from "./gate";
import type { TorRoutes } from "./torMath";

const subscribe = (fn: () => void) => onGateChange(() => fn());

/** いまの関所の状態（変わったときだけ描き直す） */
export function useTorGate() {
  return useSyncExternalStore(subscribe, getGate, getGate);
}

/** この URL を、この道（images・video）で読んでよいか */
export function torAllows(url: string | null | undefined, kind: keyof TorRoutes): boolean {
  if (!getGate().enabled || !url) return true;
  return decideNow(url, kind).allow;
}

/** 動画などを Tor の関所が止めているか（iPhone は動画を Tor に通せないので、Tor のあいだは止まる） */
export function useTorBlocks(url: string | null | undefined, kind: keyof TorRoutes): boolean {
  const gate = useTorGate();
  if (!gate.enabled || !url) return false;
  return !decideNow(url, kind).allow;
}
