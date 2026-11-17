// 投稿画面の遊びの札（合言葉・俳句・語尾）の部品で使う、小さな枠と札。色は着せ替えのトークンだけ
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";

/** 札をオンにしたときに、入力欄の下に出す枠 */
export function PlayPanel({ icon, title, testID, children }: { icon: IconName; title: string; testID?: string; children: ReactNode }) {
  return (
    <View testID={testID} className="gap-[8px] rounded-[16px] border border-line bg-panel px-[12px] py-[10px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name={icon} size={14} tone="accent" />
        <Txt tone="accent" className="text-[12.5px] font-bold" accessibilityRole="header">
          {title}
        </Txt>
      </View>
      {children}
    </View>
  );
}

/** 選ぶ札（1 つだけ選べるもの）。読み上げの名前は a11y */
export function PanelChoice({ label, a11y, on, onPress }: { label: string; a11y: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={a11y}
      accessibilityState={{ checked: on }}
      aria-checked={on}
      hitSlop={4}
      onPress={onPress}
      className={`h-[32px] items-center justify-center rounded-full border px-[12px] ${on ? "border-accent bg-soft" : "border-line bg-chip"}`}
    >
      <Txt tone={on ? "accent" : "fg"} className="text-[12.5px] font-bold" numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** 小さな注意の文 */
export function PanelNote({ children, tone = "sub" }: { children: ReactNode; tone?: "sub" | "hot" | "accent" }) {
  return (
    <Txt tone={tone} className="text-[12px] leading-[17px]">
      {children}
    </Txt>
  );
}
