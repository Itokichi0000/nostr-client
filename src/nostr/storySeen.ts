// のろしの「見た」印。アカウントごとに、人ごとの「見たいちばん新しい写真の時刻」を端末に覚える。
// 見ていない写真がある人は、ホームの列で炎の色の輪になる
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { STORY_HOURS } from "./stories";

type Seen = Record<string, number>;

const keyOf = (me: string) => `noroshi.storySeen.${me}`;
/** 読んだ印（アカウントごと）。書き換えたら version を上げて描き直す */
const cache = new Map<string, Seen>();
const useVersion = create<{ version: number }>()(() => ({ version: 0 }));

function load(me: string): Seen {
  const hit = cache.get(me);
  if (hit) return hit;
  const out: Seen = {};
  try {
    const raw = JSON.parse(kv.getItem(keyOf(me)) ?? "{}") as unknown;
    if (raw && typeof raw === "object") {
      for (const [pubkey, at] of Object.entries(raw as Record<string, unknown>)) {
        if (/^[0-9a-f]{64}$/.test(pubkey) && typeof at === "number") out[pubkey] = at;
      }
    }
  } catch {
    // 壊れていたら、見ていないことにする
  }
  cache.set(me, out);
  return out;
}

const EMPTY: Seen = {};

/** 人ごとの、見たいちばん新しい写真の時刻（見ていなければ入っていない） */
export function useSeenMap(me: string | null): Seen {
  useVersion((s) => s.version);
  return me ? load(me) : EMPTY;
}

/** 見た。前に覚えた時刻より新しいときだけ書く（古い写真を見返しても戻らない） */
export function markStorySeen(me: string, pubkey: string, at: number) {
  const seen = load(me);
  if ((seen[pubkey] ?? 0) >= at) return;
  // のろしは 24 時間で消えるので、それより古い印は捨てる（覚える量が増え続けないように）
  const limit = Math.floor(Date.now() / 1000) - STORY_HOURS * 3600 * 2;
  const next: Seen = { [pubkey]: at };
  for (const [p, t] of Object.entries(seen)) if (p !== pubkey && t >= limit) next[p] = t;
  cache.set(me, next);
  kv.setItem(keyOf(me), JSON.stringify(next));
  useVersion.setState((s) => ({ version: s.version + 1 }));
}
