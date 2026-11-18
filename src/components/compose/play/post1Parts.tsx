// 投稿の遊び（スクラッチ・手紙・サイコロ・おみくじ・効果音・絵文字だけ・21 文字チャレンジ）の札の下に出す、説明の箱と選ぶ札。
// 文は呼ぶ側が t() を通して渡す
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";

/** 札をオンにしたときの説明の箱（見出し・ひとこと・中身） */
export function PlayBox({ icon, title, note, tone, testID, children }: { icon: IconName; title: string; note?: string; tone?: "hot"; testID?: string; children?: ReactNode }) {
  return (
    <View testID={testID} className="gap-[6px] rounded-[14px] border border-line bg-chip px-[12px] py-[10px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name={icon} size={14} tone="accent" />
        <Txt className="flex-1 text-[13px] font-bold" numberOfLines={1}>
          {title}
        </Txt>
      </View>
      {note ? (
        <Txt tone={tone ?? "sub"} className="text-[12px] leading-[18px]">
          {note}
        </Txt>
      ) : null}
      {children}
    </View>
  );
}

/** いくつかから 1 つ選ぶ札の並び。読み上げは「<見出し>：<名前>」 */
export function PlayChoices<T extends string>({ title, options, value, onChange }: { title: string; options: { id: T; label: string }[]; value: T; onChange: (next: T) => void }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={title} className="flex-row flex-wrap gap-[6px] pt-[2px]">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, checked: on }}
            aria-checked={on}
            accessibilityLabel={t("{title}：{label}", { title, label: o.label })}
            hitSlop={4}
            onPress={() => {
              if (on) return;
              feedback.tap();
              onChange(o.id);
            }}
            className={`min-h-[30px] justify-center rounded-full border px-[12px] ${on ? "border-accent bg-soft" : "border-line bg-panel"}`}
          >
            <Txt tone={on ? "accent" : "fg"} className="text-[12.5px] font-bold">
              {o.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}
