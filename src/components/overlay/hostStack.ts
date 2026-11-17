// 下から出るメニュー（ActionSheet）と知らせ（Toast）の置き場を、いちばん上の画面に出すためのしくみ。
//
// iPhone では、画面ごと上に重ねるシート（投稿画面の presentation: "modal"、Zap の formSheet）の上に、
// ルートに置いた置き場を出せない。Modal はシートを出している画面からはもう出せず（何も出ない）、
// ふつうの View はシートの下に隠れる。投稿画面の「そのほかの道具」や、投稿できなかったときの知らせが
// iPhone でだけ見えていなかった（Mac・Web 版はシートにならないので気づかなかった）。
//
// シートの画面にも <ScreenOverlays />（ScreenOverlays.tsx）を置き、あとから置いた（いちばん上の）置き場だけが描く。
// 中身（どのメニュー・どの知らせか）は置き場の外の store にあるので、シートを閉じればルートの置き場が続きを描く
import { useEffect, useState } from "react";
import { create } from "zustand";

const useStacks = create<Record<string, number[]>>(() => ({}));
let seq = 0;

/** この置き場が、同じ種類の置き場のうちいちばん上（あとから置いたもの）か */
export function useTopHost(kind: "sheet" | "toast" | "fx"): boolean {
  const [id] = useState(() => ++seq);
  useEffect(() => {
    useStacks.setState((s) => ({ [kind]: [...(s[kind] ?? []), id] }));
    return () => useStacks.setState((s) => ({ [kind]: (s[kind] ?? []).filter((x) => x !== id) }));
  }, [kind, id]);
  return useStacks((s) => {
    const stack = s[kind];
    return !!stack && stack[stack.length - 1] === id;
  });
}
