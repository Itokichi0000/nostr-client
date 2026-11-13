// Marmot（MLS のグループチャット）を使うかどうかの印と、鍵パッケージの置き場所の番号（端末の中だけ）。
// 重いライブラリ（marmot-ts）を読み込まずに見られるよう、ここには kv だけを使う
import { kv } from "@/lib/kv";

const ON_KEY = (owner: string) => `noroshi.marmot.on.${owner}`;
const SLOT_KEY = (owner: string) => `noroshi.marmot.slot.${owner}`;

/** このアカウントで Marmot を使うことにしているか */
export function isMarmotOn(owner: string | null | undefined): boolean {
  if (!owner) return false;
  try {
    return kv.getItem(ON_KEY(owner)) === "1";
  } catch {
    return false;
  }
}

export function setMarmotOn(owner: string, on: boolean) {
  try {
    if (on) kv.setItem(ON_KEY(owner), "1");
    else kv.removeItem(ON_KEY(owner));
  } catch {}
}

/**
 * 鍵パッケージ（kind 30443）の置き場所の番号（d タグ）。仕様で「32 バイトの乱数を 16 進数にしたもの。
 * 端末の名前や鍵から作らない」と決まっている。端末（インストール）ごとに 1 回作って、同じものを使い続ける
 */
export function marmotSlot(owner: string): string {
  const saved = kv.getItem(SLOT_KEY(owner));
  if (saved && /^[0-9a-f]{64}$/.test(saved)) return saved;
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const slot = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  kv.setItem(SLOT_KEY(owner), slot);
  return slot;
}

export function forgetMarmotFlags(owner: string) {
  try {
    kv.removeItem(ON_KEY(owner));
    kv.removeItem(SLOT_KEY(owner));
  } catch {}
}
