// 今日のふりかえり：今日（朝 5 時から）上げたのろしと、届いた反応。夜になるとホームに出す
import { NDKKind, NDKSubscriptionCacheUsage, getReplyTag, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { POLL_KIND } from "./polls";
import { ndk } from "./ndk";
import { readZapReceipt } from "./zapReceipt";

/** 1 日の区切り（夜ふかしの投稿は前の日に数える） */
const DAY_STARTS_AT = 5;

/** いまの「今日」が始まった時刻（秒） */
export function dayStart(now = new Date()): number {
  const d = new Date(now);
  if (d.getHours() < DAY_STARTS_AT) d.setDate(d.getDate() - 1);
  d.setHours(DAY_STARTS_AT, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

/** ふりかえりを出す時間（夕方 18 時から朝まで） */
export function isRecapTime(now = new Date()): boolean {
  const h = now.getHours();
  return h >= 18 || h < DAY_STARTS_AT;
}

export type Recap = {
  /** 今日上げた投稿（返信を含む） */
  posts: number;
  replies: number;
  likes: number;
  reposts: number;
  /** 届いた返信・メンション */
  repliesIn: number;
  zaps: number;
  sats: number;
  /** よく反応しあった人（多い順） */
  people: { pubkey: string; n: number }[];
  /** いちばん反応の多かった自分の投稿 */
  best: { id: string; content: string; n: number } | null;
  /** いちばん早い・遅い投稿の時刻 */
  first?: number;
  last?: number;
};

const EMPTY: Recap = { posts: 0, replies: 0, likes: 0, reposts: 0, repliesIn: 0, zaps: 0, sats: 0, people: [], best: null };

/** 今日のふりかえりを集める（enabled のあいだだけ） */
export function useDayRecap(me: string | null, enabled: boolean): { recap: Recap; loading: boolean } {
  const [state, setState] = useState<{ key: string; recap: Recap; loading: boolean }>({ key: "", recap: EMPTY, loading: false });
  const since = dayStart();
  const key = `${me}:${since}:${enabled}`;

  useEffect(() => {
    if (!me || !enabled) return;
    const mine = new Map<string, NDKEvent>();
    const incoming = new Map<string, NDKEvent>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let done = 0;

    const compute = (): Recap => {
      const myPosts = [...mine.values()].filter((e) => e.kind === NDKKind.Text || e.kind === POLL_KIND);
      const r: Recap = { ...EMPTY, people: [], best: null };
      r.posts = myPosts.length;
      r.replies = myPosts.filter((e) => !!getReplyTag(e)).length;
      const times = myPosts.map((e) => e.created_at ?? 0).sort((a, b) => a - b);
      r.first = times[0];
      r.last = times.at(-1);
      const byPerson = new Map<string, number>();
      const byPost = new Map<string, number>();
      const bump = (pk: string, target?: string) => {
        if (pk === me) return;
        byPerson.set(pk, (byPerson.get(pk) ?? 0) + 1);
        if (target && mine.has(target)) byPost.set(target, (byPost.get(target) ?? 0) + 1);
      };
      const lastE = (e: NDKEvent) => e.tags.filter((t) => t[0] === "e").at(-1)?.[1];
      for (const e of incoming.values()) {
        if (e.pubkey === me) continue;
        if (e.kind === NDKKind.Reaction && e.content !== "-") {
          r.likes += 1;
          bump(e.pubkey, lastE(e));
        } else if (e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost) {
          r.reposts += 1;
          bump(e.pubkey, lastE(e));
        } else if (e.kind === NDKKind.Text) {
          r.repliesIn += 1;
          bump(e.pubkey, getReplyTag(e)?.[1]);
        } else if (e.kind === NDKKind.Zap) {
          // 中の Zap リクエストを確かめたものだけ数える
          const z = readZapReceipt(e);
          if (!z || z.sender === me) continue;
          r.zaps += 1;
          r.sats += z.sats;
          bump(z.sender, z.eventId);
        }
      }
      // 自分から反応した人も「交わした人」に入れる
      for (const e of mine.values()) {
        if (e.kind !== NDKKind.Reaction && e.kind !== NDKKind.Text) continue;
        const p = e.tags.filter((t) => t[0] === "p").at(-1)?.[1];
        if (p && (e.kind === NDKKind.Reaction || getReplyTag(e))) bump(p);
      }
      r.people = [...byPerson].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([pubkey, n]) => ({ pubkey, n }));
      const best = [...byPost].sort((a, b) => b[1] - a[1])[0];
      if (best) r.best = { id: best[0], content: mine.get(best[0])?.content ?? "", n: best[1] };
      return r;
    };
    const flush = () => {
      timer = null;
      setState({ key, recap: compute(), loading: done < 2 });
    };
    const schedule = () => {
      if (!timer) timer = setTimeout(flush, 250);
    };
    const opts = { closeOnEose: false, groupable: false, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL } as const;
    const a = ndk.subscribe(
      { kinds: [NDKKind.Text, POLL_KIND as NDKKind, NDKKind.Reaction], authors: [me], since },
      {
        ...opts,
        onEvent: (e) => {
          mine.set(e.id, e);
          schedule();
        },
        onEose: () => {
          done += 1;
          schedule();
        },
      },
    );
    const b = ndk.subscribe(
      { kinds: [NDKKind.Text, NDKKind.Reaction, NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Zap], "#p": [me], since },
      {
        ...opts,
        onEvent: (e) => {
          incoming.set(e.id, e);
          schedule();
        },
        onEose: () => {
          done += 1;
          schedule();
        },
      },
    );
    return () => {
      a.stop();
      b.stop();
      if (timer) clearTimeout(timer);
    };
  }, [me, enabled, since, key]);

  return state.key === key ? { recap: state.recap, loading: state.loading } : { recap: EMPTY, loading: enabled };
}
