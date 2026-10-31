// 絵文字だけの文か、その数（DM で、絵文字だけのメッセージを吹き出しなしで大きく出す。LINE・Messenger・Amethyst の JumboEmoji と同じ）
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s){1,40}$/u;
/** 1 つの絵文字（肌の色・家族などのつなぎを含む）。書記素で数えられない古い環境のため */
const ONE_EMOJI = /\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?){0,6}|\p{Regional_Indicator}{2}/gu;

/** 大きく出す絵文字の数の上限 */
export const JUMBO_MAX = 3;

/** 絵文字だけなら、その数（1〜3）。それ以外（文字がまざる・4 つ以上・空）は 0 */
export function jumboEmojiCount(text: string): number {
  const t = text.trim();
  if (!t || t.length > 60 || /[0-9#*]/.test(t) || !EMOJI_ONLY.test(t)) return 0;
  let n = 0;
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: "grapheme" }) => { segment: (s: string) => Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) {
    for (const g of new Seg(undefined, { granularity: "grapheme" }).segment(t)) if (g.segment.trim()) n++;
  } else n = (t.match(ONE_EMOJI) ?? []).length;
  return n >= 1 && n <= JUMBO_MAX ? n : 0;
}

/** 数ごとの文字の大きさ */
export function jumboSize(n: number): number {
  return n === 1 ? 44 : n === 2 ? 36 : 30;
}
