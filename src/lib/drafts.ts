// 下書き（いくつでも残せる）と、最近の検索。どちらも端末の中にだけ保存する
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { kv } from "./kv";

export type SavedDraft = {
  id: string;
  text: string;
  /** 候補から選んだメンション（「@名前」→ 公開鍵） */
  mentions: [string, string][];
  /** 最後に書いた時刻（秒） */
  at: number;
};

/** 下書きはこれだけ残す（古いものから消える） */
const MAX_DRAFTS = 30;
/** 最近の検索はこれだけ残す */
const MAX_SEARCHES = 12;

type Store = {
  drafts: SavedDraft[];
  searches: string[];
  /** 下書きに残す（同じ id なら書き換える）。空なら残さない */
  keepDraft: (d: Omit<SavedDraft, "id" | "at"> & { id?: string }) => void;
  removeDraft: (id: string) => void;
  pushSearch: (q: string) => void;
  removeSearch: (q: string) => void;
  clearSearches: () => void;
};

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const useDrafts = create<Store>()(
  persist(
    (set) => ({
      drafts: [],
      searches: [],
      keepDraft: ({ id, text, mentions }) =>
        set((s) => {
          if (!text.trim()) return s;
          const item: SavedDraft = { id: id ?? newId(), text, mentions, at: Math.floor(Date.now() / 1000) };
          return { drafts: [item, ...s.drafts.filter((d) => d.id !== item.id)].slice(0, MAX_DRAFTS) };
        }),
      removeDraft: (id) => set((s) => ({ drafts: s.drafts.filter((d) => d.id !== id) })),
      pushSearch: (q) =>
        set((s) => {
          const t = q.trim();
          if (!t) return s;
          return { searches: [t, ...s.searches.filter((x) => x !== t)].slice(0, MAX_SEARCHES) };
        }),
      removeSearch: (q) => set((s) => ({ searches: s.searches.filter((x) => x !== q) })),
      clearSearches: () => set({ searches: [] }),
    }),
    { name: "sats-os-nostr.drafts", storage: createJSONStorage(() => kv), version: 1 },
  ),
);
