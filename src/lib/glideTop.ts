// 一覧を先頭へ戻す（タブの押し直し・「先頭へ」・新しいのろしの札・パソコンの左のメニュー）。
// ずっと下まで読んでいるときに、先頭まで全部をすべらせると、FlashList はまだ描いていない行を次々に描きながら
// 進むので、途中で白い隙間が出たり引っかかったりする（数百行ぶんを 0.3 秒で通り過ぎる）。
// 遠いときは、先頭から 1 画面ほどの位置まで一気に移ってから、残りをすっとすべらせる（X・Threads と同じ形）。
// 「視差効果を減らす」がオンなら、すべらせずに先頭へ移る
import { AccessibilityInfo, Dimensions } from "react-native";

import { glideJumpTarget } from "@/lib/glideMath";

let reduced = false;
try {
  void AccessibilityInfo.isReduceMotionEnabled()
    .then((v) => {
      reduced = v;
    })
    .catch(() => {});
  AccessibilityInfo.addEventListener?.("reduceMotionChanged", (v) => {
    reduced = v;
  });
} catch {
  // 読めない環境（テスト）では、すべらせる
}

export type TopScrollable = {
  scrollToOffset: (p: { offset: number; animated?: boolean }) => void;
  getAbsoluteLastScrollOffset?: () => number;
};

/** list を先頭へ戻す。offset はわかっていれば渡す（なければ FlashList に聞く） */
export function glideToTop(list: TopScrollable | null | undefined, offset?: number) {
  if (!list) return;
  if (reduced) {
    list.scrollToOffset({ offset: 0, animated: false });
    return;
  }
  const y = offset ?? list.getAbsoluteLastScrollOffset?.() ?? 0;
  const jump = glideJumpTarget(y, Dimensions.get("window").height);
  if (jump === null) {
    list.scrollToOffset({ offset: 0, animated: true });
    return;
  }
  list.scrollToOffset({ offset: jump, animated: false });
  // 移った先の行が描かれてから、すべりはじめる
  requestAnimationFrame(() => list.scrollToOffset({ offset: 0, animated: true }));
}
