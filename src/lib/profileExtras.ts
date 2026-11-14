// プロフィール（kind 0）の NIP-24 の追加の項目：誕生日（birthday）とボット（bot）。
// だれでも好きな形で書けるので、読むときに形と範囲を確かめる
import { getLang } from "@/i18n";
import { monthDayText } from "@/lib/format";
export type Birthday = { year?: number; month?: number; day?: number };

const int = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined);

/** 誕生日を読む（月と日がそろっていないものは出さない。年だけ・月だけは捨てる） */
export function parseBirthday(v: unknown): Birthday | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const month = int(o.month, 1, 12);
  const day = int(o.day, 1, 31);
  if (!month || !day) return null;
  const year = int(o.year, 1900, new Date().getFullYear());
  return { month, day, ...(year ? { year } : {}) };
}

/** 「10月27日」「2000年10月27日」 */
export function birthdayText(b: Birthday): string {
  if (getLang() === "en") return monthDayText(new Date(b.year ?? 2000, (b.month ?? 1) - 1, b.day ?? 1), !!b.year);
  return `${b.year ? `${b.year}年` : ""}${b.month}月${b.day}日`; // i18n-ignore（日本語のとき）
}

export function isBirthdayToday(b: Birthday, now = new Date()): boolean {
  return b.month === now.getMonth() + 1 && b.day === now.getDate();
}

/** ボットのアカウントか（NIP-24 の bot は true / false） */
export const isBot = (v: unknown) => v === true || v === "true";
