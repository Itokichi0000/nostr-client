import { vars } from "nativewind";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme, View, type StyleProp, type ViewStyle } from "react-native";

import { usePrefs } from "@/lib/prefs";
import { lineWidth, resolveSkin, SKINS, type Skin } from "./skins";
import type { UiArea } from "./uiStyle";
import { ACCENTS, cssVarsFor, THEMES, themeWithAccent, type AccentId, type Theme } from "./themes";

const ThemeContext = createContext<Theme>(THEMES.light);

/** いまの着せ替え（theme/skins.ts）と、設定の線の太さ・カードの色をあてたもの */
export type SkinState = {
  skin: Skin;
  /** ポップの仲間（太い線とずらした影）か */
  pop: boolean;
  /** カードの線の太さ */
  line: number;
  /** 札・ボタンの線の太さ（カードより少し細い） */
  chipLine: number;
  /** 人ごとの色のカード */
  personCards: boolean;
  dark: boolean;
};
const DEFAULT_SKIN_STATE: SkinState = { skin: SKINS[0], pop: true, line: SKINS[0].line, chipLine: SKINS[0].line - 0.5, personCards: false, dark: false };
const SkinContext = createContext<SkinState>(DEFAULT_SKIN_STATE);

/** いまの着せ替え。形（線・影・角・札の色）を着せ替えで変える部品が使う */
export function useSkin(): SkinState {
  return useContext(SkinContext);
}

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
  const skinLine = usePrefs((s) => s.skinLine);
  const skinCard = usePrefs((s) => s.skinCard);
  const scheme = useColorScheme();
  // 着せ替えと明るさから、土台のテーマを選ぶ（同じ組には同じものが返る）
  const resolved = resolveSkin(skinId, mode, scheme);
  const base = skinTheme(resolved.skin, resolved.dark, resolved.palette);
  const theme = useMemo(() => themeWithAccent(base, accent), [base, accent]);
  const style = useMemo(() => vars(cssVarsFor(theme)), [theme]);
  const skinState = useMemo<SkinState>(() => {
    const sk = resolved.skin;
    const line = lineWidth(sk, skinLine);
    return {
      skin: sk,
      pop: sk.family === "pop",
      line,
      chipLine: Math.max(1.5, line - 0.5),
      personCards: skinCard === "auto" ? sk.personCards : skinCard === "person",
      dark: resolved.dark,
    };
  }, [resolved.skin, resolved.dark, skinLine, skinCard]);

  return (
    <ThemeContext.Provider value={theme}>
      <SkinContext.Provider value={skinState}>
        <View style={[{ flex: 1, backgroundColor: theme.colors.page }, style]}>{children}</View>
      </SkinContext.Provider>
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

/**
 * 中だけ別の着せ替えで描く（デザインを選ぶ画面の見本の絵）。明るさの設定によらず、その着せ替えのもとの色（昼のものは昼、夜のポップは夜）
 */
export function SkinScope({ skin, children, style }: { skin: Skin; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const dark = !skin.light;
  const theme = skinTheme(skin, dark, (skin.light ?? skin.dark)!);
  const state = useMemo<SkinState>(
    () => ({ skin, pop: skin.family === "pop", line: skin.line, chipLine: Math.max(1.5, skin.line - 0.5), personCards: skin.personCards, dark }),
    [skin, dark],
  );
  return (
    <ThemeContext.Provider value={theme}>
      <SkinContext.Provider value={state}>
        <View style={[varsOf(theme), style]}>{children}</View>
      </SkinContext.Provider>
    </ThemeContext.Provider>
  );
}

/** 飾りなしにした着せ替えの状態（同じものには同じものを返す。描き直しを増やさない） */
const plainStates = new WeakMap<SkinState, SkinState>();
function plainOf(s: SkinState): SkinState {
  let p = plainStates.get(s);
  if (!p) {
    p = { ...s, pop: false, personCards: false };
    plainStates.set(s, p);
  }
  return p;
}

/**
 * 画面ごとの見た目（theme/uiStyle.ts）：その画面で「シンプル」を選んでいたら、中の部品にはポップの仲間でない（飾りなし）と伝える。
 * 中の部品は useSkin().pop を見るだけでよい。「デザインに合わせる」なら何もしない
 */
export function SkinArea({ area, children }: { area: UiArea; children: ReactNode }) {
  const state = useContext(SkinContext);
  const simple = usePrefs((p) => p.uiStyle[area] === "simple");
  if (!simple || !state.pop) return <>{children}</>;
  return <SkinContext.Provider value={plainOf(state)}>{children}</SkinContext.Provider>;
}

/** その画面で「シンプル」を選んでいるか（SkinArea で包めないところ用） */
export function useSimpleArea(area: UiArea): boolean {
  return usePrefs((p) => p.uiStyle[area] === "simple");
}
