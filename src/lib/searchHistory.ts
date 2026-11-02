// 最近さがした言葉と、最近見たプロフィール（X・Instagram の「最近の検索」）。この端末の中だけに置き、リレーには出さない。ログアウトで消す
import { create } from "zustand";

import { kv } from "./kv";
import { findSecret } from "./secretText";

const KEY = "noroshi.search.history";
const PEOPLE_KEY = "noroshi.search.people";
/** 覚えておく数 */
const MAX = 20;
const MAX_PEOPLE = 12;
const HEX64 = /^[0-9a-f]{64}$/;

function load(key: string, ok: (x: unknown) => x is string, max: number): string[] {
  try {
    const v = JSON.parse(kv.getItem(key) ?? "[]");
    if (!Array.isArray(v)) return [];
    const list = v.filter(ok).slice(0, max);
    // 前の版で残した秘密鍵は、保存したものからも消す
    if (v.some((x) => typeof x === "string" && findSecret(x))) store(key, list);
    return list;
  } catch {
    return [];
  }
}
// 秘密鍵（nsec1…）を貼りまちがえて検索したものは、前の版で残っていても読まない
const isQuery = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200 && !findSecret(x);
const isPubkey = (x: unknown): x is string => typeof x === "string" && HEX64.test(x);

export const useSearchHistory = create<{ items: string[]; people: string[] }>()(() => ({
  items: load(KEY, isQuery, MAX),
  people: load(PEOPLE_KEY, isPubkey, MAX_PEOPLE),
}));

function store(key: string, list: string[]) {
  if (list.length) kv.setItem(key, JSON.stringify(list));
  else kv.removeItem(key);
}

function save(items: string[]) {
  useSearchHistory.setState({ items });
  store(KEY, items);
}

function savePeople(people: string[]) {
  useSearchHistory.setState({ people });
  store(PEOPLE_KEY, people);
}

/** さがした言葉を、いちばん上に足す（同じものは上へ動かす） */
export function rememberSearch(q: string) {
  const text = q.trim().slice(0, 200);
  // 秘密鍵は、この端末にも残さない（画面で止めそこねたときの最後の止め）
  if (!text || findSecret(q)) return;
  save([text, ...useSearchHistory.getState().items.filter((x) => x !== text)].slice(0, MAX));
}

export const forgetSearch = (q: string) => save(useSearchHistory.getState().items.filter((x) => x !== q));

/** 開いたプロフィールを、最近見た人のいちばん前に足す */
export function rememberProfileView(pubkey: string) {
  if (!HEX64.test(pubkey)) return;
  const people = useSearchHistory.getState().people;
  if (people[0] === pubkey) return;
  savePeople([pubkey, ...people.filter((p) => p !== pubkey)].slice(0, MAX_PEOPLE));
}

export const forgetProfileView = (pubkey: string) => savePeople(useSearchHistory.getState().people.filter((p) => p !== pubkey));

/** 最近の検索と、最近見た人をすべて消す */
export function clearSearchHistory() {
  save([]);
  savePeople([]);
}
