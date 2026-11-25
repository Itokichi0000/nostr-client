// 画面ごと上に重ねるシートの画面（投稿・Zap）に置く、メニューと知らせ・演出の層の置き場（しくみは hostStack.ts）
import { useIsFocused } from "expo-router";
import { FxLayer } from "../fx/FxLayer";
import { ActionSheetHost } from "./ActionSheet";
import { ToastHost } from "./Toast";

/**
 * メニューと知らせを、シートの上に出す。
 * 置くのは、その画面がいちばん上に見えているあいだだけ。上に別の画面を開くと、この画面は iPhone で止まり（freezeOnBlur）、
 * window からも外れるので、ここが「いちばん上の置き場」のままだと、上の画面で開いたメニュー・知らせが出なかった
 * （ショート動画から投稿を開き、「⋯」を押しても何も出ない）。見えなくなったら外し、戻ったら置き直す（いちばん上になる）
 */
export function ScreenOverlays() {
  const focused = useIsFocused();
  if (!focused) return null;
  return (
    <>
      <FxLayer />
      <ToastHost />
      <ActionSheetHost />
    </>
  );
}
