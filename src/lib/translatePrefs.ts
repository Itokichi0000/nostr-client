// 投稿の翻訳の設定（この端末だけ）：本文の下に「翻訳する」を出すか・自動で訳すか・訳さない言葉・翻訳のしかた（端末の中・
// LibreTranslate・DeepL・Google 翻訳を開く）。API キーはここに置かない（translateKeys.ts。iPhone・Android は Keychain・Keystore）
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { PostLang } from "./langDetect";
import { kv } from "./kv";
import { TRANSLATE_BACKENDS, type DeeplPlan, type TranslateBackend } from "./translateApi";

export type TranslatePrefs = {
  /** 画面の言葉と違う言葉の投稿に、本文の下の「翻訳する」を出す */
  showLink: boolean;
  /** 端末の中で訳せるとき（Chrome などの Translator API）は、見えている投稿を自動で訳す */
  auto: boolean;
  /**
   * 翻訳サーバー（LibreTranslate・DeepL）のとき、見えている投稿を自動で訳す（本文をサーバーへ送る）。
   * auto とは分けて持つ（端末の中で自動に訳していた人が、サーバーに切り替えたとたんに送りはじめないように）
   */
  autoServer: boolean;
  /** 訳さない言葉（読める言葉）。この言葉の投稿には「翻訳する」を出さず、自動でも訳さない */
  never: PostLang[];
  /** 翻訳のしかた。初期は端末の中（できなければ Google 翻訳を開く。外へ自動で何かを送ることはない） */
  backend: TranslateBackend;
  /** LibreTranslate の形のサーバーの URL（normalizeLibreUrl でそろえたもの。空なら未設定） */
  libreUrl: string;
  /** DeepL の Free・Pro（API の場所が違う） */
  deeplPlan: DeeplPlan;
  setShowLink: (on: boolean) => void;
  setAuto: (on: boolean) => void;
  setAutoServer: (on: boolean) => void;
  setNever: (lang: PostLang, on: boolean) => void;
  setBackend: (b: TranslateBackend) => void;
  setLibreUrl: (url: string) => void;
  setDeeplPlan: (plan: DeeplPlan) => void;
};

const LANGS: PostLang[] = ["ja", "zh", "ko", "en", "es", "pt", "de", "fr", "ru"];

/** 初めの値（最後のアカウントのログアウトで、翻訳のしかたはここへ戻す） */
export const TRANSLATE_DEFAULTS = {
  showLink: true,
  auto: false,
  autoServer: false,
  never: [] as PostLang[],
  backend: "device" as TranslateBackend,
  libreUrl: "",
  deeplPlan: "free" as DeeplPlan,
};

export const useTranslatePrefs = create<TranslatePrefs>()(
  persist(
    (set) => ({
      ...TRANSLATE_DEFAULTS,
      setShowLink: (showLink) => set({ showLink }),
      setAuto: (auto) => set({ auto }),
      setAutoServer: (autoServer) => set({ autoServer }),
      setNever: (lang, on) =>
        set((s) => ({ never: on ? [...s.never.filter((l) => l !== lang), lang] : s.never.filter((l) => l !== lang) })),
      setBackend: (backend) => set({ backend }),
      setLibreUrl: (libreUrl) => set({ libreUrl }),
      setDeeplPlan: (deeplPlan) => set({ deeplPlan }),
    }),
    {
      name: "noroshi.translate.v1",
      storage: createJSONStorage(() => kv),
      version: 1,
      partialize: (s) => ({
        showLink: s.showLink,
        auto: s.auto,
        autoServer: s.autoServer,
        never: s.never,
        backend: s.backend,
        libreUrl: s.libreUrl,
        deeplPlan: s.deeplPlan,
      }),
      // 知らない値は捨てる
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<TranslatePrefs>;
        return {
          ...current,
          showLink: typeof p.showLink === "boolean" ? p.showLink : current.showLink,
          auto: typeof p.auto === "boolean" ? p.auto : current.auto,
          autoServer: typeof p.autoServer === "boolean" ? p.autoServer : current.autoServer,
          never: Array.isArray(p.never) ? p.never.filter((l): l is PostLang => LANGS.includes(l as PostLang)) : current.never,
          backend: TRANSLATE_BACKENDS.includes(p.backend as TranslateBackend) ? (p.backend as TranslateBackend) : current.backend,
          libreUrl: typeof p.libreUrl === "string" && p.libreUrl.length <= 512 ? p.libreUrl : current.libreUrl,
          deeplPlan: p.deeplPlan === "pro" || p.deeplPlan === "free" ? p.deeplPlan : current.deeplPlan,
        };
      },
    },
  ),
);
