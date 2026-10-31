// 絵文字のピッカーで、パックの並びを開いているか・たたんでいるか（この端末だけに覚える）。
// パックがいくつもあると、全部の絵を一度に読むと重い。はじめは上の 2 つだけ開き、ほかはたたんでおく（開いた並びの絵だけ読む）
import { create } from "zustand";

import { kv } from "@/lib/kv";

const KEY = "noroshi.emojiPackOpen";
/** はじめから開いておくパックの数 */
export const OPEN_FIRST = 2;
const MAX = 200;

function load(): Record<string, boolean> {
  try {
    const v: unknown = JSON.parse(kv.getItem(KEY) ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k, x]) => k.length <= 300 && typeof x === "boolean").slice(-MAX)) as Record<string, boolean>;
  } catch {
    return {};
  }
}

export const usePackFold = create<{ open: Record<string, boolean> }>()(() => ({ open: load() }));

export function setPackOpen(coord: string, open: boolean) {
  const next = { ...usePackFold.getState().open, [coord]: open };
  const keys = Object.keys(next);
  if (keys.length > MAX) for (const k of keys.slice(0, keys.length - MAX)) delete next[k];
  usePackFold.setState({ open: next });
  try {
    kv.setItem(KEY, JSON.stringify(next));
  } catch {}
}

/** このパックの並びを開くか（自分で開け閉めしたものはそのとおり。ほかは上から OPEN_FIRST 個だけ開く） */
export const packIsOpen = (open: Record<string, boolean>, coord: string, index: number) => (Object.hasOwn(open, coord) ? open[coord] : index < OPEN_FIRST);
