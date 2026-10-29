// 人への自分だけのメモ（Mastodon の「個人用メモ」）。どこで知り合ったか・呼び方など。
// アカウントごとにこの端末の中だけに置き、リレーには出さない（相手にも、ほかの端末にも伝わらない）。ログアウトで消す
import { useEffect } from "react";
import { create } from "zustand";

import { useAccount } from "@/nostr/account";
import { kv } from "./kv";

/** メモの長さの上限 */
export const MAX_NOTE = 500;
/** メモを残す人の数の上限 */
const MAX_PEOPLE = 1000;
const HEX64 = /^[0-9a-f]{64}$/;
const keyOf = (owner: string) => `noroshi.personNotes.${owner}`;

type State = {
  owner: string | null;
  notes: Record<string, string>;
  /** いま書いている人（プロフィールの上で書く欄を開く） */
  editing: string | null;
};

export const usePersonNotes = create<State>()(() => ({ owner: null, notes: {}, editing: null }));

function load(owner: string): Record<string, string> {
  try {
    const v = JSON.parse(kv.getItem(keyOf(owner)) ?? "{}") as unknown;
    const out: Record<string, string> = {};
    if (v && typeof v === "object")
      for (const [k, t] of Object.entries(v)) if (HEX64.test(k) && typeof t === "string" && t.trim()) out[k] = t.slice(0, MAX_NOTE);
    return out;
  } catch {
    return {};
  }
}

/** いま使っているアカウントのメモを読む（アカウントが替わったら読み直す） */
function ensure(): string | null {
  const owner = useAccount.getState().pubkey ?? null;
  if (usePersonNotes.getState().owner !== owner) usePersonNotes.setState({ owner, notes: owner ? load(owner) : {}, editing: null });
  return owner;
}

/** その人へのメモ（なければ空） */
export function usePersonNote(pubkey: string): string {
  const owner = useAccount((s) => s.pubkey) ?? null;
  const ready = usePersonNotes((s) => s.owner === owner);
  const note = usePersonNotes((s) => s.notes[pubkey] ?? "");
  // アカウントが替わったら読み直す（描いているあいだに置き場を書き換えない）
  useEffect(() => {
    if (!ready) ensure();
  }, [ready]);
  return ready ? note : "";
}

export function openPersonNote(pubkey: string) {
  ensure();
  usePersonNotes.setState({ editing: pubkey });
}

export const closePersonNote = () => usePersonNotes.setState({ editing: null });

export function savePersonNote(pubkey: string, text: string) {
  const owner = ensure();
  if (!owner) return;
  const { [pubkey]: _old, ...rest } = usePersonNotes.getState().notes;
  const body = text.trim().slice(0, MAX_NOTE);
  const notes = body ? { ...rest, [pubkey]: body } : rest;
  // 多すぎるときは古いものから（足した順に残っているので先頭から）落とす
  const keys = Object.keys(notes);
  const kept = keys.length > MAX_PEOPLE ? Object.fromEntries(keys.slice(-MAX_PEOPLE).map((k) => [k, notes[k]])) : notes;
  usePersonNotes.setState({ notes: kept, editing: null });
  if (Object.keys(kept).length) kv.setItem(keyOf(owner), JSON.stringify(kept));
  else kv.removeItem(keyOf(owner));
}

/** ログアウトのとき：その人のメモを消す */
export function forgetPersonNotes(owner: string) {
  kv.removeItem(keyOf(owner));
  if (usePersonNotes.getState().owner === owner) usePersonNotes.setState({ owner: null, notes: {}, editing: null });
}
