// 画面ごと上に重ねるシートの画面（投稿・Zap）に置く、メニューと知らせ・演出の層の置き場（しくみは hostStack.ts）
import { FxLayer } from "../fx/FxLayer";
import { ActionSheetHost } from "./ActionSheet";
import { ToastHost } from "./Toast";

/** メニューと知らせを、シートの上に出す */
export function ScreenOverlays() {
  return (
    <>
      <FxLayer />
      <ToastHost />
      <ActionSheetHost />
    </>
  );
}
