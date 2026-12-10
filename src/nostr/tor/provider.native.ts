// iPhone・Android の Tor の窓口。第 1 段（Mac アプリ）ではまだない。
// 第 2 段（Android：tor-android と OkHttp）・第 3 段（iPhone）で、ネイティブの部品をここに足す。
// 窓口の形（TorProvider）は provider.web.ts の Mac アプリと同じにする（index.ts・guard.ts はそのまま使える）
import type { TorProvider } from "./providerTypes";
import { STATUS_OFF } from "./torMath";

export function getTorProvider(): TorProvider {
  return {
    kind: "none",
    available: false,
    unavailable: "native-pending",
    initial: () => STATUS_OFF,
    start: async () => STATUS_OFF,
    stop: async () => STATUS_OFF,
    onStatus: () => () => {},
  };
}
