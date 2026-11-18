// のろし中（盛り上がっている投稿）の見分け。行（NoteRow）と、自分で印を描く並べ方（DesignLayouts の新聞の号外・RPG の「！」）が使う
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { usePlay } from "@/lib/play/flags";
import { burnLevel, legacyHot, type BurnLevel } from "@/lib/play/reactMath";
import { useNoteStats, useStatsStore } from "@/nostr/stats";

/** いまの時刻（秒）。描き直しを呼ばない（useNow は 1 分ごとに描き直す） */
const nowSec = () => Math.floor(Date.now() / 1000);

/** 盛り上がっている投稿（のろし中）：3 時間以内に 10 以上の反応（リアクション・リポスト・返信） */
const HOT_WINDOW = 3 * 3600;
const HOT_MIN = 10;
/**
 * のろし中かどうか（true / false だけ）。反応が届くたびに行全体を描き直さないよう、数ではなく結果だけを見る
 * （反応の多い日本語圏のリレーでは、見えている行が 1 秒に何度も描き直されていた）
 */
export function useHot(event: NDKEvent): boolean {
  // 1 分ごとの時計を見ない（見えている行が 1 分ごとに全部描き直されていた）。古くなったのは、次に描き直したときにわかればよい
  const young = nowSec() - (event.created_at ?? 0) <= HOT_WINDOW;
  return useStatsStore((st) => {
    const s = st.byId[event.id];
    return young && !!s && s.likes + s.reposts + s.replies >= HOT_MIN;
  });
}

/**
 * 炎の段階（0〜4）。遊び機能「燃える投稿」がオンなら反応の数で 4 段階（lib/play/reactMath.ts の burnLevel）、
 * オフなら前からの「のろし中」（2）だけ。useHot と同じく、段階が変わったときだけ描き直す（数そのものは見ない）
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
