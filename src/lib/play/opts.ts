// 遊び機能ごとの細かい設定（時間帯・選んだ音・壁紙など）の置き場。オン・オフは flags.ts、ここは「その機能の中の選び方」。
// 端末ごと（noroshi.play.opts.v1）。値は、文字列・数・真偽・文字列の短い並びだけ（知らない形は捨てる）。
//
// 読み方：usePlayOpt("機能の id", "鍵", 初期値)（画面）・getPlayOpt（部品の外）。書くのは setPlayOpt。
// 秘密（鍵・接続文字列）は入れない。アカウントごとのものは、機能ごとに自分の置き場を作って forgetAccountData に足す
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { kv } from "../kv";

export type PlayOptValue = string | number | boolean | string[];

type Opts = Record<string, Record<string, PlayOptValue>>;

const MAX_FEATURES = 200;
const MAX_KEYS = 40;
const MAX_TEXT = 2000;
const MAX_LIST = 60;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function cleanValue(v: unknown): PlayOptValue | undefined {
  if (typeof v === "string") return v.length <= MAX_TEXT ? v : undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "boolean") return v;
  if (Array.isArray(v) && v.length <= MAX_LIST && v.every((x) => typeof x === "string" && x.length <= MAX_TEXT)) return v as string[];
  return undefined;
}

/** 保存してあった値を確かめる（壊れた値・大きすぎる値で落ちないように） */
export function cleanPlayOpts(raw: unknown): Opts {
  const out: Opts = {};
  if (!isRecord(raw)) return out;
  let n = 0;
  for (const [id, group] of Object.entries(raw)) {
    if (n >= MAX_FEATURES) break;
    if (!isRecord(group) || id.length === 0 || id.length > 60) continue;
    const kept: Record<string, PlayOptValue> = {};
    let k = 0;
    for (const [key, value] of Object.entries(group)) {
      if (k >= MAX_KEYS) break;
      const v = cleanValue(value);
      if (v === undefined || key.length === 0 || key.length > 60) continue;
      kept[key] = v;
      k++;
    }
    out[id] = kept;
    n++;
  }
  return out;
}

type Store = { opts: Opts; set: (id: string, key: string, value: PlayOptValue) => void };

export const usePlayOpts = create<Store>()(
  persist(
    (set) => ({
      opts: {},
      set: (id, key, value) => {
        const v = cleanValue(value);
        if (v === undefined) return;
        set((s) => ({ opts: { ...s.opts, [id]: { ...(Object.hasOwn(s.opts, id) ? s.opts[id] : {}), [key]: v } } }));
      },
    }),
    {
      name: "noroshi.play.opts.v1",
      storage: createJSONStorage(() => kv),
      version: 1,
      partialize: (s) => ({ opts: s.opts }),
      merge: (persisted, current) => ({ ...current, opts: cleanPlayOpts(isRecord(persisted) ? persisted.opts : undefined) }),
    },
  ),
);

function read<T extends PlayOptValue>(opts: Opts, id: string, key: string, fallback: T): T {
  const group = Object.hasOwn(opts, id) ? opts[id] : undefined;
  const v = group && Object.hasOwn(group, key) ? group[key] : undefined;
  if (v === undefined) return fallback;
  // 初期値と同じ種類のときだけ使う（あとの版で種類を変えても落ちないように）
  if (Array.isArray(fallback)) return (Array.isArray(v) ? v : fallback) as T;
  return (typeof v === typeof fallback ? v : fallback) as T;
}

/** 機能の細かい設定を読む（画面の部品から） */
export function usePlayOpt<T extends PlayOptValue>(id: string, key: string, fallback: T): T {
  return usePlayOpts((s) => read(s.opts, id, key, fallback));
}

/** 機能の細かい設定を読む（部品の外から） */
export function getPlayOpt<T extends PlayOptValue>(id: string, key: string, fallback: T): T {
  return read(usePlayOpts.getState().opts, id, key, fallback);
}

export function setPlayOpt(id: string, key: string, value: PlayOptValue) {
  usePlayOpts.getState().set(id, key, value);
}
