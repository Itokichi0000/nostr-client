import { Text, type TextProps } from "react-native";

import { usePrefs } from "@/lib/prefs";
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
  /** 文の中の一部（リンクなど）。書体と大きさを親の文から受け継ぐ */
  inherit?: boolean;
};

/** 文字の基本部品。既定は DotGothic16。Dynamic Type に追従し、上限を設ける */
export function Txt({ pixel, inherit, tone = "creme", className = "", maxFontSizeMultiplier, ...rest }: Props) {
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? (pixel ? PIXEL_MAX_SCALE : DOT_MAX_SCALE)}
      className={`${inherit ? "" : pixel ? "font-pixel" : "font-dot"} ${TONE[tone]} ${className}`}
      {...rest}
    />
  );
}

const BODY_SIZE = {
  // 標準フォント / ドットフォント（ドットは字面が大きいので少し小さく）
  sm: { readable: "text-[14px] leading-[21px]", dot: "text-[13px] leading-[21px]" },
  md: { readable: "text-[16px] leading-[25px]", dot: "text-[15px] leading-[24px]" },
  lg: { readable: "text-[18px] leading-[28px]", dot: "text-[17px] leading-[27px]" },
};

/**
 * 読ませる文（投稿の本文・自己紹介・DM）。設定の「本文を読みやすい書体に」がオンなら端末の標準フォント
 * （iOS ではヒラギノ）、オフなら DotGothic16。中に入れる Txt には inherit を付けると書体がそろう
 */
export function BodyText({
  size = "md",
  className = "",
  ...rest
}: Omit<Props, "pixel" | "inherit"> & { size?: keyof typeof BODY_SIZE }) {
  const readable = usePrefs((s) => s.readableFont);
  const sz = BODY_SIZE[size][readable ? "readable" : "dot"];
  return <Txt inherit={readable} className={`${sz} ${className}`} maxFontSizeMultiplier={DOT_MAX_SCALE} {...rest} />;
}
