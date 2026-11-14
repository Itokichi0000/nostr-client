// 広場の季節と縁日（画面の部品を持たない、計算だけのところ）。
// ・季節は日本時間の日付で決める（春 3〜5 月・夏 6〜8 月・秋 9〜11 月・冬 12〜2 月）。年末年始（12/20〜1/15）は門松
// ・夏祭りの縁日は、7/15〜8/31 の夕方〜夜（16〜24 時。端末の時刻）
// ・人の服（法被・浴衣・甚平・着ぐるみ）：自分は設定で選び、ほかの人は公開鍵から決まる（縁日のあいだは浴衣・甚平が多め）。
//   自分の画面の中だけのもので、ほかの人に自分の服を伝える仕組みはない

export type Season = "spring" | "summer" | "autumn" | "winter";

// 名前は出すところで t() を通す
export const SEASON_NAME: Record<Season, string> = { spring: "春", summer: "夏", autumn: "秋", winter: "冬" }; // i18n-ignore

export type PlazaOutfit = "normal" | "happi" | "yukata" | "jinbei" | "neko" | "tanuki";

export const PLAZA_OUTFITS: { id: PlazaOutfit; label: string; emoji: string }[] = [
  { id: "normal", label: "ふだん", emoji: "👕" }, // i18n-ignore
  { id: "happi", label: "法被（はっぴ）", emoji: "🏮" }, // i18n-ignore
  { id: "yukata", label: "浴衣（ゆかた）", emoji: "👘" }, // i18n-ignore
  { id: "jinbei", label: "甚平（じんべい）", emoji: "🎐" }, // i18n-ignore
  { id: "neko", label: "ねこの着ぐるみ", emoji: "🐱" }, // i18n-ignore
  { id: "tanuki", label: "たぬきの着ぐるみ", emoji: "🦝" }, // i18n-ignore
];

export const isPlazaOutfit = (v: unknown): v is PlazaOutfit => typeof v === "string" && PLAZA_OUTFITS.some((o) => o.id === v);

/**
 * 広場の時計。ふだんは今の時刻。自動の確認・見回りでは window.__noroshiPlazaDate（ISO の文字列）で季節と縁日を変えて撮る
 * （予約送信などに効かないよう、広場の絵だけ）
 */
export function plazaDate(nowSec: number): Date {
  const forced = (globalThis as { __noroshiPlazaDate?: unknown }).__noroshiPlazaDate;
  if (typeof forced === "string") {
    const t = Date.parse(forced);
    if (Number.isFinite(t)) return new Date(t);
  }
  return new Date(nowSec * 1000);
}

const JST = 9 * 3600_000;

/** 日本時間の月（1〜12）・日・時 */
export function jstParts(date: Date): { year: number; month: number; day: number; hour: number } {
  const d = new Date(date.getTime() + JST);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours() };
}

export function seasonAt(date: Date): Season {
  const { month } = jstParts(date);
  if (month >= 3 && month <= 5) return "spring";
  if (month >= 6 && month <= 8) return "summer";
  if (month >= 9 && month <= 11) return "autumn";
  return "winter";
}

/** 年末年始（12/20〜1/15、日本時間）：鳥居の前に門松 */
export function isNewYear(date: Date): boolean {
  const { month, day } = jstParts(date);
  return (month === 12 && day >= 20) || (month === 1 && day <= 15);
}

/** 夏祭りの縁日：7/15〜8/31 の夕方〜夜（端末の時刻） */
export function isFestival(date: Date): boolean {
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const inDays = (m === 7 && d >= 15) || m === 8;
  return inDays && date.getHours() >= 16;
}

/** 公開鍵から決まる 0〜99 */
function roll(pubkey: string, from: number): number {
  const n = parseInt(pubkey.slice(from, from + 6), 16);
  return (Number.isFinite(n) ? n : 0) % 100;
}

/** ほかの人の服（公開鍵から。縁日のあいだは浴衣・甚平が多め） */
export function outfitOf(pubkey: string, festival: boolean): PlazaOutfit {
  const n = roll(pubkey, 46);
  const table: [number, PlazaOutfit][] = festival
    ? [[20, "normal"], [55, "yukata"], [80, "jinbei"], [92, "happi"], [96, "neko"], [100, "tanuki"]]
    : [[72, "normal"], [80, "happi"], [87, "yukata"], [93, "jinbei"], [97, "neko"], [100, "tanuki"]];
  return table.find(([max]) => n < max)?.[1] ?? "normal";
}
