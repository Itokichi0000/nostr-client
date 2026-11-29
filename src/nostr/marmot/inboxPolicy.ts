// 招待（Welcome）の置き場の決まり（inbox.ts が使う。ライブラリも置き場も読まない、計算だけ）。
// 知らない人は鍵をいくつでも作れて、封筒もただで送れる。なので：
//   ・1 人から置いておく招待は、少しだけ（同じ人の古いものから入れ替える）
//   ・置き場がいっぱいのときは、フォローしていない人の古い招待から捨てる（フォローしている人の招待は、知らない人に押し出されない）
//   ・全部がフォローしている人の招待で埋まっていたら、知らない人の招待は置かない

/** 端末に置いておく招待の数 */
export const MAX_WELCOMES = 40;
/** 1 人から置いておく招待の数 */
export const MAX_WELCOMES_PER_SENDER = 3;

export type WelcomeSlot = { key: string; from: string; receivedAt: number };

/**
 * 新しい招待（from から）を置くときに、先に消すもの（key）と、置いてよいかを決める。
 * followed はその人をフォローしているか
 */
export function planWelcomeStore(
  existing: readonly WelcomeSlot[],
  from: string,
  followed: (pubkey: string) => boolean,
  maxTotal = MAX_WELCOMES,
  maxPerSender = MAX_WELCOMES_PER_SENDER,
): { accept: boolean; evict: string[] } {
  const oldestFirst = [...existing].sort((a, b) => a.receivedAt - b.receivedAt);
  const evict = new Set<string>();
  // 同じ人のものが多すぎるなら、その人の古いものから入れ替える（ほかの人の招待には触らない）
  const same = oldestFirst.filter((s) => s.from === from);
  for (const s of same.slice(0, Math.max(0, same.length - maxPerSender + 1))) evict.add(s.key);
  let left = oldestFirst.filter((s) => !evict.has(s.key));
  // いっぱいなら、フォローしていない人の古いものから捨てる
  while (left.length >= maxTotal) {
    const victim = left.find((s) => !followed(s.from)) ?? (followed(from) ? left[0] : undefined);
    if (!victim) return { accept: false, evict: [] };
    evict.add(victim.key);
    left = left.filter((s) => s.key !== victim.key);
  }
  return { accept: true, evict: [...evict] };
}
