import { DotGothic16_400Regular } from "@expo-google-fonts/dotgothic16";
import { Jacquard12_400Regular } from "@expo-google-fonts/jacquard-12";

/** useFonts に渡す一覧。キーがそのまま fontFamily の名前になる */
export const FONT_SOURCES = { Jacquard12_400Regular, DotGothic16_400Regular };

export const FONTS = {
  /** 見出し・大きな数字・下部メニューの英語ラベル（Jacquard 12） */
  pixel: "Jacquard12_400Regular",
  /** 本文・ラベル・ボタン（DotGothic16、日本語対応） */
  dot: "DotGothic16_400Regular",
} as const;

export type FontVariant = keyof typeof FONTS;

/** iOS の文字サイズ設定（Dynamic Type）にどこまで追従するか。飾り見出しは大きくなりすぎないよう抑える */
export const MAX_FONT_SCALE: Record<FontVariant, number> = {
  pixel: 1.15,
  dot: 1.6,
};
