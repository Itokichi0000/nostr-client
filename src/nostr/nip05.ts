// NIP-05（name@example.com）の確かめ。プロフィールの nip05 はだれでも好きに書けるので
// （「jack@cash.app」と書けば一覧では本人と見分けがつかない）、確かめられたものだけを呼び名として出す。
// 同じ組み合わせは 1 回だけ、同時に 3 つまで確かめる。家の中・このパソコンを指す名前には問い合わせない
import { useEffect, useState } from "react";

import { isPrivateHost } from "@/lib/relayUrl";
import { ndk } from "./ndk";

/** 確かめた結果（true：本人・false：違う・null：確かめられない） */
const results = new Map<string, boolean | null>();
const listeners = new Map<string, Set<() => void>>();
const waiting: string[] = [];
let running = 0;
const CONCURRENCY = 3;
const MAX_RESULTS = 5000;

const keyOf = (pubkey: string, nip05: string) => `${pubkey}:${nip05.toLowerCase()}`;

/** 問い合わせてよい形か（name@公開のドメイン） */
function checkable(nip05: string): boolean {
  const m = nip05.match(/^([a-z0-9._-]{1,64})@([a-z0-9.-]{1,253})$/i);
  return !!m && m[2].includes(".") && !isPrivateHost(m[2]);
}

function pump() {
  while (running < CONCURRENCY && waiting.length > 0) {
    const key = waiting.shift()!;
    const at = key.indexOf(":");
    const pubkey = key.slice(0, at);
    const nip05 = key.slice(at + 1);
    running += 1;
    ndk
      .getUser({ pubkey })
      .validateNip05(nip05)
      .catch(() => null)
      .then((ok) => {
        results.set(key, ok);
        if (results.size > MAX_RESULTS) results.delete(results.keys().next().value!);
        for (const fn of [...(listeners.get(key) ?? [])]) fn();
      })
      .finally(() => {
        running -= 1;
        pump();
      });
  }
}

/** 確かめた結果（まだなら確かめ始めて undefined）。nip05 がなければ undefined */
export function useNip05(pubkey: string, nip05: string | undefined): boolean | null | undefined {
  const trimmed = nip05?.trim() || undefined;
  const key = trimmed ? keyOf(pubkey, trimmed) : "";
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!trimmed || results.has(key) || !checkable(trimmed)) return;
    const fn = () => setTick((t) => t + 1);
    const set = listeners.get(key) ?? new Set();
    set.add(fn);
    listeners.set(key, set);
    if (!waiting.includes(key)) {
      waiting.push(key);
      pump();
    }
    return () => {
      set.delete(fn);
      if (set.size === 0) {
        listeners.delete(key);
        // まだ始めていなければ取りやめる（速くスクロールして通り過ぎた人の分は問い合わせない）
        const i = waiting.indexOf(key);
        if (i >= 0) waiting.splice(i, 1);
      }
    };
  }, [key, trimmed]);
  if (!trimmed) return undefined;
  return checkable(trimmed) ? results.get(key) : null;
}
