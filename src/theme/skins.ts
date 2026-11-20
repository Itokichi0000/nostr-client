// 画面の言葉：名前（label）と説明（hint）は日本語のまま持ち、出すところで t(item.label) する（英語の訳は src/i18n/en/lib.ts）。
// 着せ替え（アプリ全体のデザイン。2026-11-16、10-91 章）。いまは「いつもの」（classic。厚みのあるぷっくりカード）だけ。
// ネオブルータル（太い線とずらした影）の仲間（pop・night・soft・colorful・sticker）は、2026-11-20 本人の依頼で消した（10-106 章）。
// あとで着せ替えを足せるよう、prefs.skin と、この一覧の形は残している
import { THEMES, type Palette, type ThemeMode } from "./themes";

export type SkinId = "classic";

export type Skin = {
  id: SkinId;
  label: string;
  hint: string;
  /** 昼の色と夜の色（明るさの設定で選ぶ） */
  light: Palette;
  dark: Palette;
};

export const SKINS: Skin[] = [
  {
    id: "classic",
    label: "いつもの", // i18n-ignore
    hint: "前のもちもち。厚みのあるぷっくりカード", // i18n-ignore
    light: THEMES.light.colors,
    dark: THEMES.dark.colors,
  },
];

export const DEFAULT_SKIN: SkinId = "classic";
export const isSkinId = (v: unknown): v is SkinId => SKINS.some((s) => s.id === v);

export const skinOf = (id: SkinId): Skin => SKINS.find((s) => s.id === id) ?? SKINS[0];

/** 明るさの設定と端末の明るさから、いま使う着せ替えと、その色 */
export function resolveSkin(id: SkinId, mode: ThemeMode, scheme: string | null | undefined): { skin: Skin; dark: boolean; palette: Palette } {
  const skin = skinOf(id);
  const dark = mode === "system" ? scheme === "dark" : mode === "dark";
  return { skin, dark, palette: dark ? skin.dark : skin.light };
}
