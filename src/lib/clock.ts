// 「3m」「2h」などの相対時刻を、開きっぱなしでも古くならないように 1 分ごとに更新する
import { create } from "zustand";

const nowSec = () => Math.floor(Date.now() / 1000);
const useClockStore = create<{ minute: number }>()(() => ({ minute: Math.floor(nowSec() / 60) }));

let started = false;
function start() {
  if (started) return;
  started = true;
  setInterval(() => {
    const minute = Math.floor(nowSec() / 60);
    if (useClockStore.getState().minute !== minute) useClockStore.setState({ minute });
  }, 15_000);
}

/** いまの時刻（秒）。1 分ごとに再描画する */
export function useNow(): number {
  start();
  useClockStore((s) => s.minute);
  return nowSec();
}

/**
 * いまの時刻（秒）を分にそろえたもの。同じ分のあいだは同じ値を返す。
 * useMemo・useCallback の依存に使うとき（消える投稿の判断など）はこちら。useNow は描くたびに新しい秒を返すので、
 * 依存に入れると描くたびに作り直しになる（一覧の絞り込みが、新着が届くたびに全部やり直しになっていた）
 */
export function useMinuteNow(): number {
  start();
  return useClockStore((s) => s.minute) * 60;
}
