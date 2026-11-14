// 投稿の翻訳の設定（この端末だけ）：本文の下に「翻訳する」を出すか・端末の中で訳せるときに自動で訳すか・訳さない言葉
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { PostLang } from "./langDetect";
import { kv } from "./kv";

export type TranslatePrefs = {
  /** 画面の言葉と違う言葉の投稿に、本文の下の「翻訳する」を出す */
  showLink: boolean;
  /** 端末の中で訳せるとき（Chrome などの Translator API）は、見えている投稿を自動で訳す */
  auto: boolean;
  /** 訳さない言葉（読める言葉）。この言葉の投稿には「翻訳する」を出さず、自動でも訳さない */
  never: PostLang[];
  setShowLink: (on: boolean) => void;
  setAuto: (on: boolean) => void;
  setNever: (lang: PostLang, on: boolean) => void;
};

const LANGS: PostLang[] = ["ja", "zh", "ko", "en", "es", "pt", "de", "fr", "ru"];

export const useTranslatePrefs = create<TranslatePrefs>()(
  persist(
    (set) => ({
      showLink: true,
      auto: false,
      never: [],
      setShowLink: (showLink) => set({ showLink }),
      setAuto: (auto) => set({ auto }),
      setNever: (lang, on) =>
        set((s) => ({ never: on ? [...s.never.filter((l) => l !== lang), lang] : s.never.filter((l) => l !== lang) })),
    }),
    {
      name: "noroshi.translate.v1",
      storage: createJSONStorage(() => kv),
      version: 1,
      partialize: (s) => ({ showLink: s.showLink, auto: s.auto, never: s.never }),
      // 知らない値は捨てる
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<TranslatePrefs>;
        return {
          ...current,
          showLink: typeof p.showLink === "boolean" ? p.showLink : current.showLink,
          auto: typeof p.auto === "boolean" ? p.auto : current.auto,
          never: Array.isArray(p.never) ? p.never.filter((l): l is PostLang => LANGS.includes(l as PostLang)) : current.never,
        };
      },
    },
  ),
);
