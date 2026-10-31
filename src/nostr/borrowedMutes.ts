// 借りたミュート一覧：信頼する人が公開しているミュート一覧（NIP-51 kind 10000）の人・言葉を、自分のミュートに足す。
// 公開の部分（タグ）だけを使う（暗号化した部分は本人しか読めない）。土台にするので、署名を確かめたいちばん新しいものだけ。
// 借りる人は「安全の設定」で決める（shield.ts の borrow）
import { NDKKind } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { fetchLatestOwn } from "./actions";

export const useBorrowedMutes = create<{ pubkeys: string[]; words: string[]; from: Record<string, number> }>()(() => ({
  pubkeys: [],
  words: [],
  from: {},
}));

let generation = 0;

/** 借りる人の一覧を読み直す（Services が、設定が変わったときと 30 分ごとに呼ぶ） */
export async function loadBorrowedMutes(owners: string[]): Promise<void> {
  const gen = ++generation;
  if (owners.length === 0) {
    useBorrowedMutes.setState({ pubkeys: [], words: [], from: {} });
    return;
  }
  const lists = await Promise.all(owners.map((o) => fetchLatestOwn(NDKKind.MuteList, o, 8000).catch(() => ({ event: undefined }))));
  if (gen !== generation) return;
  const pubkeys = new Set<string>();
  const words = new Set<string>();
  const from: Record<string, number> = {};
  lists.forEach((r, i) => {
    const tags = r.event?.tags ?? [];
    let n = 0;
    for (const t of tags) {
      if (t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")) {
        pubkeys.add(t[1]);
        n++;
      } else if (t[0] === "word" && typeof t[1] === "string" && t[1].trim() && t[1].length <= 60) {
        words.add(t[1].trim().toLowerCase());
        n++;
      }
    }
    from[owners[i]] = r.event ? n : -1;
  });
  for (const o of owners) pubkeys.delete(o);
  useBorrowedMutes.setState({ pubkeys: [...pubkeys].slice(0, 5000), words: [...words].slice(0, 500), from });
}
