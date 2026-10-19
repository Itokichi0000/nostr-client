import { Text, type TextProps } from "react-native";

import { FONTS, MAX_FONT_SCALE, type FontVariant } from "@/theme/fonts";
import { useFontsReady, useTheme } from "@/theme/ThemeProvider";
import type { ColorToken } from "@/theme/themes";

type Props = TextProps & {
  variant?: FontVariant;
  size?: number;
  color?: ColorToken;
};

/** アプリの文字はすべてこれで書く（フォントと色をテーマから取る） */
export function Txt({ variant = "dot", size = 14, color = "creme", style, ...rest }: Props) {
  const { colors } = useTheme();
  const fontsReady = useFontsReady();

  return (
    <Text
      maxFontSizeMultiplier={MAX_FONT_SCALE[variant]}
      {...rest}
      style={[
        { fontSize: size, color: colors[color] },
        fontsReady && { fontFamily: FONTS[variant] },
        style,
      ]}
    />
  );
}

/** 画面の大見出し（Jacquard 12、rouille の影） */
export function Heading({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Txt
      variant="pixel"
      size={52}
      accessibilityRole="header"
      style={{
        lineHeight: 52,
        textShadowColor: colors.rouille,
        textShadowOffset: { width: 4, height: 4 },
        textShadowRadius: 0,
      }}
    >
      {children}
    </Txt>
  );
}
