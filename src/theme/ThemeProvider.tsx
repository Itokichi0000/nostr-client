import { vars } from "nativewind";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme, View, type StyleProp, type ViewStyle } from "react-native";

import { usePrefs } from "@/lib/prefs";
import { ACCENTS, cssVarsFor, paletteTheme, THEMES, themeWithAccent, type AccentId, type Theme } from "./themes";

const ThemeContext = createContext<Theme>(THEMES.light);

/** 現在のテーマ。className で書けない値（影、SVG の塗りなど）に使う */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = usePrefs((s) => s.themeMode);
  const accent = usePrefs((s) => s.accent);
  const palette = usePrefs((s) => s.palette);
  const scheme = useColorScheme();
  // 色のテーマ（いつもの・Genesis・和紙と墨など）と明るさから、土台のテーマを選ぶ（同じ組には同じものが返る）
  const base = paletteTheme(palette, mode, scheme);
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

/** テーマごとの CSS 変数（同じテーマには同じものを返す。一覧の行ごとに作らない） */
const scopeVars = new WeakMap<Theme, ReturnType<typeof vars>>();
function varsOf(theme: Theme) {
  let v = scopeVars.get(theme);
  if (!v) {
    v = vars(cssVarsFor(theme));
    scopeVars.set(theme, v);
  }
  return v;
}

/**
 * 中だけテーマを丸ごと替える（投稿のデザインの枠：ターミナル・ネオン・RPG・和紙・新聞）。className の色も useTheme() の色も替わる。
 * theme は同じものを使い回すこと（theme/designThemes.ts の scopedTheme が返すもの）。一覧の行ごとに置くので、軽い作りにしてある
 */
export function PaletteScope({ theme, children, style }: { theme: Theme; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <ThemeContext.Provider value={theme}>
      <View style={[varsOf(theme), style]}>{children}</View>
    </ThemeContext.Provider>
  );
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
