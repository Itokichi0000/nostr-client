// NIP-05（name@example.com）の確かめ。プロフィールの nip05 はだれでも好きに書けるので
// （「jack@cash.app」と書けば一覧では本人と見分けがつかない）、確かめられたものだけを呼び名として出す。
// 同じ組み合わせは 1 回だけ、同時に 3 つまで確かめる。家の中・このパソコンを指す名前には問い合わせない
import { useEffect, useState } from "react";

import { isPrivateHost } from "@/lib/relayUrl";
import { fetchNoRedirect, timeoutSignal } from "@/lib/safeFetch";
import { ndk } from "./ndk";

/** NIP-05 の返事（nostr.json）を読む大きさの上限 */
const NIP05_MAX_BYTES = 64 * 1024;

export type Nip05Answer = { name: string; host: string; pubkey: string; json: Record<string, unknown> };

/**
 * name@example.com（name のない example.com は _@example.com）の持ち主の公開鍵を、nostr.json を自分で読んで調べる。
 * https の公開の場所だけ・転送なし・10 秒・64KB まで。見つからなければ null。
 * NDK の getUserFromNip05 は使わない（ndk.httpFetch を Zap の LNURL のための fetch にしているので、nostr.json の返事を
 * 「Zap に使えない」として捨て、いつも見つからなかった。wallet.ts の zapFetch）
 */
export async function lookupNip05(address: string): Promise<Nip05Answer | null> {
  const s = address.trim();
  const m = (s.includes("@") ? s : `_@${s}`).match(/^([a-z0-9._+-]{1,64})@([a-z0-9.-]{1,253})$/i);
  if (!m || !m[2].includes(".") || isPrivateHost(m[2])) return null;
  const name = m[1].toLowerCase();
  const host = m[2].toLowerCase();
  let json: Record<string, unknown> | null = null;
  try {
    const res = await fetchNoRedirect(`https://${host}/.well-known/nostr.json?name=${encodeURIComponent(name)}`, { signal: timeoutSignal(10_000) });
    const text = res.ok && Number(res.headers.get("content-length") ?? 0) <= NIP05_MAX_BYTES ? await res.text() : "";
    if (text && text.length <= NIP05_MAX_BYTES) {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) json = parsed as Record<string, unknown>;
    }
  } catch {
    json = null;
  }
  if (!json) return null;
  const names = json.names && typeof json.names === "object" ? (json.names as Record<string, unknown>) : {};
  const found = Object.hasOwn(names, name) ? names[name] : undefined;
  const pubkey = typeof found === "string" ? found.toLowerCase() : "";
  return /^[0-9a-f]{64}$/.test(pubkey) ? { name, host, pubkey, json } : null;
}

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
