// ミュート（フェーズ5）。端末内のミュート（人・言葉）と、NIP-51 のミュート一覧（kind 10000）の p タグを合わせて使う。
// タイムラインだけでなく、通知（数・音）と DM（一覧・未読・音）も、ここの「ミュートした人」で判断する
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useCallback, useMemo } from "react";
import { create } from "zustand";

import { usePrefs } from "@/lib/prefs";

/** ミュート一覧（kind 10000）の人。Services が、いま使っているアカウントの一覧が届くたびに入れる */
const useListMutes = create<{ pubkeys: string[] }>()(() => ({ pubkeys: [] }));

export function setMuteList(list: NDKEvent | null | undefined) {
  const pubkeys = (list?.tags ?? []).filter((t) => t[0] === "p" && t[1]).map((t) => t[1]);
  useListMutes.setState({ pubkeys });
}

/** ミュートした人か（React の外から：通知・DM の音など） */
export function isMuted(pubkey: string): boolean {
  return usePrefs.getState().mutedPubkeys.includes(pubkey) || useListMutes.getState().pubkeys.includes(pubkey);
}

/** ミュートした人（端末内のミュート＋ミュート一覧） */
export function useMutedPubkeys(): Set<string> {
  const local = usePrefs((s) => s.mutedPubkeys);
  const listed = useListMutes((s) => s.pubkeys);
  return useMemo(() => new Set([...local, ...listed]), [local, listed]);
}

/** 表示してよい投稿なら true */
export function useMuteFilter(): (event: NDKEvent) => boolean {
  const words = usePrefs((s) => s.mutedWords);
  const pubkeys = useMutedPubkeys();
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
