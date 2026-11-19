// のろし中（盛り上がっている投稿）の見分け。行（NoteRow）と、自分で印を描く並べ方（DesignLayouts の新聞の号外・RPG の「！」）が使う
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { usePlay } from "@/lib/play/flags";
import { burnLevel, legacyHot, type BurnLevel } from "@/lib/play/reactMath";
import { useNoteStats, useStatsStore } from "@/nostr/stats";

/** いまの時刻（秒）。描き直しを呼ばない（useNow は 1 分ごとに描き直す） */
const nowSec = () => Math.floor(Date.now() / 1000);

/**
 * 炎の段階（0〜4）。遊び機能「燃える投稿」がオンなら反応の数で 4 段階（lib/play/reactMath.ts の burnLevel）、
 * オフなら前からの「のろし中」（3 時間以内に 10 以上の反応で 2）だけ。
 * 反応が届くたびに行全体を描き直さないよう、段階が変わったときだけ描き直す（数そのものは見ない）
 */
export function useHeat(event: NDKEvent): BurnLevel {
  const staged = usePlay("burningPosts");
  const age = nowSec() - (event.created_at ?? 0);
  return useStatsStore((st) => {
    const s = st.byId[event.id];
    if (!s) return 0;
    const n = s.likes + s.reposts + s.replies;
    return staged ? burnLevel(n, age) : legacyHot(n, age);
  });
}

/** 「のろし中 · N 件の反応」の数（ここだけが反応のたびに描き直される） */
export function HotCount({ id }: { id: string }) {
  const s = useNoteStats(id);
  return <>{s.likes + s.reposts + s.replies}</>;
}
