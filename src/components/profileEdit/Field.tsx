// プロフィールの編集の 1 項目：見出し・文字数・「元に戻す」、入力欄、その下の確かめた結果や補足
import { useState, type ReactNode, type Ref } from "react";
import { Pressable, TextInput, View, type TextInputProps } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { TextField } from "@/components/TextField";
import { Txt, type Tone } from "@/components/Txt";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

/** 文字を大きくする設定でも、入力欄の文字はこれ以上大きくしない（欄からはみ出さないように） */
const INPUT_MAX_SCALE = 1.3;

/** 入力欄の下に出す一言（確かめた結果・間違い・補足） */
export type FieldStatus = { tone: Tone; text: string; icon?: IconName; /** 確かめられなかったときの「もう一度」 */ onRetry?: () => void };

export function Field({
  label,
  value,
  onChange,
  initial,
  count,
  status,
  hint,
  multiline,
  right,
  inputRef,
  ...input
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** 開いたときの値。違うときに「元に戻す」を出す */
  initial?: string;
  /** 文字数を出す（目安の数。超えたら色を変えるだけで、止めはしない） */
  count?: number;
  status?: FieldStatus | null;
  hint?: string;
  multiline?: boolean;
  /** 入力欄の右に置くもの（ボタンなど） */
  right?: ReactNode;
  inputRef?: Ref<TextInput>;
} & Omit<TextInputProps, "value" | "onChangeText" | "onChange">) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const length = [...value].length;
  const changed = initial !== undefined && value.trim() !== initial.trim();
  return (
    <View className="gap-[6px]">
      <View className="flex-row items-center gap-[8px]">
        <Txt className="flex-1 text-[13px] font-bold">{label}</Txt>
        {changed ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("{label}を元に戻す", { label })} hitSlop={6} onPress={() => onChange(initial ?? "")}>
            <Txt tone="accent" className="text-[12px] font-bold">
              {t("元に戻す")}
            </Txt>
          </Pressable>
        ) : null}
        {count ? (
          <Txt tone={length > count ? "hot" : "sub"} className="text-[11.5px]" accessibilityLabel={t("{n} 文字", { n: length })}>
            {length} / {count}
          </Txt>
        ) : null}
      </View>
      {multiline ? (
        <View
          className="min-h-[110px] flex-row rounded-[14px] px-[14px] py-[10px]"
          style={{ backgroundColor: focused ? colors.panel : colors.chip, borderWidth: 1.5, borderColor: focused ? colors.accent : "transparent" }}
        >
          <TextInput
            ref={inputRef}
            underlineColorAndroid="transparent"
            value={value}
            onChangeText={onChange}
            placeholderTextColor={colors.sub}
            selectionColor={colors.accent}
            accessibilityLabel={label}
            maxFontSizeMultiplier={INPUT_MAX_SCALE}
            multiline
            textAlignVertical="top"
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={{ flex: 1, color: colors.fg, fontSize: 15, lineHeight: 23, padding: 0, outlineWidth: 0, outlineStyle: "none" as never }}
            {...input}
          />
        </View>
      ) : (
        <View className="flex-row items-center gap-[8px]">
          <View className="flex-1">
            <TextField ref={inputRef} value={value} onChangeText={onChange} accessibilityLabel={label} maxFontSizeMultiplier={INPUT_MAX_SCALE} {...input} />
          </View>
          {right}
        </View>
      )}
      {status ? (
        <View className="flex-row items-center gap-[5px]" accessibilityLiveRegion="polite">
          {status.icon ? <Icon name={status.icon} size={13} tone={status.tone} weight={2.4} /> : null}
          <Txt tone={status.tone} className="flex-1 text-[12px] leading-[17px]">
            {status.text}
          </Txt>
          {status.onRetry ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("{label}をもう一度確かめる", { label })} hitSlop={8} onPress={status.onRetry}>
              <Txt tone="accent" className="text-[12px] font-bold">
                {t("もう一度")}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      ) : hint ? (
        <Txt tone="sub" className="text-[12px] leading-[17px]">
          {hint}
        </Txt>
      ) : null}
    </View>
  );
}

/** 編集の項目のまとまり（角の丸いカード） */
export function Card({ title, icon, children, right }: { title: string; icon: IconName; children: ReactNode; right?: ReactNode }) {
  return (
    <View className="mx-[12px] mb-[12px] gap-[14px] rounded-[18px] border border-line bg-panel px-[14px] py-[14px]">
      <View className="flex-row items-center gap-[8px]">
        <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-soft">
          <Icon name={icon} size={16} tone="accent" />
        </View>
        <Txt round accessibilityRole="header" className="flex-1 text-[16px]">
          {title}
        </Txt>
        {right}
      </View>
      {children}
    </View>
  );
}
