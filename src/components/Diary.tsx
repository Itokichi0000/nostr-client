// のろしの記録のマス目（日ごとの投稿数を、週ごとの列に並べる）。描くのはプロフィールの NoroshiRecord（profile/CardParts.tsx）
import { dayKey } from "@/nostr/diary";

const WEEKS = 53;
const DAY = 86400;

type Cell = { key: string; at: number; count: number; future: boolean };

/** いちばん新しい週が右端。左上がおよそ weeks 週前の日曜日 */
export function buildGrid(counts: Map<string, number>, now: number, weeks = WEEKS): Cell[][] {
  const today = new Date(now * 1000);
  today.setHours(12, 0, 0, 0);
  const todaySec = Math.floor(today.getTime() / 1000);
  const start = todaySec - (today.getDay() + (weeks - 1) * 7) * DAY;
  const out: Cell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: Cell[] = [];
    for (let d = 0; d < 7; d++) {
      const at = start + (w * 7 + d) * DAY;
      const key = dayKey(at);
      col.push({ key, at, count: counts.get(key) ?? 0, future: at > todaySec + DAY / 2 });
    }
    out.push(col);
  }
  return out;
}
