// パソコンのブラウザなど広い画面か。広いときは下のメニューの代わりに左のメニューを出し、中身を真ん中の列にまとめる
import { Platform, useWindowDimensions } from "react-native";

import { LAYOUT_LIMITS, usePrefs } from "@/lib/prefs";

/** 左のメニュー＋真ん中の列にする幅 */
const WIDE = 900;
/** 列のあいだのつまみと、まわりの余白 */
const GAPS = 60;


export function useWide(): { wide: boolean; xwide: boolean } {
  const { width } = useWindowDimensions();
  const web = Platform.OS === "web";
  // 右の列（いまの話題・おすすめの人）は、真ん中の列をいちばん細くすれば並べられるときに出す。
  // 真ん中の列は縮む（WideFrame の flexShrink）。前は自分で決めた幅のまま 3 つ並べられるときだけ出していたので、
  // 真ん中の列を広げたり、ウインドウを少し細くしたりすると、右の列が丸ごと消えていた
  const layout = usePrefs((s) => s.layout);
  return { wide: web && width >= WIDE, xwide: web && width >= layout.nav + LAYOUT_LIMITS.column[0] + layout.rail + GAPS };
}
