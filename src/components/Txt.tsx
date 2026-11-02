import { createContext, useContext } from "react";
import { Platform, Text, type TextProps } from "react-native";

import { BODY_MAX_SCALE, ROUND_MAX_SCALE } from "@/theme/fonts";
// 文字の大きさの設定（Web・Mac アプリ。Amethyst・細かい動き（書く））
import { useTextScale } from "@/lib/uxPrefs";

export type Tone = "fg" | "accent" | "sub" | "hot" | "panel";

const TONE: Record<Tone, string> = {
  fg: "text-fg",
  accent: "text-accent",
  sub: "text-sub",
  hot: "text-hot",
  panel: "text-panel",
};

type Props = TextProps & {
  className?: string;
  /** 文字色のトークン。既定は fg */
  tone?: Tone;
  /** 丸ゴシック（見出し・ロゴ・大きな数字） */
  round?: boolean;
  /** 文の中の一部（リンクなど）。書体と大きさを親の文から受け継ぐ */
  inherit?: boolean;
};

/** 文字の基本部品。既定は端末の標準フォント。Dynamic Type に追従し、上限を設ける */
export function Txt({ round, inherit, tone = "fg", className = "", maxFontSizeMultiplier, ...rest }: Props) {
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? (round ? ROUND_MAX_SCALE : BODY_MAX_SCALE)}
      className={`${round && !inherit ? "font-round" : ""} ${TONE[tone]} ${className}`}
      {...rest}
    />
  );
}

const BODY_SIZE = {
  sm: "text-[14px] leading-[21px]",
  md: "text-[15.5px] leading-[25px]",
  big: "text-[16.5px] leading-[26px]",
  lg: "text-[18px] leading-[28px]",
};

/** BODY_SIZE と同じ大きさ（文字・行の高さ）。設定の文字の大きさを掛けるときに使う */
const BODY_PX: Record<keyof typeof BODY_SIZE, [number, number]> = { sm: [14, 21], md: [15.5, 25], big: [16.5, 26], lg: [18, 28] };

/**
 * 中の本文（BodyText）の書体を替える（投稿のデザイン：ターミナルは等幅、新聞・和紙は明朝）。
 * 値は書体の名前（theme/fonts.ts の FONT_MONO など）。null なら端末の標準の書体
 */
export const BodyFont = createContext<string | null>(null);
const fontStyles = new Map<string, { fontFamily: string }>();
const fontStyle = (f: string) => {
  let s = fontStyles.get(f);
  if (!s) fontStyles.set(f, (s = { fontFamily: f }));
  return s;
};

/** 読ませる文（投稿の本文・自己紹介・DM） */
export function BodyText({
  size = "md",
  className = "",
  style,
  ...rest
}: Omit<Props, "round" | "inherit"> & { size?: keyof typeof BODY_SIZE }) {
  // Web・Mac アプリでは、設定の文字の大きさ（小・ふつう・大・特大）を掛ける（iPhone・Android は端末の設定に従うので 1）
  const scale = useTextScale();
  const font = useContext(BodyFont);
  const scaled = scale === 1 ? null : { fontSize: Math.round(BODY_PX[size][0] * scale * 10) / 10, lineHeight: Math.round(BODY_PX[size][1] * scale) };
  return <Txt inherit className={`${BODY_SIZE[size]} ${className}`} maxFontSizeMultiplier={BODY_MAX_SCALE} {...rest} style={[WRAP_ANYWHERE, scaled, font ? fontStyle(font) : null, style]} />;
}

/**
 * 長い URL などの切れ目のない文字列も、枠の中で折り返す（Web 版。iPhone はもともと折り返す）。
 * これがないと、吹き出しや投稿の枠が URL の長さまで広がり、画面からはみ出していた
 */
const WRAP_ANYWHERE = Platform.OS === "web" ? ({ overflowWrap: "anywhere", wordBreak: "break-word" } as object) : null;
