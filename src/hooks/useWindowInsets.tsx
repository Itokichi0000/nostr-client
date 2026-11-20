// 画面全体の安全な余白（ステータスバー・ホームインジケーター）。
// iPhone でシートとして出ている画面（投稿画面と、その上に開いた画面）は、ScreenFrame が上の余白を 0 にしている（シートはステータスバーより下から始まるため）。
// そこから開いた全画面の Modal（落書き・ドット絵・写真の全画面など）は画面のいちばん上から出るので、その 0 を受け継ぐと見出しがステータスバーに重なる。
// 全画面の Modal の中では useSafeAreaInsets でなく、これを使う（CLAUDE.md 10-110 章）
import { createContext, useContext, type ReactNode } from "react";
import { useSafeAreaInsets, type EdgeInsets } from "react-native-safe-area-context";

const RootInsets = createContext<EdgeInsets | null>(null);

/** _layout の SafeAreaProvider のすぐ内側に置く（どの画面の書き換えより外側） */
export function WindowInsetsProvider({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return <RootInsets.Provider value={insets}>{children}</RootInsets.Provider>;
}

export function useWindowInsets(): EdgeInsets {
  const root = useContext(RootInsets);
  const local = useSafeAreaInsets();
  return root ?? local;
}
