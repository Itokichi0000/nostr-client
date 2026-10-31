// 一覧（タイムライン・スレッド）の中の投稿の頭まで戻すしくみ。長い投稿を「閉じる」でたたむとき、
// 下のほうで押すと、縮んだぶん一覧が下の投稿へ飛んで、読んでいた場所を見失っていた
// （Amethyst も、たたむ前に投稿の上の端まで一覧を戻す：ExpandedTextGutter.kt の revealNoteTop）
import { createContext, useContext } from "react";

/** id の投稿の頭が画面より上に隠れていたら、頭が見えるところまで一覧を戻す */
export type RevealTop = (id: string) => void;

export const RevealTopContext = createContext<RevealTop | null>(null);

/** いま描いている一覧の「頭へ戻す」（一覧の外では null） */
export function useRevealTop(): RevealTop | null {
  return useContext(RevealTopContext);
}
