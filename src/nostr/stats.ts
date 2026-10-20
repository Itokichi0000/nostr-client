// 投稿ごとの反応の数（返信・リポスト・いいね・Zap）。表示中の投稿 ID をまとめて 1 回の購読で数える
import { NDKKind, NDKSubscriptionCacheUsage, zapInvoiceFromEvent, type NDKEvent } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { ndk } from "./ndk";

export type NoteStats = {
  replies: number;
  reposts: number;
  likes: number;
  zapSats: number;
  likedByMe: boolean;
  repostedByMe: boolean;
  /** 自分のリポスト（取り消すときに消すイベント） */
  myRepostId?: string;
  zappedByMe: boolean;
  /** 自分のリアクション（取り消すときに消すイベント）と、その中身（+ や絵文字） */
  myReactionId?: string;
  myReaction?: string;
  /** リアクションの中身ごとの数（+ は ♥ として数える） */
  emojis: Record<string, number>;
  /** カスタム絵文字のリアクション（:shortcode:）の画像 */
  emojiUrls: Record<string, string>;
};

const EMPTY: NoteStats = {
  replies: 0,
  reposts: 0,
  likes: 0,
  zapSats: 0,
  likedByMe: false,
  repostedByMe: false,
  zappedByMe: false,
  emojis: {},
  emojiUrls: {},
};

/** リアクションの中身を表示用にそろえる（+ と空は ♥、:shortcode: はそのまま） */
export function reactionLabel(content: string): string {
  const c = content.trim();
  return c === "" || c === "+" ? "♥" : c;
}

type StatsState = { byId: Record<string, NoteStats> };

export const useStatsStore = create<StatsState>()(() => ({ byId: {} }));

export function useNoteStats(id: string): NoteStats {
  return useStatsStore((s) => s.byId[id] ?? EMPTY);
}

/** 自分の操作の結果を先に数へ反映する（送信に失敗したら戻す） */
export function bumpStats(id: string, fn: (s: NoteStats) => NoteStats) {
  useStatsStore.setState((st) => ({ byId: { ...st.byId, [id]: fn(st.byId[id] ?? EMPTY) } }));
}

const watched = new Set<string>();
const counted = new Set<string>();

/** 数え直した回数。前のアカウントのときに始めた購読から遅れて届いた反応は数えない */
let generation = 0;

/** アカウントを切り替えたときに数え直す（「自分がいいね済み」などは人ごとに違う） */
export function resetStats() {
  generation += 1;
  watched.clear();
  counted.clear();
  useStatsStore.setState({ byId: {} });
}

/** 自分で送った反応を、あとで購読から届いたときに二重に数えないようにする */
export function markCounted(eventId: string) {
  counted.add(eventId);
}
const CHUNK = 150;

/** e タグのうち、対象の投稿を指しているもの（返信・リアクションは最後の e タグが対象） */
function targetIds(event: NDKEvent, ids: Set<string>): string[] {
  const eTags = event.tags.filter((t) => t[0] === "e" && ids.has(t[1]));
  if (event.kind === NDKKind.Text) {
    // 返信は reply マーカー付き、なければ最後の e タグを返信先とみなす
    const reply = eTags.find((t) => t[3] === "reply") ?? eTags.find((t) => t[3] === "root");
    const target = reply ?? eTags[eTags.length - 1];
    return target ? [target[1]] : [];
  }
  const last = eTags[eTags.length - 1];
  return last ? [last[1]] : [];
}

function zapSenderPubkey(event: NDKEvent): string | undefined {
  const desc = event.tagValue("description");
  if (!desc) return undefined;
  try {
    return (JSON.parse(desc) as { pubkey?: string }).pubkey;
  } catch {
    return undefined;
  }
}

function apply(event: NDKEvent, ids: Set<string>, me: string | null) {
  if (counted.has(event.id)) return;
  counted.add(event.id);
  const targets = targetIds(event, ids);
  if (targets.length === 0) return;

  useStatsStore.setState((s) => {
    const byId = { ...s.byId };
    for (const id of targets) {
      const cur = { ...(byId[id] ?? EMPTY) };
      switch (event.kind) {
        case NDKKind.Text:
          cur.replies += 1;
          break;
        case NDKKind.Repost:
        case NDKKind.GenericRepost:
          cur.reposts += 1;
          if (event.pubkey === me) {
            cur.repostedByMe = true;
            cur.myRepostId = event.id;
          }
          break;
        case NDKKind.Reaction: {
          if (event.content === "-") break;
          cur.likes += 1;
          const label = reactionLabel(event.content);
          cur.emojis = { ...cur.emojis, [label]: (cur.emojis[label] ?? 0) + 1 };
          const custom = event.tags.find((t) => t[0] === "emoji" && `:${t[1]}:` === label && t[2]);
          if (custom) cur.emojiUrls = { ...cur.emojiUrls, [label]: custom[2] };
          if (event.pubkey === me) {
            cur.likedByMe = true;
            cur.myReactionId = event.id;
            cur.myReaction = event.content;
          }
          break;
        }
        case NDKKind.Zap: {
          const invoice = zapInvoiceFromEvent(event);
          if (invoice?.amount) cur.zapSats += Math.floor(invoice.amount / 1000);
          if (me && zapSenderPubkey(event) === me) cur.zappedByMe = true;
          break;
        }
      }
      byId[id] = cur;
    }
    return { byId };
  });
}

/** まだ数えていない投稿の反応を取りに行く。結果は useNoteStats で読む */
export function watchStats(ids: string[], me: string | null) {
  const fresh = ids.filter((id) => !watched.has(id));
  if (fresh.length === 0) return;
  fresh.forEach((id) => watched.add(id));
  const gen = generation;

  for (let i = 0; i < fresh.length; i += CHUNK) {
    const chunk = fresh.slice(i, i + CHUNK);
    const idSet = new Set(chunk);
    ndk.subscribe(
      {
        kinds: [NDKKind.Text, NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Reaction, NDKKind.Zap],
        "#e": chunk,
      },
      {
        closeOnEose: true,
        groupable: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (event) => {
          if (gen === generation) apply(event, idSet, me);
        },
      },
    );
  }
}
