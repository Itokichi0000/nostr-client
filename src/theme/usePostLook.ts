// 設定の「投稿の並べ方」「投稿のボタン」（theme/uiStyle.ts）で決まる投稿の見た目（theme/postLook.ts）
import { usePrefs } from "@/lib/prefs";
import { MOCHI_LOOK, type PostLook } from "./postLook";

/** 組み合わせごとに同じものを返す（一覧の行ごとに作らない）。番号は 並べ方がシンプル(2) ＋ ボタンがシンプル(1) */
const LOOKS: readonly PostLook[] = [0, 1, 2, 3].map((n) => {
  const flatPost = (n & 2) !== 0;
  const flatActions = (n & 1) !== 0;
  return {
    ...MOCHI_LOOK,
    layout: flatPost ? "flat" : MOCHI_LOOK.layout,
    frame: flatPost ? "flat" : MOCHI_LOOK.frame,
    action: flatActions ? "flat" : MOCHI_LOOK.action,
    reaction: flatActions ? "flat" : MOCHI_LOOK.reaction,
  };
});

/** 一覧の行の部品ごとに何度も呼ばれるので、置き場の見張りは 1 つ・選ぶのは数 1 つだけ（設定が変わるたびの計算を減らす） */
const lookIndex = (p: { uiStyle: { post: string; actions: string } }) => (p.uiStyle.post === "simple" ? 2 : 0) + (p.uiStyle.actions === "simple" ? 1 : 0);

export function usePostLook(): PostLook {
  return LOOKS[usePrefs(lookIndex)];
}
