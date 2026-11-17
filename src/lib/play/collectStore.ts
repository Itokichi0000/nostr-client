// 「集める・育てる・続ける」（collect7）の、アカウントごとに端末にだけ置く記録（リレーには出さない）。
// - 解いた実績（noroshi.play.ach.<公開鍵>）：実績の id → 解いた時刻（秒）
// - 祝った gm ストリークの節目（noroshi.play.gm.<公開鍵>）：「節目:ひと続きの始まりの日」の並び
// - はじめましてボタンであいさつした人と、今日の数（noroshi.play.hello.<公開鍵>）
// ログアウト・アカウントを外すときに forgetCollect で消す（nostr/forgetAccount.ts）。計算は collectMath.ts
import { create } from "zustand";

import { kv } from "../kv";
import { cleanHelloLog, cleanUnlocked, EMPTY_HELLO, type HelloLog } from "./collectMath";

const HEX64 = /^[0-9a-f]{64}$/;
const achKey = (pk: string) => `noroshi.play.ach.${pk}`;
const gmKey = (pk: string) => `noroshi.play.gm.${pk}`;
const helloKey = (pk: string) => `noroshi.play.hello.${pk}`;
/** 祝った節目を覚えておく数 */
const MAX_CELEBRATED = 30;

type State = { unlocked: Record<string, Record<string, number>>; hello: Record<string, HelloLog> };

const useStore = create<State>()(() => ({ unlocked: {}, hello: {} }));

function readJson(key: string): unknown {
  try {
    const raw = kv.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    kv.setItem(key, JSON.stringify(value));
  } catch {
    // 保存できなくても、開いているあいだは覚えている
  }
}

// ── 実績

/** 解いた実績（端末から読む。まだ読んでいなければ読んで置き場に入れる） */
export function readUnlocked(pk: string): Record<string, number> {
  if (!HEX64.test(pk)) return {};
  const have = useStore.getState().unlocked;
  if (Object.hasOwn(have, pk)) return have[pk];
  const got = cleanUnlocked(readJson(achKey(pk)));
  useStore.setState((s) => ({ unlocked: { ...s.unlocked, [pk]: got } }));
  return got;
}

const NONE: Record<string, number> = {};

/** 解いた実績（画面用）。まだ読んでいなければ、描いている途中に置き場を書かないよう読むだけ */
export function useUnlocked(pk: string | null | undefined): Record<string, number> {
  const got = useStore((s) => (pk && Object.hasOwn(s.unlocked, pk) ? s.unlocked[pk] : undefined));
  if (got) return got;
  if (!pk || !HEX64.test(pk)) return NONE;
  return cleanUnlocked(readJson(achKey(pk)));
}

/** 実績を解いたことにする（もう解いていたものは時刻を変えない） */
export function markUnlocked(pk: string, ids: readonly string[], at: number) {
  if (!HEX64.test(pk) || ids.length === 0) return;
  const next = { ...readUnlocked(pk) };
  for (const id of ids) if (!Object.hasOwn(next, id)) next[id] = at;
  useStore.setState((s) => ({ unlocked: { ...s.unlocked, [pk]: next } }));
  writeJson(achKey(pk), next);
}

// ── gm ストリークの節目

export function readCelebrated(pk: string): string[] {
  const raw = readJson(gmKey(pk));
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x.length <= 40).slice(-MAX_CELEBRATED) : [];
}

export function addCelebrated(pk: string, key: string) {
  if (!HEX64.test(pk)) return;
  writeJson(gmKey(pk), [...readCelebrated(pk).filter((k) => k !== key), key].slice(-MAX_CELEBRATED));
}

// ── はじめましてボタン

export function readHello(pk: string): HelloLog {
  if (!HEX64.test(pk)) return EMPTY_HELLO;
  const have = useStore.getState().hello;
  if (Object.hasOwn(have, pk)) return have[pk];
  const got = cleanHelloLog(readJson(helloKey(pk)));
  useStore.setState((s) => ({ hello: { ...s.hello, [pk]: got } }));
  return got;
}

/** あいさつした人の記録（画面用。札を「あいさつ済み」にする） */
export function useHelloLog(pk: string | null | undefined): HelloLog {
  const got = useStore((s) => (pk && Object.hasOwn(s.hello, pk) ? s.hello[pk] : undefined));
  if (got) return got;
  if (!pk || !HEX64.test(pk)) return EMPTY_HELLO;
  return cleanHelloLog(readJson(helloKey(pk)));
}

export function saveHello(pk: string, log: HelloLog) {
  if (!HEX64.test(pk)) return;
  useStore.setState((s) => ({ hello: { ...s.hello, [pk]: log } }));
  writeJson(helloKey(pk), log);
}

/** そのアカウントの記録を消す（ログアウト・アカウントを外すとき） */
export function forgetCollect(pk: string) {
  useStore.setState((s) => {
    const unlocked = { ...s.unlocked };
    const hello = { ...s.hello };
    delete unlocked[pk];
    delete hello[pk];
    return { unlocked, hello };
  });
  for (const key of [achKey(pk), gmKey(pk), helloKey(pk)])
    try {
      kv.removeItem(key);
    } catch {}
}
