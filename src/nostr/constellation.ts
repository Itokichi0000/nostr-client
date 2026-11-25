// 星座：自分とよく反応しあっている人を数える。
// 自分が送った反応（いいね・リポスト・返信）と、自分に届いた通知（Alerts）を合わせて点にする
import { getReplyTag, NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";

import { useAlertsStore, wantAllAlerts, type AlertType } from "./alerts";
import { useMutedPubkeys } from "./mute";
import { ndk } from "./ndk";

export type Star = {
  pubkey: string;
  score: number;
  /** 自分から相手へ / 相手から自分へ の反応の数 */
  given: number;
  received: number;
};

/** 星座に描く人数 */
export const MAX_STARS = 36;
const MY_EVENTS = 600;
const WAIT_MS = 8000;

/** 届いた通知の重み（返信・Zap は、いいねより強いつながり） */
const RECEIVED_WEIGHT: Record<AlertType, number> = {
  like: 1,
  repost: 2,
  quote: 2,
  mention: 2,
  reply: 3,
  zap: 3,
  keyword: 0,
  post: 0,
  reminder: 0,
  badge: 1,
  rsvp: 1,
  vote: 1,
  collab: 3,
};

/** 自分が送った反応を、相手ごとの点にする */
export function givenScores(events: NDKEvent[], me: string): Map<string, number> {
  const out = new Map<string, number>();
  const add = (p: string | undefined, n: number) => {
    if (!p || p === me) return;
    out.set(p, (out.get(p) ?? 0) + n);
  };
  for (const e of events) {
    // リアクション・リポストの最後の p タグは、反応した投稿の作者（NIP-25・NIP-18）
    const lastP = e.tags.filter((t) => t[0] === "p").at(-1)?.[1];
    if (e.kind === NDKKind.Reaction) add(lastP, 1);
    else if (e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost) add(lastP, 2);
    else if (e.kind === NDKKind.Text && getReplyTag(e)) {
      const to = [...new Set(e.tags.filter((t) => t[0] === "p" && t[1] && t[1] !== me).map((t) => t[1]))];
      for (const p of to) add(p, 3 / to.length);
    }
  }
  return out;
}

let lastMine: { me: string; events: NDKEvent[]; at: number } | null = null;
const MINE_CACHE_MS = 10 * 60_000;
const freshMine = (me: string) => !!lastMine && lastMine.me === me && Date.now() - lastMine.at < MINE_CACHE_MS;

/** 自分の最近の反応を取りに行き、通知と合わせて星にする */
export function useConstellation(me: string | null): { stars: Star[]; loading: boolean } {
  const [mine, setMine] = useState<{ me: string; events: NDKEvent[] } | null>(null);
  useEffect(() => {
    if (!me) return;
    // プロフィールを開くたびに 600 件を取り直さないよう、10 分は前に取ったものを使う
    if (freshMine(me)) return;
    const events: NDKEvent[] = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      lastMine = { me, events: [...events], at: Date.now() };
      setMine(lastMine);
    };
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Text, NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Reaction], authors: [me], limit: MY_EVENTS },
      {
        closeOnEose: true,
        // 自分のイベントの数を数えるだけ
        skipVerification: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        // 署名を確かめずに数えるだけなので、端末のキャッシュに残さない（NDK はキャッシュから読むときに確かめないので、
        // 残すと偽物がほかの画面に本物として出る）
        dontSaveToCache: true,
        onEvent: (e: NDKEvent) => {
          events.push(e);
        },
        onEose: finish,
      },
    );
    const timer = setTimeout(finish, WAIT_MS);
    return () => {
      done = true;
      clearTimeout(timer);
      sub.stop();
    };
  }, [me]);

  // 読んだ通知も星にする（通知は一覧を開くまで確かめを後回しにしている）
  useEffect(() => wantAllAlerts(), []);
  const alerts = useAlertsStore((s) => s.items);
  const muted = useMutedPubkeys();
  // 前に取ったもの（10 分以内）があれば、それを使う
  const mineNow = me && mine?.me !== me && freshMine(me) ? lastMine : mine;
  const loaded = !!me && mineNow?.me === me;

  const stars = useMemo(() => {
    if (!me) return [];
    const given = loaded ? givenScores(mineNow!.events, me) : new Map<string, number>();
    const received = new Map<string, number>();
    for (const item of Object.values(alerts)) {
      const w = RECEIVED_WEIGHT[item.type];
      if (!w) continue;
      for (const p of item.actors) if (p !== me) received.set(p, (received.get(p) ?? 0) + w);
    }
    const people = new Set([...given.keys(), ...received.keys()]);
    return [...people]
      .filter((p) => !muted.has(p))
      .map((p) => {
        const g = given.get(p) ?? 0;
        const r = received.get(p) ?? 0;
        // 片方だけより、反応しあっている人を明るく
        return { pubkey: p, given: Math.round(g), received: Math.round(r), score: g + r + Math.min(g, r) };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_STARS);
  }, [me, mineNow, loaded, alerts, muted]);

  return { stars, loading: !!me && !loaded };
}
