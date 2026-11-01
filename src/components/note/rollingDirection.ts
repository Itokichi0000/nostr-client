// 数の入れ替わり（RollingCount）の向きと長さ
/** 入れ替わる動きの長さ */
export const ROLL_MS = 180;

/** 「2.1k」「21」「1.2M」を数にする（読めなければ NaN） */
function amount(s: string): number {
  const m = s.trim().match(/^(\d+(?:\.\d+)?)([kM]?)$/);
  if (!m) return Number.NaN;
  return Number(m[1]) * (m[2] === "k" ? 1000 : m[2] === "M" ? 1_000_000 : 1);
}

/** 増えたら 1（下から入る）、減ったら -1（上から入る） */
export function rollDirection(before: string, after: string): 1 | -1 {
  const a = amount(before);
  const b = amount(after);
  return Number.isFinite(a) && Number.isFinite(b) && b < a ? -1 : 1;
}

/** 行が出てから、これより前の数の変化は動かさない（読み込みで数が埋まるところ） */
const SETTLE_MS = 2000;
const firstSeen = new Map<string, number>();

/** この投稿の数を、出てから SETTLE_MS より長く見せているか（はじめて聞かれた時刻を覚える） */
export function settledFor(scope: string | undefined): boolean {
  if (!scope) return false;
  const now = Date.now();
  const at = firstSeen.get(scope);
  if (at === undefined) {
    firstSeen.set(scope, now);
    if (firstSeen.size > 600) firstSeen.delete(firstSeen.keys().next().value as string);
    return false;
  }
  return now - at > SETTLE_MS;
}
