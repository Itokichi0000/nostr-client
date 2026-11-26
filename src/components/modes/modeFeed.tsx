// 表示モード（modes1）で共通に使うもの：NoteFeed から、タイムライン（NoteList）と同じものを通した投稿を取り出す・
// 見えている分だけ署名を確かめる・反応の数を見えている分だけ聞く・投稿を開く・名前・本文の読める形。
// モードの部品は自分で購読しない（registry.ts の決まり）。ここも feed のほかに読みに行かない
import { NDKKind, getReplyTag, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { displayName, readable } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { useDeleted } from "@/nostr/actions";
import { useMuteFilter } from "@/nostr/mute";
import { useShield } from "@/nostr/shield";
import { useStatsStore, watchStats, type NoteStats } from "@/nostr/stats";
import { STORY_TAG } from "@/nostr/stories";
import type { NoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { expirationOf } from "../note/NoteExtras";

const isStory = (e: NDKEvent) => e.tags.some((tag) => tag[0] === "t" && tag[1] === STORY_TAG);

/** モードで出す投稿の種類（ふつうの投稿だけ。リポスト・Kemuri・記事などはタイムラインで） */
export const isPlainNote = (e: NDKEvent) => e.kind === NDKKind.Text && !isStory(e);

/**
 * タイムライン（NoteList）と同じ絞り込み：消した投稿・期限切れ（NIP-40）・ミュート（人・言葉）・安全の設定。
 * 安全の設定で「たたむ」ものも、モードではたたむ形がないので出さない
 */
export function useModeFilter(): (e: NDKEvent) => boolean {
  const visible = useMuteFilter();
  const deleted = useDeleted((s) => s.ids);
  const shield = useShield("feed");
  const now = useMinuteNow();
  return useCallback(
    (e: NDKEvent) => {
      if (deleted[e.id]) return false;
      const exp = expirationOf(e);
      if (exp !== undefined && exp <= now) return false;
      if (!visible(e)) return false;
      return shield(e) === null;
    },
    [deleted, now, visible, shield],
  );
}

/**
 * 出せる投稿（all：新しい順。まだ署名を確かめていない）と、そのうち先頭 limit 件の確かめたもの（shown）。
 * 確かめるのは先頭 limit 件だけ（全部を渡すと全部を確かめる。CLAUDE.md 10-77 章）。more で step 件ずつ増やし、
 * 手元の分を超えたら feed をさかのぼる
 */
export function useModeNotes(feed: NoteFeed, { pick = isPlainNote, step = 30 }: { pick?: (e: NDKEvent) => boolean; step?: number } = {}) {
  const keep = useModeFilter();
  const all = useMemo(() => feed.events.filter((e) => pick(e) && keep(e)), [feed.events, pick, keep]);
  const [limit, setLimit] = useState(step);
  const head = useMemo(() => all.slice(0, limit), [all, limit]);
  const shown = useVerifiedOnly(head);
  const { loadMore, loadingMore, exhausted } = feed;
  const available = all.length;
  const more = useCallback(() => {
    setLimit((n) => n + step);
    if (available <= limit + step && !loadingMore && !exhausted) loadMore();
  }, [available, limit, step, loadMore, loadingMore, exhausted]);
  return { all, shown, more, canMore: available > limit || !exhausted, loadingMore };
}

/**
 * 反応の数を、出している投稿の分だけ聞く（feed には全部を聞かせない。NoteList と同じ）。返すのは id → 数
 */
export function useModeStats(feed: NoteFeed, ids: readonly string[]): Record<string, NoteStats | undefined> {
  const me = useAccount((s) => s.pubkey);
  const idsRef = useRef(ids);
  useEffect(() => {
    idsRef.current = ids;
  }, [ids]);
  const { statsByView } = feed;
  useEffect(() => statsByView(() => [...idsRef.current]), [statsByView]);
  const key = ids.join(",");
  const eventsRef = useRef(feed.events);
  useEffect(() => {
    eventsRef.current = feed.events;
  }, [feed.events]);
  useEffect(() => {
    if (!key) return;
    // 投稿そのものも渡す（Zap の受領の受け取った人が作者かを確かめる。stats.ts）
    const want = new Set(key.split(","));
    const byId = new Map<string, NDKEvent>();
    for (const e of eventsRef.current) if (want.has(e.id)) byId.set(e.id, e);
    watchStats([...want].map((id) => byId.get(id) ?? id), me);
  }, [key, me]);
  const list = useStatsStore(useShallow((s) => ids.map((id) => s.byId[id])));
  return useMemo(() => {
    const out: Record<string, NoteStats | undefined> = {};
    ids.forEach((id, i) => (out[id] = list[i]));
    return out;
  }, [ids, list]);
}

/** 投稿を開く（どのモードからも、ふつうのスレッドの画面へ） */
export const openThread = (id: string) => router.push(`/thread/${id}`);

/** 名前（プロフィールの名前。なければ短い npub） */
export function useName(pubkey: string): string {
  const profile = useProfileValue(pubkey);
  return displayName(profile, pubkey);
}

/** 返信先の投稿の id（NIP-10） */
export function replyParent(e: NDKEvent): string | undefined {
  const tag = getReplyTag(e);
  return tag?.[1];
}

/** 本文の読める形（nostr: の参照を名前に）。閲覧注意は本文を出さない */
export function modeText(e: NDKEvent): string {
  if (e.tags.some((tag) => tag[0] === "content-warning")) return t("［閲覧注意：押すと開きます］");
  return readable(e.content ?? "");
}
