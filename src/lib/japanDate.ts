// 日本時間の日付（おみくじ・季節の行事・年賀状・御朱印で使う）。端末のタイムゾーンによらず、日本の暦で決める
const JST_MS = 9 * 3600 * 1000;

export type JapanDay = { y: number; m: number; d: number };

/** その時刻の、日本時間の年・月・日（月は 1〜12） */
export function japanDay(at: Date | number = Date.now()): JapanDay {
  const t = new Date((typeof at === "number" ? at : at.getTime()) + JST_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 日本時間の日付の文字（2026-10-31） */
export function dayKey(day: JapanDay = japanDay()): string {
  return `${day.y}-${pad(day.m)}-${pad(day.d)}`;
}

/** 日本時間のその日の 0 時（UNIX 秒） */
export function japanMidnight(day: JapanDay = japanDay()): number {
  return Math.floor((Date.UTC(day.y, day.m - 1, day.d) - JST_MS) / 1000);
}

/** 月日を 4 桁の数にする（3 月 20 日 → 320）。範囲の比べに使う */
export const monthDay = (day: JapanDay) => day.m * 100 + day.d;

// i18n-ignore（御朱印などに書く漢数字）
const KANJI_DIGITS = ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

/** 1〜100 を漢数字に（十・二十一・百 の形） */
export function kanjiNumber(n: number): string {
  if (n === 100) return "百"; // i18n-ignore
  if (n <= 0 || n > 100) return String(n);
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  // i18n-ignore
  return `${tens === 0 ? "" : tens === 1 ? "十" : `${KANJI_DIGITS[tens]}十`}${ones === 0 ? "" : KANJI_DIGITS[ones]}`;
}

/** 年を 1 字ずつの漢数字に（2026 → 二〇二六） */
export const kanjiYear = (y: number) => [...String(y)].map((c) => KANJI_DIGITS[Number(c)] ?? c).join("");

/** 御朱印などに書く日付（二〇二六年 十月三十一日） */
export function kanjiDate(day: JapanDay): string {
  // i18n-ignore
  return `${kanjiYear(day.y)}年 ${kanjiNumber(day.m)}月${kanjiNumber(day.d)}日`;
}
