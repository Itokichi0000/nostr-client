// 細かい動きの設定（Amethyst・細かい動き（書く））：Zap の金額の並び・文字の大きさ。
// prefs.ts とは別に、この端末に置く（設定 → ウォレット・見た目）
import { Platform } from "react-native";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { kv } from "./kv";

/** Zap の金額の並びの数（Zap の画面の札・⚡ の長押しのメニュー） */
export const MAX_ZAP_PRESETS = 6;
/** 1 回の Zap の上限（打ちまちがいで大きな額を並べないように。1 億 sats = 1 BTC） */
export const MAX_ZAP_SATS = 100_000_000;
/** 初めの並び（前の Zap の画面の 4 つと、設定の「既定の金額」の 5 つを合わせたもの） */
export const DEFAULT_ZAP_PRESETS = [21, 100, 210, 1000, 2100, 21000];

/** 文字の大きさ（Web・Mac アプリ。iPhone・Android は端末の設定の文字の大きさに従う） */
export type TextScaleId = "s" | "m" | "l" | "xl";
// 名前は出すところで t(label) する
export const TEXT_SCALES: { id: TextScaleId; label: string; factor: number }[] = [
  { id: "s", label: "小", factor: 0.9 }, // i18n-ignore
  { id: "m", label: "ふつう", factor: 1 }, // i18n-ignore
  { id: "l", label: "大", factor: 1.12 }, // i18n-ignore
  { id: "xl", label: "特大", factor: 1.25 }, // i18n-ignore
];
const isTextScale = (v: unknown): v is TextScaleId => TEXT_SCALES.some((s) => s.id === v);

/** 金額の並びとして使える形にする（1 以上の整数・上限まで・重ならない・小さい順・6 つまで）。1 つもなければ初めの並び */
export function cleanZapPresets(v: unknown): number[] {
  const list = Array.isArray(v) ? v : [];
  const nums = [...new Set(list.map((x) => (typeof x === "string" ? Number(x) : x)).filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_ZAP_SATS))]
    .sort((a, b) => a - b)
    .slice(0, MAX_ZAP_PRESETS);
  return nums.length > 0 ? nums : DEFAULT_ZAP_PRESETS;
}

type UxPrefs = {
  /** Zap の金額の並び（小さい順） */
  zapPresets: number[];
  setZapPresets: (list: unknown) => void;
  /** 文字の大きさ（Web・Mac アプリだけで効く） */
  textScale: TextScaleId;
  setTextScale: (id: TextScaleId) => void;
};

export const useUxPrefs = create<UxPrefs>()(
  persist(
    (set) => ({
      zapPresets: DEFAULT_ZAP_PRESETS,
      setZapPresets: (list) => set({ zapPresets: cleanZapPresets(list) }),
      textScale: "m",
      setTextScale: (id) => set({ textScale: isTextScale(id) ? id : "m" }),
    }),
    {
      name: "noroshi.uxPrefs",
      storage: createJSONStorage(() => kv),
      version: 1,
      partialize: ({ zapPresets, textScale }) => ({ zapPresets, textScale }),
      // 壊れた値・あとの版の値は初めの値に戻す
      merge: (persisted, current) => {
        const p = (persisted && typeof persisted === "object" ? persisted : {}) as Record<string, unknown>;
        return {
          ...current,
          zapPresets: p.zapPresets === undefined ? current.zapPresets : cleanZapPresets(p.zapPresets),
          textScale: isTextScale(p.textScale) ? p.textScale : current.textScale,
        };
      },
    },
  ),
);

function useWebTextScale(): number {
  const id = useUxPrefs((s) => s.textScale);
  return TEXT_SCALES.find((s) => s.id === id)?.factor ?? 1;
}
const nativeTextScale = () => 1;

/**
 * いまの文字の大きさの倍率（iPhone・Android はいつも 1。端末の設定の文字の大きさに任せる）。
 * 投稿の本文（BodyText）ごとに呼ぶので、iPhone・Android では置き場を見ない（本文の数だけ購読が増えていた）
 */
export const useTextScale: () => number = Platform.OS === "web" ? useWebTextScale : nativeTextScale;
