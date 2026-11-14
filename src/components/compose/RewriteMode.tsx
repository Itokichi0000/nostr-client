// 書き直すときの出し方を選ぶ（投稿画面の上）：編集として出す（kind 1010。いいね・返信が残る）／消して出し直す
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import type { EditMode } from "@/lib/postOptions";
import { t } from "@/i18n";

// 文は出すところで t() で訳す
const CHOICES: { id: EditMode; label: string; desc: string }[] = [
  {
    id: "edit",
    label: "編集として出す", // i18n-ignore
    desc: "元の投稿を残したまま、中身を新しい文にします。いいね・返信・リポストが残ります。編集に対応していないアプリでは、元の文のまま見えます", // i18n-ignore
  },
  {
    id: "rewrite",
    label: "消して出し直す", // i18n-ignore
    desc: "新しく上げてから元の投稿を消します。どのアプリでも新しい文が見えますが、元の投稿への反応は引き継がれません", // i18n-ignore
  },
];

/** canEdit：編集として出せる投稿か（短い投稿だけ）。出せないときは、消して出し直す説明だけを出す */
export function RewriteModeChoice({ mode, onChange, canEdit }: { mode: EditMode; onChange: (m: EditMode) => void; canEdit: boolean }) {
  const current = canEdit ? mode : "rewrite";
  const desc = t(CHOICES.find((c) => c.id === current)!.desc);
  return (
    <View className="mx-[12px] mt-[10px] gap-[8px] rounded-[14px] bg-soft px-[12px] py-[10px]">
      {canEdit ? (
        <View className="flex-row flex-wrap gap-[6px]" accessibilityRole="radiogroup" accessibilityLabel={t("書き直しの出し方")}>
          {CHOICES.map((c) => {
            const on = c.id === current;
            return (
              <Pressable
                key={c.id}
                accessibilityRole="radio"
                accessibilityLabel={t("書き直しの出し方：{mode}", { mode: t(c.label) })}
                accessibilityState={{ checked: on }}
                aria-checked={on}
                onPress={() => {
                  feedback.tap();
                  onChange(c.id);
                }}
                className={`flex-row items-center gap-[5px] rounded-full px-[11px] py-[5px] ${on ? "bg-accent" : "bg-panel"}`}
              >
                <Icon name={c.id === "edit" ? "edit" : "repost"} size={13} tone={on ? "panel" : "sub"} />
                <Txt tone={on ? "panel" : "fg"} className="text-[12.5px] font-bold">
                  {t(c.label)}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View className="flex-row items-start gap-[8px]">
        <Icon name="edit" size={14} tone="accent" />
        <Txt className="flex-1 text-[12px] leading-[17px]">{desc}</Txt>
      </View>
    </View>
  );
}
