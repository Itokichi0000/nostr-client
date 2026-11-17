// 使い捨て投稿（遊び機能 burner。ブラウザと Mac アプリだけ）：その場で作った鍵で 1 つだけ投稿して、鍵を捨てる。
// ここは、続けて上げられる間と長さの決まりだけ（画面の部品を import しない。tests/unit/burner.test.ts）。送るのは nostr/burner.ts

/** 続けて上げられるのは、1 分に 1 回まで */
export const BURNER_GAP_MS = 60_000;
/** 本文の長さ（文字数） */
export const BURNER_MAX_CHARS = 1000;

/** 次に上げられるまでの残り（ミリ秒。0 なら上げられる）。時計が戻っていたら、待たせない */
export function burnerWaitMs(now: number, lastAt: number): number {
  if (!Number.isFinite(lastAt) || lastAt <= 0 || now < lastAt) return 0;
  return Math.max(0, BURNER_GAP_MS - (now - lastAt));
}

/** 送る本文：前後の空白を落とす。空・長すぎるものは null */
export function burnerBody(text: string): string | null {
  const body = text.trim();
  if (!body || [...body].length > BURNER_MAX_CHARS) return null;
  return body;
}
