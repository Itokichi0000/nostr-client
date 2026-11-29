// 広場の「本当の反応」：吹き出し・いまの声に出ている投稿へ、いま届いたリアクション・リポスト・Zap・返信を聞く。
// 届いたものは反応の数に足し（stats.ts の countLive。同じイベントは 1 回だけ）、広場の演出に渡す。
// 作り話はしない：演出を出すのは、ここに本当に届いたものだけ（開いたときの昔の反応では出さない）
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useEffect, useRef, useState } from "react";

import { subscribeRole } from "@/nostr/relayUse";
import { verified } from "@/nostr/sigQueue";
import { countLive } from "@/nostr/stats";
import { readZapReceipt } from "@/nostr/zapReceipt";
import { isGenuineZapReceipt } from "@/nostr/zapProvider";

export type LiveHit =
  /** だれかがリアクションした（label は ♥・絵文字など。押した人は出さない＝確かめていないので） */
  | { kind: "react"; author: string; postId: string; label: string }
  | { kind: "repost"; author: string; postId: string }
  | { kind: "zap"; author: string; postId: string; sats: number }
  /** 返信（reply は署名を確かめたもの。返信した人が広場にいれば、その人が歩いてくる） */
  | { kind: "reply"; author: string; postId: string; reply: NDKEvent };

/** 聞く投稿の組が変わっても、購読を作り直すのはこの間をあけて（新着のたびに REQ を送り直さない） */
const RESUB_MS = 4000;
/** 広場を開いた時刻より、これだけ前に書かれたものまでは「いま届いた」とみなす（時計のずれ） */
const SKEW_SEC = 30;
/** 一度に聞く投稿の数 */
const MAX_IDS = 60;

/** 反応の向いている先（聞いている投稿のうち、いちばん当てはまるもの） */
function targetOf(event: NDKEvent, ids: ReadonlyMap<string, string>): string | null {
  const es = event.tags.filter((t) => t[0] === "e" && typeof t[1] === "string" && ids.has(t[1]));
  if (es.length === 0) return null;
  if (event.kind === NDKKind.Text) {
    // NIP-10：reply の印のもの、なければ root、印のない古い形は最後のもの。mention は返信ではない
    const reply = es.find((t) => t[3] === "reply") ?? es.find((t) => t[3] === "root") ?? es.filter((t) => !t[3]).at(-1);
    return reply?.[1] ?? null;
  }
  // NIP-25・NIP-18：最後の e タグが向いている先
  return es.at(-1)![1];
}

/**
 * posts：聞く投稿（id → 書いた人）。active が false のあいだ（ほかの画面・アプリが裏）は聞かない。
 * onHit は、聞き始めたあとに届いた反応ごとに呼ぶ（自分の反応は呼ばない。自分のものは送れたときに広場が出す）
 */
export function usePlazaLive(posts: ReadonlyMap<string, string>, active: boolean, me: string | null, onHit: (hit: LiveHit) => void) {
  const onHitRef = useRef(onHit);
  useEffect(() => {
    onHitRef.current = onHit;
  }, [onHit]);
  const postsRef = useRef(posts);
  useEffect(() => {
    postsRef.current = posts;
  }, [posts]);

  // 聞く組（並べた id）。変わっても RESUB_MS は前の組のまま
  const want = [...posts.keys()].slice(0, MAX_IDS).sort().join(",");
  const [key, setKey] = useState(want);
  const keyAt = useRef(0);
  useEffect(() => {
    if (want === key) return;
    const wait = Math.max(0, RESUB_MS - (Date.now() - keyAt.current));
    const id = setTimeout(() => {
      keyAt.current = Date.now();
      setKey(want);
    }, wait);
    return () => clearTimeout(id);
  }, [want, key]);

  // 演出を出したイベント（購読を作り直しても、同じものでもう一度出さない）
  const played = useRef(new Set<string>());
  // 広場を開いた時刻。これより前の反応では演出しない（数だけ足す）。購読を作り直すあいだに届いた反応を
  // 取りこぼさないよう、購読ごとの EOSE ではなく、開いた時刻で分ける
  const [openedAt] = useState(() => Math.floor(Date.now() / 1000));
  /**
   * 前の購読が聞き終えた時刻（作り直し・ほかの画面から戻ったとき、そこから後だけを聞く）。
   * 前は作り直すたびに、広場を開いてからの反応を全部受け取り直していた（いまの声に新しい投稿が来るたび、数秒おきに。
   * 開いている時間が長いほど重くなった。2026-11-03）。新しく加わった投稿のそれまでの反応は、反応の数の問い合わせ
   * （watchStats。広場が聞く投稿を渡している）が数える
   */
  const heardUntil = useRef(0);

  useEffect(() => {
    if (!active || !key) return;
    const ids = key.split(",");
    const since = Math.max(openedAt, heardUntil.current) - 120;
    let sub: NDKSubscription | null = null;
    const onEvent = (event: NDKEvent) => {
      const map = postsRef.current;
      countLive(event, me);
      // 開く前の反応では演出しない（数だけ足す）
      if ((event.created_at ?? 0) < openedAt - SKEW_SEC) return;
      if (!event.id || played.current.has(event.id) || event.pubkey === me) return;
      const postId = targetOf(event, map);
      const author = postId ? map.get(postId) : undefined;
      if (!postId || !author) return;
      played.current.add(event.id);
      if (played.current.size > 2000) played.current = new Set([...played.current].slice(-1000));
      const emit = (hit: LiveHit) => onHitRef.current(hit);
      switch (event.kind) {
        case NDKKind.Reaction: {
          if (event.content === "-") return;
          const c = event.content.trim();
          emit({ kind: "react", author, postId, label: c === "" || c === "+" ? "❤️" : c });
          return;
        }
        case NDKKind.Repost:
        case NDKKind.GenericRepost:
          emit({ kind: "repost", author, postId });
          return;
        case NDKKind.Zap: {
          // 中の Zap リクエストと、受領の署名・書いたのが受け取った人の Zap のサーバーかを確かめたものだけ
          // （だれでも書ける偽の受領で、大きな額の ⚡ を出さない）。受け取った人は、この投稿を書いた人だけ
          // （自分宛ての受領に、ほかの人の投稿の e タグを付けて ⚡ を出させない）
          const zap = readZapReceipt(event);
          if (!zap || zap.eventId !== postId || zap.sender === me) return;
          void isGenuineZapReceipt(event, [author]).then((ok) => {
            if (ok) emit({ kind: "zap", author, postId, sats: zap.sats });
          });
          return;
        }
        case NDKKind.Text:
          // 返信した人を広場で動かすので、署名を確かめてから
          void verified(event).then((ok) => {
            if (ok) emit({ kind: "reply", author, postId, reply: event });
          });
          return;
      }
    };
    sub = subscribeRole(
      { kinds: [NDKKind.Text, NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Reaction, NDKKind.Zap], "#e": ids, since },
      {
        closeOnEose: false,
        groupable: false,
        // 数えるだけ（演出に使う返信と Zap は、使う前に確かめる。Zap の額は stats.ts が確かめてから足す）。端末のキャッシュには残さない
        skipVerification: true,
        dontSaveToCache: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        onEvent,
      },
      "general",
    );
    return () => {
      sub?.stop();
      heardUntil.current = Math.floor(Date.now() / 1000);
    };
  }, [active, key, me, openedAt]);
}
