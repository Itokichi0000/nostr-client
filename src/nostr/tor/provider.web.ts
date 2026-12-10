// Web 版・Mac アプリの Tor の窓口。
// - Mac アプリ：desktop/main.js が同梱の tor を動かし、画面の通信をまるごと Tor に通す（window.noroshiDesktop.tor）
// - Web 版：ブラウザの中から Tor にはつなげない（Tor Browser で開いてもらう）
// - 自動の確認（開発リレーで作ったときだけ）：window.__noroshiTorStub があれば、まねの窓口を使う
import { desktop } from "@/lib/desktop";
import type { TorProvider } from "./providerTypes";
import { cleanStatus, STATUS_OFF, type TorStatus } from "./torMath";

function desktopProvider(): TorProvider | null {
  const d = desktop();
  if (!d) return null;
  const tor = d.tor;
  if (!tor) {
    return { kind: "desktop", available: false, unavailable: "old-desktop", initial: () => STATUS_OFF, start: async () => STATUS_OFF, stop: async () => STATUS_OFF, onStatus: () => () => {} };
  }
  return {
    kind: "desktop",
    available: true,
    unavailable: null,
    initial: () => {
      // 読めなければ「オン・つながっていない」として扱う（閉じたほうに倒す）。オフと決めつけない
      try {
        return cleanStatus(tor.status());
      } catch {
        return cleanStatus({ enabled: true, phase: "failed", reason: "status-unreadable" });
      }
    },
    start: async () => cleanStatus(await tor.start()),
    stop: async () => cleanStatus(await tor.stop()),
    relaunch: () => tor.relaunch(),
    onStatus: (fn) => tor.onStatus((s) => fn(cleanStatus(s))),
  };
}

// ─── 自動の確認のまね（開発リレーで作った Web 版だけ。公開の Web 版・Mac アプリでは使わない） ─────

type Stub = { status?: Partial<TorStatus>; autoConnectMs?: number };
const STUB_KEY = "noroshi.torStub.v1";

function stubProvider(): TorProvider | null {
  if (process.env.EXPO_PUBLIC_RELAY_MODE !== "dev") return null;
  const w = globalThis as { __noroshiTorStub?: Stub; __noroshiTorStubSet?: (s: Partial<TorStatus>) => void; localStorage?: Storage };
  const stub = w.__noroshiTorStub;
  if (!stub || typeof stub !== "object") return null;
  const listeners = new Set<(s: TorStatus) => void>();
  const saved = (() => {
    try {
      return JSON.parse(w.localStorage?.getItem(STUB_KEY) ?? "null") as Partial<TorStatus> | null;
    } catch {
      return null;
    }
  })();
  let status = cleanStatus({ ...STATUS_OFF, routes: { websocket: true, fetch: true }, ...(saved ?? {}), ...(stub.status ?? {}) });
  const set = (patch: Partial<TorStatus>) => {
    status = cleanStatus({ ...status, ...patch });
    try {
      w.localStorage?.setItem(STUB_KEY, JSON.stringify({ enabled: status.enabled, phase: status.phase === "connected" ? "starting" : status.phase }));
    } catch {
      // 覚えられなくても動く
    }
    for (const fn of [...listeners]) fn(status);
    return status;
  };
  w.__noroshiTorStubSet = (patch) => void set(patch);
  return {
    kind: "stub",
    available: true,
    unavailable: null,
    initial: () => status,
    start: async () => {
      const s = set({ enabled: true, phase: "starting", progress: 10, reason: null });
      if (typeof stub.autoConnectMs === "number") setTimeout(() => set({ phase: "connected", progress: 100 }), stub.autoConnectMs);
      return s;
    },
    stop: async () => set({ enabled: false, phase: "off", progress: 0, reason: null }),
    onStatus: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

let cached: TorProvider | null = null;

export function getTorProvider(): TorProvider {
  cached ??= desktopProvider() ??
    stubProvider() ?? { kind: "none", available: false, unavailable: "web", initial: () => STATUS_OFF, start: async () => STATUS_OFF, stop: async () => STATUS_OFF, onStatus: () => () => {} };
  return cached;
}
