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
