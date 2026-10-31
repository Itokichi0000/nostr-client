// ホームの空の演出（Zap の花火・ブロックの流れ星）の順番待ち。
// 空が見えていないあいだに届いたものは溜めておき、ホームに戻ったときに 1 つずつ上げる
import { create } from "zustand";

import type { SeasonalEvent } from "./seasonal";

export type SkyShow =
  | { id: string; kind: "firework"; sats: number; from?: string }
  | { id: string; kind: "meteor"; height: number }
  // 季節の行事（lib/seasonal.ts）。count は除夜の鐘の数（大晦日だけ）
  | { id: string; kind: "seasonal"; event: SeasonalEvent; count?: number };

/** 溜めておく数の上限（たくさん溜まっても、新しいものから見せる） */
const MAX_QUEUE = 6;

export const useSkyShows = create<{ queue: SkyShow[] }>()(() => ({ queue: [] }));

const shown = new Set<string>();

export function enqueueSkyShow(show: SkyShow) {
  if (shown.has(show.id)) return;
  shown.add(show.id);
  useSkyShows.setState((s) => ({ queue: [...s.queue, show].slice(-MAX_QUEUE) }));
}

/** 次の演出を取り出す */
export function takeSkyShow(): SkyShow | undefined {
  const [next, ...rest] = useSkyShows.getState().queue;
  if (next) useSkyShows.setState({ queue: rest });
  return next;
}
