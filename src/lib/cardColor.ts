// 名刺の色：本人がプロフィール（kind 0）に書く、Noroshi だけの項目（noroshi_color）。
// ほかのアプリは知らない項目を無視するので、見え方は変わらない。決まった値（アクセントの色の id）だけを受け付ける
import { ACCENTS, type AccentId } from "@/theme/themes";
import { PROFILE_FIELDS } from "@/nostr/customEvents";

export const CARD_COLOR_KEY = PROFILE_FIELDS.cardColor;

export const isCardColor = (v: unknown): v is AccentId => typeof v === "string" && ACCENTS.some((a) => a.id === v);

/** プロフィールの中身から名刺の色を読む（なければ null） */
export function cardColorOf(profile: unknown): AccentId | null {
  if (!profile || typeof profile !== "object") return null;
  const v = (profile as Record<string, unknown>)[CARD_COLOR_KEY];
  return isCardColor(v) ? v : null;
}
