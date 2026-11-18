// 21 文字チャレンジの達成の数。アカウントごとに端末にだけ置く（リレーには出さない。noroshi.play.c21.<公開鍵>）。
// 数えるのは、チャレンジの札をオンにして送った投稿を、リレーが受け取ったあと（watchChallenge21）。
// ログアウト・アカウントを外すときに消す（nostr/forgetAccount.ts）
import { create } from "zustand";

import { kv } from "../kv";
import { loadLocalStats, useLocalStats } from "../localStats";

const HEX64 = /^[0-9a-f]{64}$/;
const storageKey = (pubkey: string) => `noroshi.play.c21.${pubkey}`;
/** 数の上限（壊れた値で、おかしな数を出さない） */
const MAX_COUNT = 1_000_000;
/** 送ってから、リレーが受け取るのを待つ時間（署名アプリの返事・写真を置く時間をふくむ） */
const WATCH_MS = 120_000;

const useStore = create<{ counts: Record<string, number> }>()(() => ({ counts: {} }));

function read(pubkey: string): number {
  if (!HEX64.test(pubkey)) return 0;
  const have = useStore.getState().counts;
  if (Object.hasOwn(have, pubkey)) return have[pubkey];
  let n = 0;
  try {
    const raw = Number(kv.getItem(storageKey(pubkey)));
    if (Number.isInteger(raw) && raw > 0 && raw <= MAX_COUNT) n = raw;
  } catch {
    // 読めなければ 0 から
  }
  useStore.setState((s) => ({ counts: { ...s.counts, [pubkey]: n } }));
  return n;
}

/** 達成の数（画面用） */
export function useChallenge21Count(pubkey: string | undefined): number {
  const n = useStore((s) => (pubkey && Object.hasOwn(s.counts, pubkey) ? s.counts[pubkey] : undefined));
  // まだ読んでいなければ、端末から読む（描いている途中に置き場を書かないよう、読むだけ）
  if (n !== undefined || !pubkey || !HEX64.test(pubkey)) return n ?? 0;
  try {
    const raw = Number(kv.getItem(storageKey(pubkey)));
    return Number.isInteger(raw) && raw > 0 && raw <= MAX_COUNT ? raw : 0;
  } catch {
    return 0;
  }
}

/** 1 つ達成した。返すのは、合わせた数 */
export function addChallenge21(pubkey: string): number {
  if (!HEX64.test(pubkey)) return 0;
  const n = Math.min(MAX_COUNT, read(pubkey) + 1);
  useStore.setState((s) => ({ counts: { ...s.counts, [pubkey]: n } }));
  try {
    kv.setItem(storageKey(pubkey), String(n));
  } catch {
    // 保存できなくても、開いているあいだの数は出す
  }
  return n;
}

export function forgetChallenge21(pubkey: string) {
  stopWatch(pubkey);
  useStore.setState((s) => {
    const counts = { ...s.counts };
    delete counts[pubkey];
    return { counts };
  });
  try {
    kv.removeItem(storageKey(pubkey));
  } catch {}
}

// ── 送った投稿を、リレーが受け取ったか

const watches = new Map<string, () => void>();

function stopWatch(pubkey: string) {
  watches.get(pubkey)?.();
  watches.delete(pubkey);
}

/** この端末から上げて、リレーが受け取った投稿の数（lib/localStats.ts。publishSigned が数える） */
function postsOf(pubkey: string): number {
  const days = useLocalStats.getState().byOwner[pubkey]?.days;
  if (!days) return 0;
  let n = 0;
  for (const d of Object.values(days)) n += d.posts;
  return n;
}

/**
 * チャレンジの投稿を送りはじめた。リレーが受け取ったら（その人の「上げた投稿」の数が増えたら）、達成を 1 つ数えて onDone を呼ぶ。
 * 押した瞬間に「達成」としない（署名を断った・届かなかった・送信を取り消したときは、数えない）。
 * 予約して送る投稿は、あとで上がるので数えない。待つのは WATCH_MS まで
 */
export function watchChallenge21(pubkey: string | undefined, onDone: (count: number) => void) {
  if (!pubkey || !HEX64.test(pubkey)) return;
  stopWatch(pubkey);
  loadLocalStats(pubkey);
  const before = postsOf(pubkey);
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    unsubscribe();
    clearTimeout(timer);
    if (watches.get(pubkey) === end) watches.delete(pubkey);
  };
  const unsubscribe = useLocalStats.subscribe(() => {
    if (over || postsOf(pubkey) <= before) return;
    end();
    onDone(addChallenge21(pubkey));
  });
  const timer = setTimeout(end, WATCH_MS);
  watches.set(pubkey, end);
}
