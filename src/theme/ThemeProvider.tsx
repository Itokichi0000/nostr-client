import { vars } from "nativewind";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme, View, type StyleProp, type ViewStyle } from "react-native";

import { useNight } from "@/lib/night";
import { usePrefs } from "@/lib/prefs";
import { cssVarsFor, THEMES, type Theme } from "./themes";

const ThemeContext = createContext<Theme>(THEMES.light);

/** 現在のテーマ。className で書けない値（影、SVG の塗りなど）に使う */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = usePrefs((s) => s.themeMode);
  const scheme = useColorScheme();
  // 夜の焚き火モードのあいだは、選んだ見た目より焚き火の色を先にする
  const night = useNight();
  const theme = night ? THEMES.campfire : (THEMES[mode === "system" ? (scheme === "dark" ? "dark" : "light") : mode] ?? THEMES.light);
  const style = useMemo(() => vars(cssVarsFor(theme)), [theme]);

  return (
    <ThemeContext.Provider value={theme}>
      <View style={[{ flex: 1, backgroundColor: theme.colors.page }, style]}>
        {children}
        {/* 焚き火の明かり：画面全体にうっすら橙をかける（青い光を減らす。触っても下に届く） */}
        {night ? <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, backgroundColor: "rgba(255,120,30,0.06)", zIndex: 60 }} /> : null}
      </View>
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
