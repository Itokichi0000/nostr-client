// ハート（ワンタップ）で付けるリアクションを選ぶ（2026-11-19 本人の依頼「どのスタンプを押すか選べるように」）。
// 投稿のハートを押すと付くもの・長押しの「＋」で送るもの・写真のダブルタップで付くものは、どれも prefs.quickReaction（初めは ❤️）。
// 選ぶ入り口：リアクションの一覧（ハートの長押し）の下・設定 → タイムラインと表示 → リアクション
import { usePrefs } from "@/lib/prefs";
import { feedback } from "@/lib/feedback";
import { t } from "@/i18n";
import { EmojiPicker } from "../EmojiPicker";
import { closeSheet, openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { Txt } from "../Txt";

/** いまのワンタップのリアクションを、画面に出す形で（♥・+ は ❤️） */
export function quickShownLabel(label: string): string {
  return label === "+" || label === "♥" ? "❤️" : label;
}

/** ワンタップのリアクションがハート（いいね）か */
export const isHeartQuick = (label: string) => label === "+" || label === "♥" || label === "❤️" || label === "❤";

/** ワンタップで付けるものを選ぶシートを開く */
export function openQuickReactionChooser() {
  const prefs = usePrefs.getState();
  openSheet({
    title: t("ワンタップで付けるリアクション"),
    header: (
      <>
        <Txt tone="sub" className="px-[14px] pb-[8px] text-[12px] leading-[17px]">
          {t("ハートを押したとき・写真をダブルタップしたときに付くもの")}
        </Txt>
      <EmojiPicker
        selected={prefs.quickReaction.label}
        onPick={(choice) => {
          closeSheet();
          usePrefs.getState().setQuickReaction({ label: choice.label, url: choice.custom?.url });
          feedback.tap();
          // スタンプは名前、絵文字はそのまま
          const shown = choice.label === "+" ? "❤️" : choice.stamp ? t(choice.stamp.label) : choice.label;
          toast(t("これからは {emoji} をワンタップで付けます", { emoji: shown }));
        }}
      />
      </>
    ),
    items: isHeartQuick(prefs.quickReaction.label)
      ? []
      : [
          {
            label: t("❤️ に戻す"),
            icon: "heart",
            onPress: () => {
              usePrefs.getState().setQuickReaction({ label: "+" });
              toast(t("これからは {emoji} をワンタップで付けます", { emoji: "❤️" }));
            },
          },
        ],
  });
}

/** リアクションの一覧（ハートの長押し）の下に出す行：「ワンタップで付けるもの（いま ❤️）を変える」 */
export function quickReactionItem(): SheetItem {
  const now = quickShownLabel(usePrefs.getState().quickReaction.label);
  return {
    label: t("ワンタップで付けるものを変える（いま {emoji}）", { emoji: now }),
    icon: "heart",
    // 項目の操作は一覧を閉じたあとに動く（ActionSheet）ので、そのまま次のシートを開ける
    onPress: openQuickReactionChooser,
  };
}
