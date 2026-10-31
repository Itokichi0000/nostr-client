// 最近やりとりした人（Amethyst・細かい動き（書く））。投稿画面の @ の候補で、スレッドの人の次に先に出す。
// 覚えるのは、@ の候補から選んだ人・返信した相手（アカウントごと、新しい順に 30 人。この端末だけ。ログアウトで消す）
import { kv } from "./kv";

const MAX = 30;
const HEX64 = /^[0-9a-f]{64}$/;
const key = (me: string) => `noroshi.mentionHistory.${me}`;

const cache = new Map<string, string[]>();

/** その人の、最近やりとりした人（新しい順） */
export function recentMentioned(me: string | null | undefined): string[] {
  if (!me) return [];
  const hit = cache.get(me);
  if (hit) return hit;
  let list: string[] = [];
  try {
    const v: unknown = JSON.parse(kv.getItem(key(me)) ?? "[]");
    if (Array.isArray(v)) list = v.filter((x): x is string => typeof x === "string" && HEX64.test(x)).slice(0, MAX);
  } catch {}
  cache.set(me, list);
  return list;
}

/** 選んだ・返信した人を先頭に足す（自分は入れない） */
export function rememberMentioned(me: string | null | undefined, people: string[]) {
  if (!me) return;
  const add = people.filter((p) => HEX64.test(p) && p !== me);
  if (add.length === 0) return;
  const next = [...new Set([...add, ...recentMentioned(me)])].slice(0, MAX);
  cache.set(me, next);
  try {
    kv.setItem(key(me), JSON.stringify(next));
  } catch {}
}

/** ログアウトで消す（nostr/forgetAccount.ts） */
export function forgetMentioned(me: string) {
  cache.delete(me);
  try {
    kv.removeItem(key(me));
  } catch {}
}
