// 投稿画面（app/compose.tsx）の、部品を持たない小さな計算と選びもの。
// 消える時間・投票の締め切りの選択肢、カーソルの位置、「@名前」の読み取り、連投のタグの振り分け

/** 消えるまでの時間（NIP-40） */
export const EXPIRE_CHOICES: { label: string; sec: number }[] = [
  { label: "1 時間", sec: 3600 }, // i18n-ignore（出すところで t() で訳す）
  { label: "24 時間", sec: 86400 }, // i18n-ignore（出すところで t() で訳す）
  { label: "7 日", sec: 7 * 86400 }, // i18n-ignore（出すところで t() で訳す）
];

/** 投票の締め切り */
export const POLL_ENDS: { label: string; sec: number | null }[] = [
  { label: "1 日", sec: 86400 }, // i18n-ignore（出すところで t() で訳す）
  { label: "3 日", sec: 3 * 86400 }, // i18n-ignore（出すところで t() で訳す）
  { label: "7 日", sec: 7 * 86400 }, // i18n-ignore（出すところで t() で訳す）
  { label: "なし", sec: null }, // i18n-ignore（出すところで t() で訳す）
];

/**
 * 入力の前後を比べて、変わったところの直後（＝カーソルの位置）を求める。
 * onSelectionChange は入力より遅れて届くことがあるので、こちらを基準にする
 */
export function cursorAfterEdit(prev: string, next: string): number {
  const max = Math.min(prev.length, next.length);
  let head = 0;
  while (head < max && prev[head] === next[head]) head++;
  let tail = 0;
  while (
    tail < max - head &&
    prev[prev.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail++;
  return next.length - tail;
}

/** カーソルの直前が「@名前」のときは、その名前（候補を出す） */
export function mentionQuery(text: string, cursor: number): string | null {
  const m = text.slice(0, cursor).match(/(^|\s)@([^\s@]{0,30})$/);
  return m ? m[2] : null;
}

/** 連投で、このタグをこの投稿に付けるか（絵文字・画像はその本文にあるときだけ。閲覧注意などは全部に） */
export function tagBelongs(tag: string[], part: string): boolean {
  if (tag[0] === "emoji") return part.includes(`:${tag[1]}:`);
  if (tag[0] === "imeta") {
    const url = tag.find((v) => v.startsWith("url "))?.slice(4);
    return !url || part.includes(url);
  }
  return true;
}
