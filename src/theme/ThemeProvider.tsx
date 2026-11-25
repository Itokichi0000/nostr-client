import { vars } from "nativewind";
import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { Appearance, Platform, useColorScheme, View, type StyleProp, type ViewStyle } from "react-native";

import { usePrefs } from "@/lib/prefs";
import { resolveSkin, type Skin } from "./skins";
import { ACCENTS, cssVarsFor, THEMES, themeWithAccent, type AccentId, type Theme } from "./themes";

const ThemeContext = createContext<Theme>(THEMES.light);

/** 着せ替えと明るさから作ったテーマ（同じ組には同じものを返す。アクセントの色をあてる前） */
const skinThemes = new Map<string, Theme>();
function skinTheme(skin: Skin, dark: boolean, colors: Theme["colors"]): Theme {
  const key = `${skin.id}:${dark ? "dark" : "light"}`;
  let t = skinThemes.get(key);
  if (!t) {
    t = { id: dark ? "dark" : "light", label: skin.label, light: !dark, colors };
    skinThemes.set(key, t);
  }
  return t;
}

/** 現在のテーマ。className で書けない値（影、SVG の塗りなど）に使う */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = usePrefs((s) => s.themeMode);
  const accent = usePrefs((s) => s.accent);
  const skinId = usePrefs((s) => s.skin);
  const scheme = useColorScheme();
  // 着せ替えと明るさから、土台のテーマを選ぶ（同じ組には同じものが返る）
  const resolved = resolveSkin(skinId, mode, scheme);
  const base = skinTheme(resolved.skin, resolved.dark, resolved.palette);
  const theme = useMemo(() => themeWithAccent(base, accent), [base, accent]);
  const style = useMemo(() => vars(cssVarsFor(theme)), [theme]);
  // 選んだ明るさを iPhone・Android の画面にも伝える（キーボード・確かめのダイアログ・ステータスバーが端末の明るさのままにならないように）。
  // 「端末に合わせる」では unspecified に戻すので、useColorScheme は今までどおり端末の値を返す
  const dark = resolved.dark;
  useEffect(() => {
    if (Platform.OS === "web") return;
    Appearance.setColorScheme(mode === "system" ? "unspecified" : dark ? "dark" : "light");
  }, [mode, dark]);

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
