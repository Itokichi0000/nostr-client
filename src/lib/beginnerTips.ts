// はじめての人への小さな案内（自己紹介のカード・鍵の控えの札など）を、閉じた・済ませたことをアカウントごとに覚える。
// 端末の中だけ（リレーに出さない）。ログアウト・アカウントを消すときに forgetBeginnerTips で消す
import { create } from "zustand";

import { kv } from "./kv";

/** 案内の名前。足すときはここに足す */
export type TipId = "hello" | "newAccount" | "keyNotBackedUp" | "zapIntro";

const keyOf = (pubkey: string) => `noroshi.tips.${pubkey}`;

type State = { done: Record<string, TipId[]> };

const useTips = create<State>(() => ({ done: {} }));

function read(pubkey: string): TipId[] {
  try {
    const raw = kv.getItem(keyOf(pubkey));
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? (v.filter((x) => typeof x === "string") as TipId[]) : [];
  } catch {
    return [];
  }
}

function load(pubkey: string): TipId[] {
  const cur = useTips.getState().done[pubkey];
  if (cur) return cur;
  const list = read(pubkey);
  useTips.setState((s) => ({ done: { ...s.done, [pubkey]: list } }));
  return list;
}

/** その案内を済ませたか（閉じた・やった）。pubkey がなければ済んだことにする（出さない） */
export function useTipDone(pubkey: string | null | undefined, id: TipId): boolean {
  return useTips((s) => {
    if (!pubkey) return true;
    const list = s.done[pubkey] ?? null;
    if (list) return list.includes(id);
    // はじめて読むとき（描いている途中で置き場を書かないよう、読むだけ）
    return read(pubkey).includes(id);
  });
}

export function markTip(pubkey: string, id: TipId, done = true): void {
  const list = load(pubkey);
  const next = done ? (list.includes(id) ? list : [...list, id]) : list.filter((x) => x !== id);
  kv.setItem(keyOf(pubkey), JSON.stringify(next));
  useTips.setState((s) => ({ done: { ...s.done, [pubkey]: next } }));
}

export function isTipDone(pubkey: string, id: TipId): boolean {
  return load(pubkey).includes(id);
}

export function forgetBeginnerTips(pubkey: string): void {
  kv.removeItem(keyOf(pubkey));
  useTips.setState((s) => {
    const done = { ...s.done };
    delete done[pubkey];
    return { done };
  });
}
