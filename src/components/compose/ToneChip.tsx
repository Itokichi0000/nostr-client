// 投稿画面の設定の札「口調を変える」：本文を関西弁・武士語・お嬢様言葉・ギャルに変えて見せ、元に戻せる（送るのは変えたあとの文）。
// AI は使わず、手元の置き換えの表（lib/dialect.ts）。URL・nostr:・ハッシュタグ・メンション・絵文字は変えない
import { useState } from "react";
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Squish } from "@/components/motion";
import { openSheet, type SheetItem } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { convertDialect, DIALECTS, type Dialect } from "@/lib/dialect";

type Converted = { original: string; converted: string; dialect: Dialect };

export function ToneChip({ text, setText }: { text: string; setText: (t: string) => void }) {
  const [conv, setConv] = useState<Converted | null>(null);
  // 変えたあとに自分で書き直したら、変えた印を外す（元の文はもう使わない）
  const active = !!conv && conv.converted === text;
  const label = active ? DIALECTS.find((d) => d.id === conv.dialect)?.label : undefined;

  const apply = (original: string, d: Dialect) => {
    const converted = convertDialect(original, d);
    setConv({ original, converted, dialect: d });
    setText(converted);
    if (converted === original) toast("この文には変えられる言葉がありませんでした");
  };

  const onPress = () => {
    const base = active ? conv.original : text;
    if (!base.trim()) return toast("先に本文を書いてください", "error");
    const items: SheetItem[] = DIALECTS.filter((d) => !active || d.id !== conv.dialect).map((d) => ({
      label: d.label,
      icon: "smile",
      hint: `例：${d.sample}`,
      onPress: () => apply(base, d.id),
    }));
    if (active)
      items.push({
        label: "元に戻す",
        icon: "reply",
        tone: "hot",
        onPress: () => {
          setText(conv.original);
          setConv(null);
        },
      });
    openSheet({ title: active ? `${label}にしています` : "口調を変える", items });
  };

  return (
    // ほかの設定の札と同じ押し心地（押すと沈み、ばねで戻る）
    <Squish
      accessibilityRole="button"
      accessibilityLabel="口調を変える"
      accessibilityHint={active ? `${label}にしています` : undefined}
      accessibilityState={{ selected: active }}
      onPress={onPress}
    >
      <View className={`h-[32px] flex-row items-center gap-[5px] rounded-full border px-[11px] ${active ? "border-accent bg-soft" : "border-line bg-panel"}`}>
        <Icon name="smile" size={14} tone={active ? "accent" : "sub"} />
        <Txt tone={active ? "accent" : "fg"} className="text-[12.5px] font-bold" numberOfLines={1}>
          {active ? label : "口調"}
        </Txt>
        {active ? <Icon name="chevron-down" size={12} tone="accent" /> : null}
      </View>
    </Squish>
  );
}
