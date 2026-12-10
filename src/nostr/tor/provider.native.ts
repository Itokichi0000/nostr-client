// iPhone・Android の Tor の窓口（第 2・3 段）。ネイティブの部品 modules/noroshi-tor（NoroshiTor）に頼む。
// 部品の取り決めは docs/notes/tor-native.md。
// - Tor の道（Android：ProxySelector と OkHttp、iPhone：URLSession の SOCKS）は、起動のいちばん初めにだけ敷く。
//   オンにしたら印を覚え、Android はアプリを開き直し、iPhone は本人に開き直してもらう（そのあいだは関所が全部止める）
// - 部品が入っていない前のビルドでは使えない（native-pending）
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import type { TorProvider } from "./providerTypes";
import { cleanStatus, STATUS_OFF, type TorStatus } from "./torMath";

type Sub = { remove: () => void };
export type NativeTor = {
  getStatus: () => unknown;
  setEnabled: (on: boolean) => Promise<unknown>;
  relaunch: () => void;
  addListener: (event: string, fn: (payload: never) => void) => Sub;
  // iPhone だけ（Tor の道で開く WebSocket。torWebSocket.ts）
  wsConnect?: (id: number, url: string, protocols: string[], headers: Record<string, string>) => void;
  wsSend?: (id: number, text: string) => void;
  wsSendBinary?: (id: number, base64: string) => void;
  wsClose?: (id: number, code: number, reason: string) => void;
};

let nativeCache: NativeTor | null | undefined;

/** ネイティブの部品（なければ null）。iPhone・Android だけ */
export function nativeTor(): NativeTor | null {
  if (nativeCache !== undefined) return nativeCache;
  try {
    nativeCache = Platform.OS === "ios" || Platform.OS === "android" ? requireOptionalNativeModule<NativeTor>("NoroshiTor") : null;
  } catch {
    nativeCache = null;
  }
  return nativeCache;
}

/** 部品の答えを確かめる。読めなければ「オン・つながっていない」（閉じたほうに倒す） */
function read(raw: unknown): TorStatus {
  if (!raw || typeof raw !== "object") return cleanStatus({ enabled: true, phase: "failed", reason: "status-unreadable" });
  return cleanStatus(raw);
}

const NONE: TorProvider = {
  kind: "none",
  available: false,
  unavailable: "native-pending",
  initial: () => STATUS_OFF,
  start: async () => STATUS_OFF,
  stop: async () => STATUS_OFF,
  onStatus: () => () => {},
};

let cached: TorProvider | null = null;

export function getTorProvider(): TorProvider {
  if (cached) return cached;
  const mod = nativeTor();
  if (!mod) return (cached = NONE);
  cached = {
    kind: "native",
    available: true,
    unavailable: null,
    initial: () => {
      try {
        return read(mod.getStatus());
      } catch {
        return read(null);
      }
    },
    start: async () => read(await mod.setEnabled(true)),
    stop: async () => read(await mod.setEnabled(false)),
    // Android：アプリを開き直す（Tor の道を敷き直す）。iPhone はアプリから開き直せない（何もしない）
    relaunch: Platform.OS === "android" ? () => mod.relaunch() : undefined,
    onStatus: (fn) => {
      try {
        const sub = mod.addListener("onStatus", (s: never) => fn(read(s)));
        return () => sub.remove();
      } catch {
        return () => {};
      }
    },
  };
  return cached;
}
