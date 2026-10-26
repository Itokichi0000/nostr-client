// パソコンのブラウザなど広い画面か。広いときは下のメニューの代わりに左のメニューを出し、中身を真ん中の列にまとめる
import { Platform, useWindowDimensions } from "react-native";

import { usePrefs } from "@/lib/prefs";

/** 左のメニュー＋真ん中の列にする幅 */
const WIDE = 900;
/** 列のあいだのつまみと、まわりの余白 */
const GAPS = 60;


export function useWide(): { wide: boolean; xwide: boolean } {
  const { width } = useWindowDimensions();
  const web = Platform.OS === "web";
  // 右の列は、3 つの列（自分で決めた幅）が並べられるときだけ出す
  const layout = usePrefs((s) => s.layout);
  return { wide: web && width >= WIDE, xwide: web && width >= layout.nav + layout.column + layout.rail + GAPS };
}
