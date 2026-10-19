// アプリの設定（テーマ・ブラウン管効果・リレー）。端末内にだけ保存する。
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { DEFAULT_RELAYS, INITIAL_RELAY_MODE, type RelayMode } from "@/config/relays";
import type { ThemeId } from "@/theme/themes";
import { kv } from "./kv";

type Prefs = {
  themeId: ThemeId;
  crt: boolean;
  relayMode: RelayMode;
  relays: string[];
  setTheme: (id: ThemeId) => void;
  setCrt: (on: boolean) => void;
  setRelayMode: (mode: RelayMode) => void;
  addRelay: (url: string) => void;
  removeRelay: (url: string) => void;
  resetRelays: () => void;
};

export const usePrefs = create<Prefs>()(
  persist(
    (set) => ({
      themeId: "genesis",
      crt: true,
      relayMode: INITIAL_RELAY_MODE,
      relays: DEFAULT_RELAYS,
      setTheme: (themeId) => set({ themeId }),
      setCrt: (crt) => set({ crt }),
      setRelayMode: (relayMode) => set({ relayMode }),
      addRelay: (url) => set((s) => (s.relays.includes(url) ? s : { relays: [...s.relays, url] })),
      removeRelay: (url) => set((s) => ({ relays: s.relays.filter((r) => r !== url) })),
      resetRelays: () => set({ relays: DEFAULT_RELAYS }),
    }),
    {
      name: "sats-os-nostr.prefs",
      // 同期ストレージなので起動直後から値が読める（テーマのちらつき防止、NDK の初期化に使う）
      storage: createJSONStorage(() => kv),
    },
  ),
);
