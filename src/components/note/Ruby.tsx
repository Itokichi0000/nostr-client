// ルビ（ふりがな）：親文字の上に小さなかなを載せる。iPhone・Android は文の中に小さな縦の並び（View）を置く。
// Web 版は Ruby.web.tsx（ブラウザの <ruby>）
import { createContext, useContext, useMemo } from "react";
import { Text, View } from "react-native";

import { parseRuby } from "@/lib/ruby";
import { useTheme } from "@/theme/ThemeProvider";
import type { Tone } from "../Txt";

/** 本文の文字の大きさ（ルビの親文字を、まわりの文と同じ大きさにするため） */
export const RubySize = createContext(15.5);

function RubyWord({ base, ruby, tone }: { base: string; ruby: string; tone: Tone }) {
  const size = useContext(RubySize);
  const { colors } = useTheme();
  // リンクの色（accent）が渡されたときは、ふつうの文の色で描く
  const color = tone === "accent" ? colors.fg : colors[tone];
  return (
    // i18n-ignore（ルビの読み上げ（かっこは記号））
    <View style={{ alignItems: "center" }} accessible accessibilityLabel={`${base}（${ruby}）`}>
      <Text maxFontSizeMultiplier={1} style={{ fontSize: Math.round(size * 0.5), lineHeight: Math.round(size * 0.62), color }}>
        {ruby}
      </Text>
      <Text maxFontSizeMultiplier={1.3} style={{ fontSize: size, lineHeight: Math.round(size * 1.3), color }}>
        {base}
      </Text>
    </View>
  );
}

/** 文の一部。ルビのないところは、そのままの文字として親の文に入れる */
export function RubyText({ text, tone = "accent" }: { text: string; tone?: Tone }) {
  const parts = useMemo(() => parseRuby(text), [text]);
  return (
    <>
      {parts.map((p, i) => (typeof p === "string" ? p : <RubyWord key={i} base={p.base} ruby={p.ruby} tone={tone} />))}
    </>
  );
}
