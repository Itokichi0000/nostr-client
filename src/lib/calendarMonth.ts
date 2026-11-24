// 予定（NIP-52）の月の表示の計算。部品を持たない（tests/unit/calendarMonth.test.ts）。
// 日付は端末の時刻で数える（calendar.ts の parseCalendar と同じ。日付で決まる予定は、その日の 0 時）

/** "YYYY-MM-DD"（端末の時刻） */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** unix 秒 → その日の "YYYY-MM-DD" */
export function dayKeyOf(sec: number): string {
  return dayKey(new Date(sec * 1000));
}

export type MonthCell = { key: string; day: number; inMonth: boolean };

/**
 * 月の表（日曜はじまり）。前後の月の日で埋めて、7 日ずつの週にする（4〜6 週）。
 * month は 0 はじまり（Date と同じ）
 */
export function monthGrid(year: number, month: number): MonthCell[][] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - first.getDay());
  const last = new Date(year, month + 1, 0);
  const weeks: MonthCell[][] = [];
  const cur = new Date(start);
  while (weeks.length < 6) {
    const week: MonthCell[] = [];
    for (let i = 0; i < 7; i++) {
      week.push({ key: dayKey(cur), day: cur.getDate(), inMonth: cur.getMonth() === month && cur.getFullYear() === year });
      cur.setDate(cur.getDate() + 1);
    }
    weeks.push(week);
    if (cur > last && cur.getMonth() !== month) break;
  }
  return weeks;
}

/** いくつもの日にまたがる予定に印を付ける日の上限（おかしな終わりの予定で、何年分も回らない） */
const MAX_SPAN_DAYS = 31;

/**
 * 予定のある日（"YYYY-MM-DD" → その日にある予定の番号）。始まりから終わりまでの日すべてに入れる。
 * end は「その時刻まで」。日付で決まる予定の end（NIP-52 では終わりの日を含まない）も、同じく end の前の日まで
 */
export function eventDays(items: readonly { start: number; end?: number }[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  items.forEach((it, i) => {
    if (!Number.isFinite(it.start)) return;
    const begin = new Date(it.start * 1000);
    const day = new Date(begin.getFullYear(), begin.getMonth(), begin.getDate());
    const endSec = it.end && it.end > it.start ? it.end - 1 : it.start;
    for (let n = 0; n < MAX_SPAN_DAYS && day.getTime() / 1000 <= endSec; n++) {
      const k = dayKey(day);
      const list = out.get(k) ?? [];
      list.push(i);
      out.set(k, list);
      day.setDate(day.getDate() + 1);
    }
  });
  return out;
}

/** 前・次の月 */
export function shiftMonth(year: number, month: number, by: number): { year: number; month: number } {
  const d = new Date(year, month + by, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
}

/** 月を移したとき、選んでいた日（"YYYY-MM-DD"）を同じ日付のまま移す。その月にない日（31 日 → 2 月）は月末 */
export function shiftPicked(picked: string, year: number, month: number): string {
  const want = Number(picked.slice(8, 10)) || 1;
  const last = new Date(year, month + 1, 0).getDate();
  return dayKey(new Date(year, month, Math.min(want, last)));
}
