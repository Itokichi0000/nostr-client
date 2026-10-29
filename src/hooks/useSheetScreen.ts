import { useNavigation, useRoute } from "expo-router";
import { useState } from "react";
import { Platform } from "react-native";

/** 画面ごと上に重ねるシート（_layout.tsx で presentation を決めている画面） */
const SHEET_ROUTES = new Set(["compose", "zap"]);

/**
 * iPhone で、この画面がシートとして出ているか。
 * 投稿画面（presentation: "modal"）・Zap（formSheet）のほか、その上に開いた画面もシートになる
 * （expo-router のスタックは、modal より上の presentation を決めていない画面をすべて modal にする。getModalRouteKeys）。
 * シートの画面では、ルートに置いたメニュー・知らせが出せず、ステータスバーの分の上の余白も要らない（ScreenFrame）
 */
export function useSheetScreen(): boolean {
  const navigation = useNavigation();
  const route = useRoute();
  // 画面の下に積まれた画面は、この画面があるあいだ変わらないので、開いたときに 1 回だけ見る
  const [sheet] = useState(() => {
    if (Platform.OS !== "ios") return false;
    try {
      const routes = navigation.getState()?.routes ?? [];
      const at = routes.findIndex((r) => r.key === route.key);
      return at >= 0 && routes.slice(0, at + 1).some((r) => SHEET_ROUTES.has(r.name));
    } catch {
      return false;
    }
  });
  return sheet;
}
