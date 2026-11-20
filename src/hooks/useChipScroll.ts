// 横に並べた札（タブ・絞り込み）の列で、選んでいる札を見えるところまですべらせる。
// 一覧を横にはらってとなりへ移ったとき（FeedSwipe）、選んだ札が画面の外に出たままにならないように。
// 使い方：ScrollView の ref に attach と onLayout、札ごとに measure(id) を onLayout に渡す（位置を自分で測っているときは place）。
// 返す名前に「ref」を使わない（React Compiler の lint が、呼ぶ側の描くところで ref を読んだことにする）
import { useCallback, useEffect, useRef, useState } from "react";
import type { LayoutChangeEvent, ScrollView } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

export function useChipScroll(current: string) {
  const reduced = useReducedMotion();
  // ScrollView は callback ref で受ける
  const [view, setView] = useState<ScrollView | null>(null);
  const spots = useRef(new Map<string, { x: number; width: number }>());
  const viewWidth = useRef(0);
  const placed = useRef(false);
  // 測り終えたら、もう一度合わせる（開いたときに選んでいる札が奥にあるとき）
  const [measured, setMeasured] = useState(0);
  useEffect(() => {
    const at = spots.current.get(current);
    if (!view || !at || viewWidth.current === 0) return;
    const x = Math.max(0, at.x - (viewWidth.current - at.width) / 2);
    // 開いた直後（はじめて合わせるとき）は動かさずに置く
    view.scrollTo({ x, animated: !reduced && placed.current });
    placed.current = true;
  }, [current, measured, reduced, view]);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    viewWidth.current = e.nativeEvent.layout.width;
    setMeasured((n) => n + 1);
  }, []);
  /** 札の位置を覚える（札の onLayout から） */
  const place = useCallback((id: string, x: number, width: number) => {
    spots.current.set(id, { x, width });
    setMeasured((n) => n + 1);
  }, []);
  const measure = useCallback((id: string) => (e: LayoutChangeEvent) => place(id, e.nativeEvent.layout.x, e.nativeEvent.layout.width), [place]);
  return { attach: setView, onLayout, measure, place };
}
