// 投稿ルーレット（遊び機能 draftRoulette）：下書きの中から 1 つをくじで選ぶ。
// 選ぶだけで、送らない（送るのは、本人が投稿画面で投稿ボタンを押したとき）。画面の部品を import しない（tests/unit/roulette.test.ts）

/**
 * 0〜count-1 から 1 つ選ぶ。前に当たったもの（last）は、ほかにあれば続けて選ばない。
 * count が 0 以下なら -1。rand：0 以上 1 未満の乱数
 */
export function spinIndex(count: number, rand: () => number = Math.random, last = -1): number {
  if (!Number.isInteger(count) || count <= 0) return -1;
  if (count === 1) return 0;
  const raw = rand();
  const r = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  if (last < 0 || last >= count) return Math.floor(r * count);
  // 前のものを除いた count-1 個から選ぶ
  const i = Math.floor(r * (count - 1));
  return i >= last ? i + 1 : i;
}
