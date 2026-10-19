import { createContext, useContext, type ReactNode } from "react";

import { THEMES, type Theme, type ThemeId } from "./themes";

const ThemeContext = createContext<Theme>(THEMES.genesis);
const FontsReadyContext = createContext(false);

/** 現在のテーマ（色トークン） */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}

/** 独自フォントの読み込みが終わったか。終わるまではシステムフォントで表示する */
export function useFontsReady(): boolean {
  return useContext(FontsReadyContext);
}

type Props = {
  /** テーマの切り替えは設定画面（フェーズ1）で保存できるようにする。いまは Genesis 固定 */
  themeId?: ThemeId;
  fontsReady: boolean;
  children: ReactNode;
};

export function ThemeProvider({ themeId = "genesis", fontsReady, children }: Props) {
  return (
    <ThemeContext.Provider value={THEMES[themeId]}>
      <FontsReadyContext.Provider value={fontsReady}>{children}</FontsReadyContext.Provider>
    </ThemeContext.Provider>
  );
}
