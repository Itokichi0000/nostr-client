// 遊び機能のオン・オフ（機能フラグ）の置き場。機能の表は features.ts、設定の画面は components/settings/PlaySettings.tsx。
//
// 読み方：
// - 画面の部品：usePlay("id")（切り替えると描き直す）
// - 部品の外（購読・タイマーなど）：isPlayOn("id")
// どちらも、知らない id・この端末で使えない機能・「演出オフ」のあいだの演出は false。
//
// 端末ごとの設定（アカウントごとではない。テーマなどと同じ）。prefs とは別の置き場（noroshi.play.v1）に置く
// （機能が増えても prefs を大きくしない）。前からある演出（Zap の花火・流れ星）の値は prefs にあるので、そちらを読み書きする
import { useCallback } from "react";
import { Platform } from "react-native";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { kv } from "../kv";
import { usePrefs } from "../prefs";
import { cleanPlayState, MAX_MODE_MEMORY, playFeature, resolvePlay, type PlayState } from "./features";

type PlayStore = PlayState & {
  setOn: (id: string, on: boolean) => void;
  setFxOff: (off: boolean) => void;
  setMode: (feed: string, mode: string) => void;
};

export const usePlayFlags = create<PlayStore>()(
  persist(
    (set) => ({
      on: {},
      fxOff: false,
      modes: {},
      setOn: (id, on) => {
        const f = playFeature(id);
        if (!f) return;
        // 前からある設定に値がある機能は、そちらに書く（設定の「音と演出」と同じ値）
        if (f.pref) return usePrefs.setState({ [f.pref]: on });
        set((s) => ({ on: { ...s.on, [id]: on } }));
      },
      setFxOff: (fxOff) => set({ fxOff }),
      setMode: (feed, mode) =>
        set((s) => {
          const modes = { ...s.modes };
          // 選び直したものをいちばん新しくする（覚える数の上限では、古いものから落とす）
          delete modes[feed];
          modes[feed] = mode;
          const keys = Object.keys(modes);
          for (const old of keys.slice(0, Math.max(0, keys.length - MAX_MODE_MEMORY))) delete modes[old];
          return { modes };
        }),
    }),
    {
      name: "noroshi.play.v1",
      storage: createJSONStorage(() => kv),
      version: 1,
      partialize: (s) => ({ on: s.on, fxOff: s.fxOff, modes: s.modes }),
      // 知らない機能・壊れた値は捨てる
      merge: (persisted, current) => ({ ...current, ...cleanPlayState(persisted) }),
    },
  ),
);

/** 機能がオンか（画面の部品から。切り替えると描き直す） */
export function usePlay(id: string): boolean {
  const f = playFeature(id);
  const stored = usePlayFlags((s) => s.on[id]);
  const fxOff = usePlayFlags((s) => s.fxOff);
  const legacy = usePrefs((s) => (f?.pref ? s[f.pref] : undefined));
  return resolvePlay(f, f?.pref ? legacy : stored, fxOff, Platform.OS);
}

/**
 * 機能がオンかを答える関数（いくつもの機能を、一覧の中で確かめるとき。メニューなど）。
 * 前からある設定に値がある機能（pref）には使わない（usePlay を使う）
 */
export function usePlayCheck(): (id: string) => boolean {
  const on = usePlayFlags((s) => s.on);
  const fxOff = usePlayFlags((s) => s.fxOff);
  return useCallback((id: string) => resolvePlay(playFeature(id), on[id], fxOff, Platform.OS), [on, fxOff]);
}

/** 機能がオンか（部品の外から） */
export function isPlayOn(id: string): boolean {
  const f = playFeature(id);
  const s = usePlayFlags.getState();
  return resolvePlay(f, f?.pref ? usePrefs.getState()[f.pref] : s.on[id], s.fxOff, Platform.OS);
}

/** 「演出オフ」か（粒・花火などを出さない） */
export const isFxOff = (): boolean => usePlayFlags.getState().fxOff;
