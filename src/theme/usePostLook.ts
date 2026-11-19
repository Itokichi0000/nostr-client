// いまの着せ替えと、画面ごとの見た目（theme/uiStyle.ts）で決まる投稿の見た目（theme/postLook.ts）
import { useMemo } from "react";

import { usePrefs } from "@/lib/prefs";
import { MOCHI_LOOK, POP_LOOK, type PostLook } from "./postLook";
import { useSkin } from "./ThemeProvider";

/** 組み合わせごとに同じものを返す（一覧の行ごとに作らない） */
const looks = new Map<string, PostLook>();

export function usePostLook(): PostLook {
  const { pop } = useSkin();
  const flatPost = usePrefs((p) => p.uiStyle.post === "simple");
  const flatActions = usePrefs((p) => p.uiStyle.actions === "simple");
  return useMemo(() => {
    const key = `${pop ? 1 : 0}${flatPost ? 1 : 0}${flatActions ? 1 : 0}`;
    let look = looks.get(key);
    if (!look) {
      const base = pop ? POP_LOOK : MOCHI_LOOK;
      look = {
        ...base,
        layout: flatPost ? "flat" : base.layout,
        frame: flatPost ? "flat" : base.frame,
        action: flatActions ? "flat" : base.action,
        reaction: flatActions ? "flat" : base.reaction,
      };
      looks.set(key, look);
    }
    return look;
  }, [pop, flatPost, flatActions]);
}
