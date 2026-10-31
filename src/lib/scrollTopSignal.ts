// パソコンの広い画面の左のメニューで、いま開いている画面（ホーム・通知・DM・メニュー・マイページ）をもう一度押したら、先頭へ戻す。
// スマホの下のメニューは、タブの「もう一度押す」（tabPress）で一覧が先頭へ戻る（expo-router の useScrollToTop）。
// 左のメニューはタブを押すのではなく画面を開くだけなので、同じことをこの知らせで伝える
import { useIsFocused } from "expo-router";
import { useEffect, useRef } from "react";

const listeners = new Set<() => void>();

/** いま見えている画面の一覧を先頭へ戻すよう知らせる */
export function requestScrollTop() {
  // 聞き手の側で外して付け直しても止まらないよう、写しを回す
  for (const fn of [...listeners]) fn();
}

/** 知らせを受けたら fn（先頭へ戻す）を呼ぶ。見えている画面のときだけ */
export function useScrollTopSignal(fn: () => void) {
  const focused = useIsFocused();
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => {
    if (!focused) return;
    const on = () => latest.current();
    listeners.add(on);
    return () => {
      listeners.delete(on);
    };
  }, [focused]);
}
