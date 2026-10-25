// スタンプを送った瞬間の演出（Mac 版のレトロ表示）：送ったスタンプが画面に舞い、「+1 〜 を送りました」の吹き出しが出る
import { create } from "zustand";

export type Burst = { id: number; label: string; url?: string };

let seq = 0;
/** 一度に出しておく演出の数の上限（連打しても重くならないように） */
const MAX_BURSTS = 3;

export const useBursts = create<{ bursts: Burst[] }>()(() => ({ bursts: [] }));

export function burstStamp(label: string, url?: string) {
  const burst = { id: ++seq, label, url };
  useBursts.setState((s) => ({ bursts: [...s.bursts, burst].slice(-MAX_BURSTS) }));
}

export function endBurst(id: number) {
  useBursts.setState((s) => ({ bursts: s.bursts.filter((b) => b.id !== id) }));
}
