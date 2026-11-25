// 自分の投稿のうち、一覧には先に出したが、まだリレーに届いていないもの（送信の取り消しを待っている・上げている途中）。
// 一覧の行（PostFrame）はこのあいだ淡く出し、届いたら濃くする（いいね・リポストの Pending と同じ「押した瞬間 → 届いた」の見分け）。
// 行ごとに自分の id の真偽だけを読む（zustand の選び方。ほかの投稿が増えても描き直さない）
import { create } from "zustand";

/** 覚えておく上限（失敗・取り消しで外し忘れても増え続けないように） */
const MAX = 50;

const useInFlightStore = create<{ ids: Record<string, true> }>()(() => ({ ids: {} }));

export function markInFlight(id: string): void {
  useInFlightStore.setState((s) => {
    const keys = Object.keys(s.ids);
    const ids: Record<string, true> = {};
    for (const k of keys.slice(Math.max(0, keys.length - MAX + 1))) ids[k] = true;
    ids[id] = true;
    return { ids };
  });
}

export function clearInFlight(id: string): void {
  if (!Object.hasOwn(useInFlightStore.getState().ids, id)) return;
  useInFlightStore.setState((s) => {
    const ids = { ...s.ids };
    delete ids[id];
    return { ids };
  });
}

export const isInFlight = (id: string | undefined): boolean => !!id && Object.hasOwn(useInFlightStore.getState().ids, id);

export const useInFlight = (id: string | undefined): boolean => useInFlightStore((s) => !!id && Object.hasOwn(s.ids, id));
