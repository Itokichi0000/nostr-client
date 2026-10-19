import { Text, type TextProps } from "react-native";

import { DOT_MAX_SCALE, PIXEL_MAX_SCALE } from "@/theme/fonts";

export type Tone = "creme" | "encre" | "dim" | "braise" | "papier";

const TONE: Record<Tone, string> = {
  creme: "text-creme",
  encre: "text-encre",
  dim: "text-dim",
  braise: "text-braise",
  papier: "text-papier",
};

type Props = TextProps & {
  className?: string;
  /** 文字色のトークン。既定は creme */
  tone?: Tone;
  /** Jacquard 12（見出し・大きな数字・メニューの英語ラベル） */
  pixel?: boolean;
};

/** 文字の基本部品。既定は DotGothic16。Dynamic Type に追従し、上限を設ける */
export function Txt({ pixel, tone = "creme", className = "", maxFontSizeMultiplier, ...rest }: Props) {
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? (pixel ? PIXEL_MAX_SCALE : DOT_MAX_SCALE)}
      className={`${pixel ? "font-pixel" : "font-dot"} ${TONE[tone]} ${className}`}
      {...rest}
    />
  );
}
