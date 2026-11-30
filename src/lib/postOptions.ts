// 投稿まわりの設定（Amethyst・通知と投稿のまとまり）：アプリの名前（NIP-89 の client タグ）・書き直しの出し方（kind 1010）・
// 下書きをほかの端末とそろえる（NIP-37）。prefs.ts とは別に、この端末に置く（設定 → 投稿）
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { kv } from "./kv";

/** 書き直しの出し方：編集として出す（kind 1010。いいね・返信が残る）／消して出し直す（kind 5 と新しい投稿） */
export type EditMode = "edit" | "rewrite";

type PostOptions = {
  /** 投稿にアプリの名前（Noroshi）を付ける（NIP-89 の client タグ）。どのアプリから書いたかがほかの人にわかる。初めはオン（設定 → 投稿 で外せる） */
  clientTag: boolean;
  /** 書き直しの初めの出し方 */
  editMode: EditMode;
  /** 下書きを自分あてに暗号化してリレーに置き、ほかの端末でも開けるようにする（NIP-37、kind 31234） */
  syncDrafts: boolean;
  set: (p: Partial<Omit<PostOptions, "set">>) => void;
};

const DEFAULTS = { clientTag: true, editMode: "edit" as EditMode, syncDrafts: false };

/** 他の版・壊れた値を初めの値に戻す */
function clean(v: unknown): typeof DEFAULTS {
  const p = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    clientTag: typeof p.clientTag === "boolean" ? p.clientTag : DEFAULTS.clientTag,
    editMode: p.editMode === "rewrite" || p.editMode === "edit" ? p.editMode : DEFAULTS.editMode,
    syncDrafts: typeof p.syncDrafts === "boolean" ? p.syncDrafts : DEFAULTS.syncDrafts,
  };
}

export const usePostOptions = create<PostOptions>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      set: (p) => set((s) => clean({ ...s, ...p })),
    }),
    {
      name: "noroshi.postOptions",
      storage: createJSONStorage(() => kv),
      version: 1,
      partialize: ({ set: _set, ...rest }) => rest,
      merge: (persisted, current) => ({ ...current, ...clean(persisted) }),
    },
  ),
);
