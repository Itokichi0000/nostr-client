import { vars } from "nativewind";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme, View, type StyleProp, type ViewStyle } from "react-native";

import { usePrefs } from "@/lib/prefs";
import { ACCENTS, cssVarsFor, THEMES, themeWithAccent, type AccentId, type Theme } from "./themes";

const ThemeContext = createContext<Theme>(THEMES.light);

/** 現在のテーマ。className で書けない値（影、SVG の塗りなど）に使う */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = usePrefs((s) => s.themeMode);
  const accent = usePrefs((s) => s.accent);
  const scheme = useColorScheme();
  const base = THEMES[mode === "system" ? (scheme === "dark" ? "dark" : "light") : mode] ?? THEMES.light;
  const theme = useMemo(() => themeWithAccent(base, accent), [base, accent]);
  const style = useMemo(() => vars(cssVarsFor(theme)), [theme]);

  return (
    <ThemeContext.Provider value={theme}>
      <View style={[{ flex: 1, backgroundColor: theme.colors.page }, style]}>{children}</View>
    </ThemeContext.Provider>
  );
}

/**
 * Modal の中身用：テーマの色（className の text-fg など）をもう一度効かせる。
 * Web 版の Modal は画面の外側に描かれ、ThemeProvider の色の設定が届かないため
 */
export function ThemeScope({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  const vs = useMemo(() => vars(cssVarsFor(theme)), [theme]);
  return <View style={[{ flex: 1 }, vs, style]}>{children}</View>;
}

/**
 * 中だけアクセントの色を替える（プロフィールの「名刺の色」）。className の bg-accent なども、useTheme() の色も替わる。
 * accent が null なら何もしない（いまの設定の色のまま）
 */
export function AccentScope({ accent, children, style }: { accent: AccentId | null; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  const scoped = useMemo(() => {
    const a = accent ? ACCENTS.find((x) => x.id === accent) : undefined;
    return a ? { ...theme, colors: { ...theme.colors, ...(theme.light ? a.light : a.dark) } } : null;
  }, [theme, accent]);
  const vs = useMemo(() => (scoped ? vars(cssVarsFor(scoped)) : undefined), [scoped]);
  if (!scoped) return <View style={style}>{children}</View>;
  return (
    <ThemeContext.Provider value={scoped}>
      <View style={[vs, style]}>{children}</View>
    </ThemeContext.Provider>
  );
}
