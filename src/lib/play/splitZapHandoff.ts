// 割り勘 Zap（遊び機能 splitZap）：Zap の画面から割り勘の画面（app/zap-split.tsx）へ、入れた額とひとことを渡す。
// URL（?sats=…&comment=…）では渡さない：URL はアプリの外のリンク（satsosnostr://zap-split?…）からも作れるので、
// URL に額・ひとことがあれば「リンクから入ったもの」として画面に出す（compose.tsx と同じ）。アプリの中から開いたときは、ここで渡す。
// 渡したものは、同じ相手（投稿・人）の画面が少しのあいだに開いたときだけ使う（tests/unit/splitZapHandoff.test.ts）
const TTL_MS = 30_000;

let pending: { target: string; sats: number; comment: string; at: number } | null = null;

const targetKey = (event: string | undefined, pubkey: string | undefined) => `${event ?? ""}:${pubkey ?? ""}`;

/** Zap の画面の「割り勘で送る」を押したとき */
export function handOffSplitZap(event: string | undefined, pubkey: string, sats: number, comment: string, now = Date.now()) {
  pending = { target: targetKey(event, pubkey), sats, comment, at: now };
}

/**
 * 割り勘の画面を開いたとき：アプリの中から、この相手について渡されたもの。なければ null。
 * 読んでも消さない（React の StrictMode は useState の初めの値を 2 回作る）。時間がたったものは使わない
 */
export function splitZapHandoff(event: string | undefined, pubkey: string | undefined, now = Date.now()): { sats: number; comment: string } | null {
  const p = pending;
  if (!p || now - p.at > TTL_MS || now < p.at) return null;
  if (p.target !== targetKey(event, pubkey)) return null;
  return { sats: p.sats, comment: p.comment };
}
