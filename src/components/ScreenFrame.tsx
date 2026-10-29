import type { ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { useSheetScreen } from "@/hooks/useSheetScreen";
import { ScreenOverlays } from "./overlay/ScreenOverlays";

/**
 * 下部メニューのない重ね表示の画面。ホームインジケーターの分だけ下をあける。
 * iPhone でシートとして出ているとき（投稿画面と、その上に開いた画面）は、
 * ・シートはステータスバーより下から始まるので、上の余白（insets.top）を 0 にする（見出しの上に 50px ほどの空きが出ていた）
 * ・ルートの置き場がシートの上に出せないので、メニューと知らせの置き場をこの画面にも置く（hostStack.ts）
 */
export function ScreenFrame({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const sheet = useSheetScreen();
  const body = (
    <View style={{ flex: 1, paddingBottom: insets.bottom }}>
      {children}
      {sheet ? <ScreenOverlays /> : null}
    </View>
  );
  if (!sheet) return body;
  return <SafeAreaInsetsContext.Provider value={{ ...insets, top: 0 }}>{body}</SafeAreaInsetsContext.Provider>;
}
