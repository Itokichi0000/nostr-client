// じゃんけん（遊び機能 janken）で出した手と乱数を、出した人の端末にだけ覚える（noroshi.janken.v1.<公開鍵>）。
// リレーには出さない。明かすのは、相手の手が届いたあとに、出した人がその投稿を開いたとき（components/note/play/live8.tsx）。
// ログアウト・アカウントを外すときに消す（nostr/forgetAccount.ts）
import { kv } from "../kv";
import { isHand, type Hand } from "./janken";

const HEX64 = /^[0-9a-f]{64}$/;
const keyOf = (pubkey: string) => `noroshi.janken.v1.${pubkey}`;
/** 覚えておく数（古いものから忘れる） */
const MAX = 100;

export type JankenSecret = { hand: Hand; salt: string; at: number; revealed?: boolean };

function readAll(pubkey: string): Record<string, JankenSecret> {
  if (!HEX64.test(pubkey)) return {};
  try {
    const raw = JSON.parse(kv.getItem(keyOf(pubkey)) ?? "{}") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Record<string, JankenSecret> = {};
    for (const [commit, v] of Object.entries(raw as Record<string, unknown>)) {
      const s = v as Partial<JankenSecret> | null;
      if (!HEX64.test(commit) || !s || !isHand(s.hand) || typeof s.salt !== "string" || !/^[0-9a-f]{32,64}$/.test(s.salt)) continue;
      out[commit] = { hand: s.hand, salt: s.salt, at: Number(s.at) || 0, revealed: s.revealed === true };
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(pubkey: string, all: Record<string, JankenSecret>) {
  const entries = Object.entries(all)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX);
  try {
    kv.setItem(keyOf(pubkey), JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // 覚えられなくても、投稿は出せる（明かせなくなるだけ）
  }
}

export function rememberJanken(pubkey: string, commit: string, hand: Hand, salt: string) {
  if (!HEX64.test(pubkey) || !HEX64.test(commit)) return;
  const all = readAll(pubkey);
  all[commit] = { hand, salt, at: Math.floor(Date.now() / 1000) };
  writeAll(pubkey, all);
}

export function jankenSecret(pubkey: string | null | undefined, commit: string): JankenSecret | null {
  if (!pubkey) return null;
  return readAll(pubkey)[commit] ?? null;
}

export function markJankenRevealed(pubkey: string, commit: string) {
  const all = readAll(pubkey);
  if (!all[commit]) return;
  all[commit] = { ...all[commit], revealed: true };
  writeAll(pubkey, all);
}

export function forgetJanken(pubkey: string) {
  try {
    kv.removeItem(keyOf(pubkey));
  } catch {
    // 消せなくても困らない
  }
}
