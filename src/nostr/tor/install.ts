// 起動のいちばん初め（index.ts。ルーター・NDK より先）に読む：Tor の関所を付け、窓口のようすを関所に写す。
// Tor をオンにしたまま開いたときは、NDK がリレーにつなぐより先に関所が閉じている（同期で読む）
import { setGate } from "./gate";
import { installTorGuard } from "./guard";
import { getTorProvider } from "./provider";
import { gateFromStatus, type TorStatus } from "./torMath";

let latest: TorStatus | null = null;

/** 窓口から届いた最後のようす（index.ts の置き場が、はじめに読む） */
export function latestTorStatus(): TorStatus | null {
  return latest;
}

const listeners = new Set<(s: TorStatus) => void>();
export function onTorStatus(fn: (s: TorStatus) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function apply(s: TorStatus) {
  latest = s;
  setGate(gateFromStatus(s));
  for (const fn of [...listeners]) {
    try {
      fn(s);
    } catch {
      // 続ける
    }
  }
}

installTorGuard();
try {
  const provider = getTorProvider();
  apply(provider.initial());
  provider.onStatus(apply);
} catch {
  // 窓口が読めなくても、関所は付いている（オフのまま。Mac アプリは本体のプロキシが止める）
}

export function applyTorStatus(s: TorStatus) {
  apply(s);
}
