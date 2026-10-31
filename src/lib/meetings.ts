// 名刺を交換した記録（会った日）。アカウントごとにこの端末の中だけに置き、リレーには出さない。ログアウトで消す
import { useSyncExternalStore } from "react";

import { kv } from "./kv";

const HEX64 = /^[0-9a-f]{64}$/;
const MAX_PEOPLE = 1000;
const keyOf = (owner: string) => `noroshi.meetings.${owner}`;

const listeners = new Set<() => void>();
let cached: { owner: string; met: Record<string, number> } | null = null;

function load(owner: string): Record<string, number> {
  if (cached?.owner === owner) return cached.met;
  let met: Record<string, number> = {};
  try {
    const v = JSON.parse(kv.getItem(keyOf(owner)) ?? "{}") as unknown;
    if (v && typeof v === "object")
      met = Object.fromEntries(Object.entries(v).filter(([k, t]) => HEX64.test(k) && typeof t === "number" && t > 0)) as Record<string, number>;
  } catch {
    met = {};
  }
  cached = { owner, met };
  return met;
}

/** その人とはじめて会った日（秒）。なければ null */
export function useMetAt(owner: string | null | undefined, pubkey: string): number | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => (owner ? (load(owner)[pubkey] ?? null) : null),
  );
}

const EMPTY: Record<string, number> = {};

/** 名刺を交換した人の全部（公開鍵 → 会った日（秒））。御朱印帳（app/goshuin.tsx）で使う */
export function useMeetings(owner: string | null | undefined): Record<string, number> {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => (owner ? load(owner) : EMPTY),
  );
}

/** 会った日を残す（前に残していれば、はじめの日のまま） */
export function rememberMeeting(owner: string, pubkey: string, at = Math.floor(Date.now() / 1000)) {
  if (!HEX64.test(pubkey) || owner === pubkey) return;
  const met = { ...load(owner) };
  if (met[pubkey]) return;
  met[pubkey] = at;
  const keys = Object.keys(met);
  // 多すぎるときは古いものから忘れる
  if (keys.length > MAX_PEOPLE) for (const k of keys.sort((a, b) => met[a] - met[b]).slice(0, keys.length - MAX_PEOPLE)) delete met[k];
  kv.setItem(keyOf(owner), JSON.stringify(met));
  cached = { owner, met };
  [...listeners].forEach((l) => l());
}

export function forgetMeetings(owner: string) {
  kv.removeItem(keyOf(owner));
  if (cached?.owner === owner) cached = null;
  [...listeners].forEach((l) => l());
}

/** 名刺を交換する QR の中身（スマホのカメラで読むと Noroshi が開く） */
export const meetLink = (npub: string) => `satsosnostr://meet/${npub}`;
