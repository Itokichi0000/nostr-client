// ストーリー（Mac 版）。写真つきで投稿すると、その投稿が 24 時間ストーリーに並ぶ。
// ストーリー用の投稿を別に作るのではなく、「フォローしている人と自分の、この 24 時間の写真つきの投稿」を人ごとに集める。
// なので、ほかのクライアント（Olas など）で写真を上げた人も並ぶ
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { contentWarning } from "@/lib/content";
import { coverOf, hasMedia, PICTURE_KIND } from "@/lib/media";
import { usePrefs } from "@/lib/prefs";
import { ndk } from "./ndk";
import { onReconnect } from "./reconnect";
import { verified } from "./sigQueue";

/** ストーリーに並ぶ時間 */
export const STORY_SECONDS = 24 * 3600;
/** 1 人あたりのストーリーの数の上限（新しい順） */
const PER_PERSON = 12;
/** 購読する人の数の上限（フォローが多くても、リレーの購読の上限に当たらないように） */
const MAX_AUTHORS = 500;

export type StoryItem = { id: string; pubkey: string; at: number; event: NDKEvent };

type StoriesState = {
  /** 人ごとのストーリー（新しい順） */
  byPerson: Record<string, StoryItem[]>;
  /** 見ている人（ストーリーの窓を開いているとき） */
  viewing: { pubkey: string; index: number } | null;
};

export const useStories = create<StoriesState>()(() => ({ byPerson: {}, viewing: null }));

let sub: NDKSubscription | null = null;
let current = "";
let stopReconnect: (() => void) | null = null;

const now = () => Math.floor(Date.now() / 1000);

function add(event: NDKEvent) {
  const at = event.created_at ?? 0;
  if (now() - at > STORY_SECONDS || at > now() + 900) return;
  if (!hasMedia(event) || !coverOf(event)) return;
  // 閲覧注意（NIP-36）の写真は、勝手に大きく出るストーリーには出さない
  if (contentWarning(event.tags) !== null) return;
  void verified(event).then((ok) => {
    if (!ok) return;
    useStories.setState((s) => {
      const list = s.byPerson[event.pubkey] ?? [];
      if (list.some((i) => i.id === event.id)) return s;
      const next = [...list, { id: event.id, pubkey: event.pubkey, at, event }].sort((a, b) => b.at - a.at).slice(0, PER_PERSON);
      return { byPerson: { ...s.byPerson, [event.pubkey]: next } };
    });
  });
}

/** ストーリーを集め始める（自分とフォローしている人）。同じ顔ぶれなら何もしない */
export function startStories(me: string, follows: string[]) {
  const authors = [me, ...follows.filter((p) => p !== me)].slice(0, MAX_AUTHORS);
  const key = `${me}:${authors.length}:${authors.slice(0, 20).join(",")}`;
  if (key === current && sub) return;
  stopStories(false);
  current = key;
  const open = () => {
    sub?.stop();
    sub = ndk.subscribe(
      { kinds: [NDKKind.Text, PICTURE_KIND], authors, since: now() - STORY_SECONDS, limit: 500 },
      { closeOnEose: false, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: add },
    );
  };
  open();
  // リレーがつなぎ直したら、購読を作り直す（NDK は送り直さない）
  stopReconnect = onReconnect(open);
}

export function stopStories(clear = true) {
  sub?.stop();
  sub = null;
  stopReconnect?.();
  stopReconnect = null;
  current = "";
  if (clear) useStories.setState({ byPerson: {}, viewing: null });
}

/** 24 時間を過ぎたものを除いた、人ごとのストーリー */
export function liveItems(items: StoryItem[] | undefined): StoryItem[] {
  const t = now();
  return (items ?? []).filter((i) => t - i.at <= STORY_SECONDS);
}

export type StoryPerson = { pubkey: string; items: StoryItem[]; unseen: boolean };

/** ストーリーのある人：自分を先に、まだ見ていない人を新しい順に、見終わった人をそのあとに */
export function storyPeople(byPerson: Record<string, StoryItem[]>, me: string | null, seen: string[]): StoryPerson[] {
  const seenSet = new Set(seen);
  const people = Object.keys(byPerson)
    .map((pubkey) => {
      const items = liveItems(byPerson[pubkey]);
      return { pubkey, items, unseen: items.some((i) => !seenSet.has(i.id)) };
    })
    .filter((p) => p.items.length > 0);
  return people.sort((a, b) => {
    if (a.pubkey === me) return -1;
    if (b.pubkey === me) return 1;
    if (a.unseen !== b.unseen) return a.unseen ? -1 : 1;
    return b.items[0].at - a.items[0].at;
  });
}

/** ストーリーの窓を開く（その人のまだ見ていない最初のものから） */
export function openStory(pubkey: string) {
  const items = liveItems(useStories.getState().byPerson[pubkey]);
  if (items.length === 0) return;
  const seen = new Set(usePrefs.getState().seenStories);
  // 古いものから順に見る。まだ見ていない最初のもの（なければ最初）から
  const ordered = [...items].reverse();
  const first = ordered.findIndex((i) => !seen.has(i.id));
  useStories.setState({ viewing: { pubkey, index: Math.max(0, first) } });
}

/** この投稿がストーリーに出ているか */
export function useInStories(event: NDKEvent | null | undefined): boolean {
  return useStories((s) => !!event && !!s.byPerson[event.pubkey]?.some((i) => i.id === event.id));
}

export function closeStory() {
  useStories.setState({ viewing: null });
}
