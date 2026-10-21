// 画面の上に重ねて開いているもの（画像の全画面表示・パスワードを聞く画面など）を数える。
// 開いているあいだは、Esc で下の画面まで戻らないようにする（GlobalKeys）
import { useEffect } from "react";

let open = 0;

/** visible のあいだ「重ねて開いている」として数える */
export function useOverlayOpen(visible: boolean) {
  useEffect(() => {
    if (!visible) return;
    open += 1;
    return () => {
      open -= 1;
    };
  }, [visible]);
}

export const isOverlayOpen = () => open > 0;
