// パソコンのブラウザなど広い画面か。広いときは下のメニューの代わりに左のメニューを出し、中身を真ん中の列にまとめる
import { Platform, useWindowDimensions } from "react-native";

/** 左のメニュー＋真ん中の列にする幅 */
const WIDE = 900;
/** さらに右に「いまの空」を出す幅 */
const XWIDE = 1240;

/** 真ん中の列の幅 */
export const COLUMN_WIDTH = 600;

export function useWide(): { wide: boolean; xwide: boolean } {
  const { width } = useWindowDimensions();
  const web = Platform.OS === "web";
  return { wide: web && width >= WIDE, xwide: web && width >= XWIDE };
}
