// 絵文字だけ投稿：札をオンにしているあいだ、絵文字（と空白・改行・カスタム絵文字の :shortcode:）のほかは打てない。
// 独自のタグは付けない（できあがるのは、ふつうの投稿）。判定は lib/play/emojiText.ts
import { Pressable } from "react-native";

import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { isEmojiOnly, keepEmoji } from "@/lib/play/emojiText";
import { PlayBox } from "./post1Parts";
import { registerComposePlay } from "./registry";

registerComposePlay<true>({
  id: "emojiOnly",
  flag: "emojiOnly",
  // 打てる文字をしぼる札（絵文字だけ・21 文字）は 1 つだけ選べる
  group: "textRule",
  icon: "smile",
  label: "絵文字だけにする", // i18n-ignore
  short: "絵文字だけ", // i18n-ignore
  Panel: ({ ctx }) => {
    // 札をオンにする前に打ってあった文字は、そのまま残っている（打ち直すまで消さない）。ボタンで絵文字だけにできる
    const mixed = ctx.text.trim() !== "" && !isEmojiOnly(ctx.text);
    return (
      <PlayBox icon="smile" title={t("絵文字だけで上げます")} note={t("絵文字のほかは打てません。絵文字のキーボードから入れてください")}>
        {mixed ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("絵文字のほかを消す")}
            hitSlop={4}
            onPress={() => {
              feedback.tap();
              ctx.setText(keepEmoji(ctx.text));
            }}
            className="min-h-[30px] self-start justify-center rounded-full border border-line bg-panel px-[12px]"
          >
            <Txt className="text-[12.5px] font-bold">{t("絵文字のほかを消す")}</Txt>
          </Pressable>
        ) : null}
      </PlayBox>
    );
  },
  filterText: (next) => keepEmoji(next),
  validate: (ctx) => (ctx.text.trim() === "" || isEmojiOnly(ctx.text) ? null : t("絵文字だけにしてください（「絵文字のほかを消す」で消せます）")),
});
