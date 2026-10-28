// 画面ごと上に重ねるシートの画面（投稿・Zap）に置く、メニューと知らせの置き場（しくみは hostStack.ts）
import { ActionSheetHost } from "./ActionSheet";
import { ToastHost } from "./Toast";

/** メニューと知らせを、シートの上に出す */
export function ScreenOverlays() {
  return (
    <>
      <ToastHost />
      <ActionSheetHost />
    </>
  );
}
