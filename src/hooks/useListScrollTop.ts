// 一覧の ref を作り、タブをもう一度押したとき（下のメニュー・パソコンの左のメニュー）に先頭へ戻す。
// NoteList・通知・DM の一覧はそれぞれで持っている。プロフィールの「画像」「Zap」のタブなど、ほかの一覧はこれを使う
import { useScrollToTop } from "expo-router";
import { useRef } from "react";

import { useScrollTopSignal } from "@/lib/scrollTopSignal";

type Scrollable = { scrollToOffset: (p: { offset: number; animated?: boolean }) => void };

export function useListScrollTop<T extends Scrollable>() {
  const ref = useRef<T>(null);
  useScrollToTop(ref);
  useScrollTopSignal(() => ref.current?.scrollToOffset({ offset: 0, animated: true }));
  return ref;
}
