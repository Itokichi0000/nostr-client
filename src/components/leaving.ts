// 並んでいるもの（添付・送る前の写真・スタンプの札）から外したものを、消える動き（Vanish）のあいだだけ前の場所に残す。
// データはすぐ外す（送るもの・数えるものには入らない）。ここが持つのは、見た目のための写しだけ。
// 動かすかは呼ぶ側が決める（enabled。読み込みで並びが替わっただけ・使い回した行では動かさない）。
// 「視差効果を減らす」の人には、Vanish がすぐ onGone を呼ぶので、写しはすぐ消える
import { useCallback, useState } from "react";

export type Shown<T> = { item: T; key: string; gone: boolean };

/**
 * items の並びに、外したばかりのもの（gone）を前の位置に混ぜて返す。gone のものを <Vanish gone onGone={() => drop(key)}> で描く。
 * keyOf は、同じものなら同じ文字を返すこと（並び替え・外すで変わらないもの）
 */
export function useLeaving<T>(items: T[], keyOf: (item: T) => string, enabled = true) {
  const [prev, setPrev] = useState(items);
  const [ghosts, setGhosts] = useState<{ item: T; key: string; index: number }[]>([]);
  if (prev !== items) {
    setPrev(items);
    const now = new Set(items.map(keyOf));
    const kept = ghosts.filter((g) => !now.has(g.key));
    const left = enabled ? prev.flatMap((item, index) => (now.has(keyOf(item)) ? [] : [{ item, key: keyOf(item), index }])) : [];
    if (left.length > 0 || kept.length !== ghosts.length) setGhosts([...kept.filter((g) => !left.some((l) => l.key === g.key)), ...left]);
  }
  const drop = useCallback((key: string) => setGhosts((list) => list.filter((g) => g.key !== key)), []);
  /** 消えている途中のものを全部外す（並び全体を一緒に消すとき） */
  const clear = useCallback(() => setGhosts([]), []);
  const shown: Shown<T>[] = items.map((item) => ({ item, key: keyOf(item), gone: false }));
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) shown.splice(Math.min(g.index, shown.length), 0, { item: g.item, key: g.key, gone: true });
  return { shown, drop, clear };
}
