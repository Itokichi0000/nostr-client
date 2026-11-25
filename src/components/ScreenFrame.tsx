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
 *
 * tone：下にあけた余白の地の色。中身を bg-page で塗る画面（設定など）は "page" を渡す。
 *   渡さないと余白にうしろの地（panel）が見え、iPhone ではホームインジケーターの分だけ白い帯が出る（Web 版は余白が 0 なので出ない）
 * bottom："content" なら下をあけない（画面が自分で insets.bottom をあけ、地を下の端まで塗るとき。QR の画面）
 */
export function ScreenFrame({ children, tone, bottom = "pad" }: { children: ReactNode; tone?: "page"; bottom?: "pad" | "content" }) {
  const insets = useSafeAreaInsets();
  const sheet = useSheetScreen();
  const body = (
    <View className={tone === "page" ? "bg-page" : undefined} style={{ flex: 1, paddingBottom: bottom === "pad" ? insets.bottom : 0 }}>
      {children}
      {sheet ? <ScreenOverlays /> : null}
    </View>
  );
  if (!sheet) return body;
  return <SafeAreaInsetsContext.Provider value={{ ...insets, top: 0 }}>{body}</SafeAreaInsetsContext.Provider>;
}
