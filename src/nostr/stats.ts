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
  // まとめて書く前の反応があれば先に書く（あとから古い下書きで上書きしないように）
  flushNow();
  useStatsStore.setState((st) => ({ byId: { ...st.byId, [id]: fn(st.byId[id] ?? EMPTY) } }));
}

/**
 * 届いた反応は、1 件ずつではなくまとめて書く（人気の投稿では数千件届き、1 件ごとに書くと全部の行が
 * そのたびに描き直されて画面が数秒止まっていた）
 */
let pending: Record<string, NoteStats> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const FLUSH_MS = 60;

function draft(id: string): NoteStats {
  pending ??= {};
  let cur = pending[id];
  if (!cur) {
    const base = useStatsStore.getState().byId[id] ?? EMPTY;
    cur = { ...base, emojis: { ...base.emojis }, emojiUrls: { ...base.emojiUrls } };
    pending[id] = cur;
  }
  return cur;
}

function flushNow() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  const p = pending;
  pending = null;
  if (p) useStatsStore.setState((st) => ({ byId: { ...st.byId, ...p } }));
}

function scheduleFlush() {
  if (!flushTimer) flushTimer = setTimeout(flushNow, FLUSH_MS);
}

const watched = new Set<string>();
const counted = new Set<string>();

/** 数え直した回数。前のアカウントのときに始めた購読から遅れて届いた反応は数えない */
let generation = 0;

/** アカウントを切り替えたときに数え直す（「自分がいいね済み」などは人ごとに違う） */
export function resetStats() {
  generation += 1;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  pending = null;
  watched.clear();
  counted.clear();
  optimisticZaps.clear();
  useStatsStore.setState({ byId: {} });
}

/** 自分で送った反応を、あとで購読から届いたときに二重に数えないようにする */
export function markCounted(eventId: string) {
  counted.add(eventId);
}

/**
 * 自分の Zap で先に足した sats（投稿ごと）。Zap の受領（kind 9735）は相手のウォレットが作るので、
 * 送った時点では id がわからない。あとで自分の受領が届いたら、先に足した分から引いて二重に数えない
 */
const optimisticZaps = new Map<string, number>();

export function bumpZapStats(id: string, sats: number) {
  optimisticZaps.set(id, (optimisticZaps.get(id) ?? 0) + sats);
  bumpStats(id, (s) => ({ ...s, zapSats: s.zapSats + sats, zappedByMe: true }));
}
/**
 * 1 回の問い合わせで数える投稿の数。多いとリレーの返す上限（500 件ほど）で反応が切れて数が減るので、小さく分ける。
 * まとめ（groupable）もしない。NDK が同じ時に出した問い合わせを 1 つにまとめてしまい、分けた意味がなくなるため
 */
const CHUNK = 25;

/**
 * 反応が向いている投稿（数えている投稿のうちの 1 つ）。
 * 返信は reply 印の e タグ（なければ root 印、印がなければ最後の e タグ）。mention 印（古い形式の引用）は返信ではない。
 * リアクション・リポスト・Zap は最後の e タグ
 */
function targetIds(event: NDKEvent): string[] {
  const eTags = event.tags.filter((t) => t[0] === "e" && t[1]);
  let target: string[] | undefined;
  if (event.kind === NDKKind.Text) {
    const marked = eTags.some((t) => t[3]);
    target = marked ? (eTags.find((t) => t[3] === "reply") ?? eTags.find((t) => t[3] === "root")) : eTags.at(-1);
  } else {
    target = eTags.at(-1);
  }
  return target && watched.has(target[1]) ? [target[1]] : [];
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

function apply(event: NDKEvent, me: string | null) {
  const targets = targetIds(event);
  if (targets.length === 0 || counted.has(event.id)) return;
  counted.add(event.id);
  if (targets.length === 0) return;

  {
    for (const id of targets) {
      const cur = draft(id);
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
          cur.emojis[label] = (cur.emojis[label] ?? 0) + 1;
          const custom = event.tags.find((t) => t[0] === "emoji" && `:${t[1]}:` === label && t[2]);
          if (custom) cur.emojiUrls[label] = custom[2];
          if (event.pubkey === me) {
            cur.likedByMe = true;
            cur.myReactionId = event.id;
            cur.myReaction = event.content;
          }
          break;
        }
        case NDKKind.Zap: {
          const invoice = zapInvoiceFromEvent(event);
          const sats = invoice?.amount ? Math.floor(invoice.amount / 1000) : 0;
          const mine = !!me && zapSenderPubkey(event) === me;
          const ahead = mine ? (optimisticZaps.get(id) ?? 0) : 0;
          // 先に足しておいた自分の Zap なら、その分は足さない
          if (ahead > 0 && sats <= ahead) optimisticZaps.set(id, ahead - sats);
          else cur.zapSats += sats;
          if (mine) cur.zappedByMe = true;
          break;
        }
      }
    }
  }
  scheduleFlush();
}

/** まだ数えていない投稿の反応を取りに行く。結果は useNoteStats で読む */
export function watchStats(ids: string[], me: string | null) {
  const fresh = ids.filter((id) => !watched.has(id));
  if (fresh.length === 0) return;
  fresh.forEach((id) => watched.add(id));
  const gen = generation;
  const opts = {
    closeOnEose: true,
    groupable: false,
    // 数を数えるだけなので、1 件ずつ署名を確かめない（数千件の確かめで画面が止まっていた。
    // 偽の反応が混ざっても数が多く見えるだけで、投稿・DM などの本体は今までどおり確かめる）
    skipVerification: true,
    cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
    onEvent: (event: NDKEvent) => {
      if (gen === generation) apply(event, me);
    },
  };

  for (let i = 0; i < fresh.length; i += CHUNK) {
    const chunk = fresh.slice(i, i + CHUNK);
    ndk.subscribe(
      {
        kinds: [NDKKind.Text, NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Reaction, NDKKind.Zap],
        "#e": chunk,
        limit: 2000,
      },
      opts,
    );
    // 自分の反応は別に聞く（人気の投稿で上の結果が切れても「いいね済み」がわかるように）
    if (me)
      ndk.subscribe({ kinds: [NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Reaction], authors: [me], "#e": chunk }, opts);
  }
}

/** 引っぱって更新したときなど：この投稿の数を、次の watchStats で取り直す（数えた反応は二重に数えない） */
export function forgetWatched(ids: string[]) {
  for (const id of ids) watched.delete(id);
}
