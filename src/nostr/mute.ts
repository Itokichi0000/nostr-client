// ミュート（フェーズ5）。端末内のミュート（人・言葉）と、NIP-51 のミュート一覧（kind 10000）の p タグを合わせて使う
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent } from "@nostr-dev-kit/react";
import { useCallback, useMemo } from "react";

import { usePrefs } from "@/lib/prefs";

/** 表示してよい投稿なら true */
export function useMuteFilter(): (event: NDKEvent) => boolean {
  const words = usePrefs((s) => s.mutedWords);
  const local = usePrefs((s) => s.mutedPubkeys);
  const muteList = useNDKSessionEvent(NDKKind.MuteList);

  const pubkeys = useMemo(() => {
    const set = new Set(local);
    muteList?.tags.filter((t) => t[0] === "p" && t[1]).forEach((t) => set.add(t[1]));
    return set;
  }, [local, muteList]);
  const lowered = useMemo(() => words.map((w) => w.toLowerCase()), [words]);

  return useCallback(
    (event: NDKEvent) => {
      if (pubkeys.has(event.pubkey)) return false;
      let text = event.content;
      // リポストは中の投稿（元の作者と本文）で判断する（JSON のまま比べると "kind" などの文字に当たる）
      if (event.kind === NDKKind.Repost || event.kind === NDKKind.GenericRepost) {
        let inner: { pubkey?: string; content?: string } | null = null;
        try {
          inner = JSON.parse(event.content) as { pubkey?: string; content?: string };
        } catch {
          inner = null;
        }
        const author = inner?.pubkey ?? event.tags.filter((t) => t[0] === "p" && t[1]).at(-1)?.[1];
        if (author && pubkeys.has(author)) return false;
        text = typeof inner?.content === "string" ? inner.content : "";
      }
      if (lowered.length === 0) return true;
      const lower = text.toLowerCase();
      return !lowered.some((w) => lower.includes(w));
    },
    [pubkeys, lowered],
  );
}
