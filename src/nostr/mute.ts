// ミュート（フェーズ5）。端末内のミュート（人・言葉）と、NIP-51 のミュート一覧（kind 10000）の p タグを合わせて使う。
// タイムラインだけでなく、通知（数・音）と DM（一覧・未読・音）も、ここの「ミュートした人」で判断する
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useCallback, useMemo } from "react";
import { create } from "zustand";

import { usePrefs } from "@/lib/prefs";
import { removeFromMuteList } from "./actions";

/** ミュート一覧（kind 10000）の人。Services が、いま使っているアカウントの一覧が届くたびに入れる */
const useListMutes = create<{ pubkeys: string[] }>()(() => ({ pubkeys: [] }));

export function setMuteList(list: NDKEvent | null | undefined) {
  listEvent = list ?? null;
  const pubkeys = (list?.tags ?? []).filter((t) => t[0] === "p" && t[1]).map((t) => t[1]);
  useListMutes.setState({ pubkeys });
}

/** ミュート一覧（kind 10000）の元のイベント（外すときに使う） */
let listEvent: NDKEvent | null = null;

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

/** その人のミュートのようす（端末内か、ミュート一覧か） */
export function useMuteState(pubkey: string): { muted: boolean; local: boolean; listed: boolean } {
  const local = usePrefs((s) => s.mutedPubkeys.includes(pubkey));
  const listed = useListMutes((s) => s.pubkeys.includes(pubkey));
  return { muted: local || listed, local, listed };
}

/** 端末内のミュートにする。until（UNIX 秒）を渡すと、その時刻に自動で解除する（X の「24 時間」など） */
export function mute(pubkey: string, until?: number) {
  const prefs = usePrefs.getState();
  if (!prefs.mutedPubkeys.includes(pubkey)) prefs.toggleMutedPubkey(pubkey);
  const { [pubkey]: _old, ...rest } = usePrefs.getState().muteUntil;
  usePrefs.setState({ muteUntil: until ? { ...rest, [pubkey]: until } : rest });
}

/** 期限つきのミュートの期限（ずっとのとき・ミュートしていないときは undefined） */
export function useMuteUntil(pubkey: string): number | undefined {
  return usePrefs((s) => s.muteUntil[pubkey]);
}

/** 期限の過ぎたミュートを外す（Services が開いたとき・1 分ごとに呼ぶ） */
export function sweepExpiredMutes(now = Math.floor(Date.now() / 1000)) {
  const { muteUntil, mutedPubkeys } = usePrefs.getState();
  const expired = Object.entries(muteUntil).filter(([, until]) => until <= now).map(([pk]) => pk);
  if (expired.length === 0) return;
  const gone = new Set(expired);
  usePrefs.setState({
    mutedPubkeys: mutedPubkeys.filter((p) => !gone.has(p)),
    muteUntil: Object.fromEntries(Object.entries(muteUntil).filter(([pk]) => !gone.has(pk))),
  });
}

/** ミュートを解除する（端末内のミュートも、ミュート一覧も外す。一覧を書き換えるには署名がいる） */
export async function unmute(pubkey: string) {
  if (usePrefs.getState().mutedPubkeys.includes(pubkey)) usePrefs.getState().toggleMutedPubkey(pubkey);
  if (useListMutes.getState().pubkeys.includes(pubkey)) {
    await removeFromMuteList(listEvent, pubkey);
    useListMutes.setState((s) => ({ pubkeys: s.pubkeys.filter((p) => p !== pubkey) }));
  }
}

/** リポストの中身（作者と本文）。一覧を描き直すたびに JSON を読み直さないよう、イベントごとに覚えておく */
const repostInner = new WeakMap<NDKEvent, { pubkey?: string; content?: string } | null>();
function innerOf(event: NDKEvent): { pubkey?: string; content?: string } | null {
  if (repostInner.has(event)) return repostInner.get(event) ?? null;
  let inner: { pubkey?: string; content?: string } | null = null;
  try {
    inner = JSON.parse(event.content) as { pubkey?: string; content?: string };
  } catch {
    inner = null;
  }
  repostInner.set(event, inner);
  return inner;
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
        const inner = innerOf(event);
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
