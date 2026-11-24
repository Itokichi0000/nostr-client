// NIP-05（name@example.com）の確かめ。プロフィールの nip05 はだれでも好きに書けるので
// （「jack@cash.app」と書けば一覧では本人と見分けがつかない）、確かめられたものだけを呼び名として出す。
// 同じ組み合わせは 1 回だけ、同時に 3 つまで確かめる。家の中・このパソコンを指す名前には問い合わせない
import { useEffect, useState } from "react";

import { kv } from "@/lib/kv";
import { isPrivateHost } from "@/lib/relayUrl";
import { fetchNoRedirect, timeoutSignal } from "@/lib/safeFetch";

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

/**
 * 確かめた結果を端末に覚える（起動のたびに、見えた人全員の nostr.json を問い合わせ直さない）。
 * 前は NDK の確かめ（validateNip05）が端末のキャッシュに覚えていたが、時間・大きさの上限がなく、転送も受けていたので、
 * 相手のサーバーが巨大な返事・返事をしないことで画面を止められた（2026-11-03）。いまは lookupNip05 だけを使う
 */
const STORE_KEY = "noroshi.nip05.v1";
/** 本人と確かめたものは 3 日、違う・確かめられないものは 6 時間で問い合わせ直す */
const KEEP_OK_SEC = 3 * 86400;
const KEEP_NG_SEC = 6 * 3600;
const MAX_STORED = 1500;
type Stored = Record<string, [ok: 0 | 1 | 2, at: number]>;
let stored: Stored | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const nowSec = () => Math.floor(Date.now() / 1000);

function load(): Stored {
  if (stored) return stored;
  stored = {};
  try {
    const parsed: unknown = JSON.parse(kv.getItem(STORE_KEY) ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const now = nowSec();
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (!Array.isArray(v) || v.length !== 2 || ![0, 1, 2].includes(v[0] as number) || typeof v[1] !== "number") continue;
        if (now - v[1] > (v[0] === 1 ? KEEP_OK_SEC : KEEP_NG_SEC)) continue;
        stored[k] = [v[0] as 0 | 1 | 2, v[1]];
        results.set(k, v[0] === 1 ? true : v[0] === 0 ? false : null);
      }
    }
  } catch {
    // 読めなければ覚えていないものとして、また確かめる
  }
  return stored;
}

function remember(key: string, ok: boolean | null) {
  const map = load();
  delete map[key];
  map[key] = [ok === true ? 1 : ok === false ? 0 : 2, nowSec()];
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length - MAX_STORED; i++) delete map[keys[i]];
  // 続けて確かめ終わるので、まとめて書く（端末の保存は同期で重い）
  saveTimer ??= setTimeout(() => {
    saveTimer = null;
    try {
      kv.setItem(STORE_KEY, JSON.stringify(stored ?? {}));
    } catch {
      // 書けなくても、このあいだは覚えている
    }
  }, 5_000);
}

/** ログアウトなどで、覚えた結果を消す */
export function forgetNip05Results() {
  stored = {};
  results.clear();
  try {
    kv.removeItem(STORE_KEY);
  } catch {
    // 消せなくても、期限が来れば使わない
  }
}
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
    // 自分で読む（https の公開の場所・転送なし・10 秒・64KB まで）。NDK の validateNip05 は上限のない fetch で読む
    lookupNip05(nip05)
      .then((answer) => (answer ? answer.pubkey === pubkey.toLowerCase() : null))
      .catch(() => null)
      .then((ok) => {
        results.set(key, ok);
        remember(key, ok);
        if (results.size > MAX_RESULTS) results.delete(results.keys().next().value!);
        for (const fn of [...(listeners.get(key) ?? [])]) fn();
      })
      .finally(() => {
        running -= 1;
        pump();
      });
  }
}

/** 「もう一度確かめる」が押された回数（増えると、次に描いたときに useNip05 が聞き直す） */
let recheckEpoch = 0;

/**
 * 覚えている結果を 1 件だけ忘れて、聞き直せるようにする（プロフィールの編集の「もう一度」）。
 * 呼んだ側は、そのあと自分を描き直す（useNip05 が次に描いたときに問い合わせを始める）
 */
export function recheckNip05(pubkey: string, nip05: string) {
  const trimmed = nip05.trim();
  if (!trimmed) return;
  const key = keyOf(pubkey, trimmed);
  results.delete(key);
  delete load()[key];
  recheckEpoch += 1;
}

/** 確かめた結果（まだなら確かめ始めて undefined）。nip05 がなければ undefined */
export function useNip05(pubkey: string, nip05: string | undefined): boolean | null | undefined {
  const trimmed = nip05?.trim() || undefined;
  const key = trimmed ? keyOf(pubkey, trimmed) : "";
  const [, setTick] = useState(0);
  load();
  const epoch = recheckEpoch;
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
  }, [key, trimmed, epoch]);
  if (!trimmed) return undefined;
  return checkable(trimmed) ? results.get(key) : null;
}
