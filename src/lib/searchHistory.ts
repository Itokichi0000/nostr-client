// 最近さがした言葉（X・Instagram の「最近の検索」）。この端末の中だけに置き、リレーには出さない。ログアウトで消す
import { create } from "zustand";

import { kv } from "./kv";

const KEY = "noroshi.search.history";
/** 覚えておく数 */
const MAX = 20;

function load(): string[] {
  try {
    const v = JSON.parse(kv.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 200).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export const useSearchHistory = create<{ items: string[] }>()(() => ({ items: load() }));

function save(items: string[]) {
  useSearchHistory.setState({ items });
  if (items.length) kv.setItem(KEY, JSON.stringify(items));
  else kv.removeItem(KEY);
}

/** さがした言葉を、いちばん上に足す（同じものは上へ動かす） */
export function rememberSearch(q: string) {
  const text = q.trim().slice(0, 200);
  if (!text) return;
  save([text, ...useSearchHistory.getState().items.filter((x) => x !== text)].slice(0, MAX));
}

export const forgetSearch = (q: string) => save(useSearchHistory.getState().items.filter((x) => x !== q));
export const clearSearchHistory = () => save([]);
