// 設定の「投稿の並べ方」「投稿のボタン」（theme/uiStyle.ts）で決まる投稿の見た目（theme/postLook.ts）
import { useMemo } from "react";

import { usePrefs } from "@/lib/prefs";
import { MOCHI_LOOK, type PostLook } from "./postLook";

/** 組み合わせごとに同じものを返す（一覧の行ごとに作らない） */
const looks = new Map<string, PostLook>();

export function usePostLook(): PostLook {
  const flatPost = usePrefs((p) => p.uiStyle.post === "simple");
  const flatActions = usePrefs((p) => p.uiStyle.actions === "simple");
  return useMemo(() => {
    const key = `${flatPost ? 1 : 0}${flatActions ? 1 : 0}`;
    let look = looks.get(key);
    if (!look) {
      look = {
        ...MOCHI_LOOK,
        layout: flatPost ? "flat" : MOCHI_LOOK.layout,
        frame: flatPost ? "flat" : MOCHI_LOOK.frame,
        action: flatActions ? "flat" : MOCHI_LOOK.action,
        reaction: flatActions ? "flat" : MOCHI_LOOK.reaction,
      };
      looks.set(key, look);
    }
    return look;
  }, [flatPost, flatActions]);
}
