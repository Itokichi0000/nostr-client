// 広場の「いまの声」（下の帯）の既読。端末の中だけ（リレーには出さない）、アカウントと広場の種類（フォロー・日本語）ごと。
// 「ここまで読んだ」の時刻（at）と、それより新しくて 1 つずつ読んだ投稿の id（ids）を覚える
import { useEffect } from "react";
import { create } from "zustand";

import { kv } from "@/lib/kv";

export type PlazaReadMark = { at: number; ids: string[] };

const PREFIX = "noroshi.plaza.read.";
const KINDS = ["follow", "japanese"] as const;
/** 1 つずつ読んだ id を覚える数（古いものから忘れる） */
const MAX_IDS = 400;
/** はじめて開いたときは、30 分前までを読んだことにする（昔の投稿で未読がふくらまないように） */
const FIRST_LOOKBACK_SEC = 30 * 60;
const HEX64 = /^[0-9a-f]{64}$/;

const useReadStore = create<{ marks: Record<string, PlazaReadMark> }>()(() => ({ marks: {} }));

/** 読み書きの鍵（自分の公開鍵と広場の種類） */
export const plazaReadKey = (me: string | null, kind: string): string | null => (me && HEX64.test(me) ? `${me}.${kind}` : null);

function load(key: string): PlazaReadMark {
  try {
    const raw = kv.getItem(PREFIX + key);
    if (raw) {
      const v = JSON.parse(raw) as Partial<PlazaReadMark> | null;
      if (v && typeof v.at === "number" && Number.isFinite(v.at) && Array.isArray(v.ids))
        return { at: v.at, ids: v.ids.filter((x): x is string => typeof x === "string" && HEX64.test(x)).slice(-MAX_IDS) };
    }
  } catch {
    // 壊れていたら、はじめてと同じに
  }
  return { at: Math.floor(Date.now() / 1000) - FIRST_LOOKBACK_SEC, ids: [] };
}

function save(key: string, mark: PlazaReadMark) {
  useReadStore.setState((s) => ({ marks: { ...s.marks, [key]: mark } }));
  try {
    kv.setItem(PREFIX + key, JSON.stringify(mark));
  } catch {
    // 端末に書けなくても、開いているあいだは覚えている
  }
}

/** 既読の印（読み込むまでは null） */
export function usePlazaRead(key: string | null): PlazaReadMark | null {
  const mark = useReadStore((s) => (key ? s.marks[key] : undefined));
  useEffect(() => {
    // はじめて開いたときの「30 分前まで読んだ」も、すぐ覚える（開くたびに 30 分前からにならないように）
    if (key && !useReadStore.getState().marks[key]) save(key, load(key));
  }, [key]);
  return mark ?? null;
}

/** 読んだ（押した・次へ進んだ投稿） */
export function markPlazaRead(key: string | null, ids: string[]) {
  if (!key) return;
  const cur = useReadStore.getState().marks[key] ?? load(key);
  const add = ids.filter((id) => HEX64.test(id) && !cur.ids.includes(id));
  if (add.length === 0) return;
  save(key, { at: cur.at, ids: [...cur.ids, ...add].slice(-MAX_IDS) });
}

/** ここまで全部読んだ（at はいちばん新しい投稿の時刻） */
export function markAllPlazaRead(key: string | null, at: number) {
  if (!key || !Number.isFinite(at)) return;
  const cur = useReadStore.getState().marks[key] ?? load(key);
  save(key, { at: Math.max(cur.at, Math.floor(at)), ids: [] });
}

/** 「すべて読んだ」を元に戻す（押す前の印を書き戻す） */
export function restorePlazaRead(key: string | null, mark: PlazaReadMark) {
  if (!key || !Number.isFinite(mark.at) || !Array.isArray(mark.ids)) return;
  save(key, { at: mark.at, ids: mark.ids.filter((x) => HEX64.test(x)).slice(-MAX_IDS) });
}

/** ログアウト・アカウントを外すとき（nostr/forgetAccount.ts） */
export function forgetPlazaRead(pubkey: string) {
  for (const kind of KINDS) {
    const key = `${pubkey}.${kind}`;
    try {
      kv.removeItem(PREFIX + key);
    } catch {
      // 消せなくても続ける
    }
  }
  useReadStore.setState((s) => ({ marks: Object.fromEntries(Object.entries(s.marks).filter(([k]) => !k.startsWith(`${pubkey}.`))) }));
}
