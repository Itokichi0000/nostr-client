// その人がいいね（リアクション、kind 7）した投稿。プロフィールの「いいね」タブで使う（自分のものも、ほかの人のものも）。
// その人のリアクションの新しいほうから READ_LIMIT 件を読み、取り消したもの（kind 5 の e タグ）は除く
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";

/** 読むリアクションの数（新しいほうから） */
const READ_LIMIT = 300;
const FLUSH_MS = 200;

/** いいねした投稿の id（いいねした新しい順）。null は読み込み中 */
export function useLikedNoteIds(me: string | null): string[] | null {
  const [st, setSt] = useState<{ me: string | null; ids: string[] | null }>({ me: null, ids: null });
  useEffect(() => {
    if (!me) return;
    // リアクションの id → { 対象の投稿, 時刻 }。取り消したリアクションの id
    const likes = new Map<string, { target: string; at: number }>();
    const removed = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let alive = true;
    const flush = () => {
      timer = null;
      if (!alive) return;
      const seen = new Set<string>();
      const ids: string[] = [];
      for (const [id, l] of [...likes].sort((a, b) => b[1].at - a[1].at)) {
        if (removed.has(id) || seen.has(l.target)) continue;
        seen.add(l.target);
        ids.push(l.target);
      }
      setSt({ me, ids });
    };
    const schedule = () => {
      timer ??= setTimeout(flush, FLUSH_MS);
    };
    const onEvent = (e: NDKEvent) =>
      void verified(e).then((ok) => {
        if (!ok || e.pubkey !== me) return;
        if (e.kind === NDKKind.Reaction) {
          // 「-」はよくないね。いいねとしては並べない
          if (e.content.trim() === "-") return;
          // 対象はいちばん最後の e タグ（NIP-25）
          const target = e.tags.filter((t) => t[0] === "e" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).at(-1)?.[1];
          if (target) likes.set(e.id, { target, at: e.created_at ?? 0 });
        } else {
          for (const t of e.tags) if (t[0] === "e" && t[1]) removed.add(t[1]);
        }
        schedule();
      });
    const sub = ndk.subscribe(
      [
        { kinds: [NDKKind.Reaction], authors: [me], limit: READ_LIMIT },
        { kinds: [NDKKind.EventDeletion], authors: [me], "#k": [String(NDKKind.Reaction)], limit: READ_LIMIT },
      ],
      { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent, onEose: flush },
    );
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [me]);
  return st.me === me ? st.ids : null;
}
