// 先頭へ戻る小さな丸いボタン（↑）。一覧をある程度（画面 1 つ半ほど）下まで読むと、左下に出る。
// 上に重ねて開いた画面（スレッド・プロフィール・タグ・検索）では、タブを押し直して先頭へ戻ることができないので、その代わり
// （Amethyst も、どの一覧にも先頭へ戻るボタンを出す：BackToTop.kt）。右下は投稿のボタン（ComposeFab）があるので左に置く
import { Pressable, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { Icon } from "./icons/Icon";
import { PopIn } from "./motion";

/** これだけ読み進めたら出す（一覧の見えている高さの何倍か） */
export const SCROLL_TOP_AFTER = 1.5;

export function ScrollTopButton({ onPress, bottom = 16 }: { onPress: () => void; bottom?: number }) {
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 16, bottom }}>
      <PopIn from={10}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="先頭へ戻る"
          hitSlop={8}
          onPress={() => {
            feedback.tap();
            onPress();
          }}
          className="h-[40px] w-[40px] items-center justify-center rounded-full border border-line bg-panel"
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, boxShadow: "0 4px 14px rgba(60,30,90,0.16)" })}
        >
          <Icon name="arrow-up" size={19} tone="accent" weight={2.4} />
        </Pressable>
      </PopIn>
    </View>
  );
}
