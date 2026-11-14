// i18n-ignore-file（干支の字と読みは年賀状の中身。英語の動物の名前は辞書 en/lib.ts にあり、出すところで t(eto) する）
// 干支（十二支）と年賀状の季節。年賀状（DM の noroshi-card）で使う
import { japanDay, monthDay, type JapanDay } from "./japanDate";

export const ETO = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"] as const;
export type Eto = (typeof ETO)[number];

/** 干支ごとの読みと、やさしい絵文字 */
export const ETO_INFO: Record<Eto, { yomi: string; emoji: string }> = {
  子: { yomi: "ね", emoji: "🐭" },
  丑: { yomi: "うし", emoji: "🐮" },
  寅: { yomi: "とら", emoji: "🐯" },
  卯: { yomi: "う", emoji: "🐰" },
  辰: { yomi: "たつ", emoji: "🐲" },
  巳: { yomi: "み", emoji: "🐍" },
  午: { yomi: "うま", emoji: "🐴" },
  未: { yomi: "ひつじ", emoji: "🐑" },
  申: { yomi: "さる", emoji: "🐵" },
  酉: { yomi: "とり", emoji: "🐔" },
  戌: { yomi: "いぬ", emoji: "🐶" },
  亥: { yomi: "い", emoji: "🐗" },
};

export const isEto = (v: unknown): v is Eto => typeof v === "string" && (ETO as readonly string[]).includes(v);

/** その年の干支（2026 → 午） */
export const etoOf = (year: number): Eto => ETO[(((year - 4) % 12) + 12) % 12];

/** 年賀状を出せる時期か（12 月 1 日〜1 月 15 日、日本時間） */
export function nengajoSeason(day: JapanDay = japanDay()): boolean {
  return day.m === 12 || monthDay(day) <= 115;
}

/** 年賀状の年（12 月なら次の年、1 月ならその年） */
export const nengajoYear = (day: JapanDay = japanDay()): number => (day.m === 12 ? day.y + 1 : day.y);
