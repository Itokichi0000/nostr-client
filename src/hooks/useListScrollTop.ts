// 一覧の ref を作り、タブをもう一度押したとき（下のメニュー・パソコンの左のメニュー）に先頭へ戻す。
// NoteList・通知・DM の一覧はそれぞれで持っている。プロフィールの「画像」「Zap」のタブなど、ほかの一覧はこれを使う
import { useScrollToTop } from "expo-router";
import { useRef } from "react";

import { glideToTop, type TopScrollable } from "@/lib/glideTop";

import { useScrollTopSignal } from "@/lib/scrollTopSignal";


export function useListScrollTop<T extends TopScrollable>() {
  const ref = useRef<T>(null);
  // 遠いときは近くまで一気に移ってからすべらせる（lib/glideTop.ts）
  const tabTopRef = useRef({ scrollToTop: () => glideToTop(ref.current) });
  useScrollToTop(tabTopRef);
  useScrollTopSignal(() => glideToTop(ref.current));
  return ref;
}
