import { vars } from "nativewind";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { usePrefs } from "@/lib/prefs";
import { cssVarsFor, THEMES, type Theme } from "./themes";

const ThemeContext = createContext<Theme>(THEMES.genesis);

/** 現在のテーマ。className で書けない値（影、SVG の塗りなど）に使う */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const themeId = usePrefs((s) => s.themeId);
  const theme = THEMES[themeId] ?? THEMES.genesis;
  const style = useMemo(() => vars(cssVarsFor(theme)), [theme]);

  return (
    <ThemeContext.Provider value={theme}>
      <View style={[{ flex: 1, backgroundColor: theme.colors.papier }, style]}>{children}</View>
    </ThemeContext.Provider>
  );
}

/**
 * Modal の中身用：テーマの色（className の text-creme など）をもう一度効かせる。
 * Web 版の Modal は画面の外側に描かれ、ThemeProvider の色の設定が届かないため
 */
export function ThemeScope({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  const vs = useMemo(() => vars(cssVarsFor(theme)), [theme]);
  return <View style={[{ flex: 1 }, vs, style]}>{children}</View>;
}
