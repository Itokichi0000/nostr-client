// 出たり消えたりする小さな部品（「↑ 新しいのろし」の札・先頭へ戻るボタン・前回の続きへ・ログインの知らせ）を、
// ふわっと出して（Enter）、少し縮みながら薄くしてから外す（Vanish）。visible が false になっても、消える動きが終わるまでは置いておく。
// 動くのはこの部品 1 つだけ（一覧の行には使わない。行は PostFrame・スレッドの行の Enter / Vanish）。
// 「視差効果を減らす」の人には、Enter・Vanish がそれぞれ動かさずに出し入れする
import { useState, type ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { Enter, type EnterKind } from "./Enter";
import { Vanish } from "./Vanish";

export function SoftPresence({
  visible,
  kind = "rise",
  style,
  children,
}: {
  visible: boolean;
  /** 出てくるときの動き（motionTokens・Enter の種類） */
  kind?: EnterKind;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  if (!visible && !mounted) return null;
  return (
    <Vanish gone={!visible} onGone={() => setMounted(false)} style={style}>
      {/* 置いたときに 1 回だけ出てくる（消えている途中でまた出たときは、出てくる動きを繰り返さずにそのまま戻る） */}
      <Enter playKey="in" kind={kind}>
        {children}
      </Enter>
    </Vanish>
  );
}

/**
 * visible のあいだの値を覚えておき、消えていくあいだはその値のまま返す
 * （消える途中で「新しいのろし 0 件」のように、中身が空・0 に替わって見えないように）
 */
export function useHeld<T>(visible: boolean, value: T): T {
  const [held, setHeld] = useState(value);
  if (visible && held !== value) setHeld(value);
  return visible ? value : held;
}
