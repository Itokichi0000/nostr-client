// 投稿画面の「#」の候補。自分が使ったタグ（この端末だけ）・フォローしているタグ・ホームで見かけるタグから出す
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { kv } from "./kv";

const KEY = "noroshi.hashtags.used";
const MAX = 40;
const TAG = /^[^\s!@#$%^&*()=+./,[{\]};:'"?><]{1,40}$/u;

function load(): string[] {
  try {
    const v = JSON.parse(kv.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && TAG.test(x)).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export const useUsedHashtags = create<{ tags: string[] }>()(() => ({ tags: load() }));

/** 本文のハッシュタグ（大文字・小文字はそのまま。actions.ts の HASHTAG と同じ形） */
const IN_TEXT = /(?<=\s|^)#([^\s!@#$%^&*()=+./,[{\]};:'"?><]{1,40})/g;

/** 投稿に使ったタグを覚える（新しいものを前に） */
export function rememberHashtags(content: string) {
  const used = [...content.matchAll(IN_TEXT)].map((m) => m[1]);
  if (!used.length) return;
  const lower = new Set(used.map((t) => t.toLowerCase()));
  const tags = [...used, ...useUsedHashtags.getState().tags.filter((t) => !lower.has(t.toLowerCase()))].slice(0, MAX);
  useUsedHashtags.setState({ tags });
  kv.setItem(KEY, JSON.stringify(tags));
}

export const forgetHashtags = () => {
  useUsedHashtags.setState({ tags: [] });
  kv.removeItem(KEY);
};

/** カーソルの直前が「#タグ」のときは、その途中まで（候補を出す）。「#」だけなら空文字 */
export function hashtagQuery(text: string, cursor: number): string | null {
  const m = text.slice(0, cursor).match(/(^|\s)#([^\s#!@$%^&*()=+./,[{\]};:'"?><]{0,40})$/u);
  return m ? m[2] : null;
}

/** よく見かけるタグ（ホームに読み込んだ投稿の t タグを数える） */
export function tagsInEvents(events: NDKEvent[], limit = 200): string[] {
  const count = new Map<string, number>();
  for (const e of events.slice(0, limit))
    for (const t of e.tags) if (t[0] === "t" && t[1] && TAG.test(t[1])) count.set(t[1].toLowerCase(), (count.get(t[1].toLowerCase()) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
}

/** 候補を並べる：使ったタグ → フォローしているタグ → よく見かけるタグ。同じタグ（大文字・小文字の違い）は 1 つ */
export function hashtagCandidates(query: string, sources: string[][], max = 8): string[] {
  const q = query.toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of sources)
    for (const t of list) {
      const k = t.toLowerCase();
      if (seen.has(k) || !k.startsWith(q) || k === q) continue;
      seen.add(k);
      out.push(t);
      if (out.length >= max) return out;
    }
  return out;
}
