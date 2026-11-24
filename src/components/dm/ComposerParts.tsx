// 会話の入力欄のまわりの部品（DM の会話とグループチャット（Marmot）の会話で同じ形にする）
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { MOTION, Squish } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";

/** 入力欄の左のボタン（写真・そのほかの道具） */
export function ComposerIcon({
  icon,
  label,
  dim,
  onPress,
}: {
  icon: "image-plus" | "pencil" | "clock" | "poll" | "plus";
  label: string;
  dim?: boolean;
  onPress?: () => void;
}) {
  return (
    <Squish accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} to={MOTION.pressIcon} style={{ opacity: dim ? 0.45 : 1 }}>
      <View className="h-[38px] w-[36px] items-center justify-center">
        <Icon name={icon} size={23} tone="accent" weight={2.2} />
      </View>
    </Squish>
  );
}

/** 返信先の帯（入力欄のすぐ上）。title：「〇〇 に返信」、text：返信先の文 */
export function ReplyBar({ title, text, onCancel }: { title: string; text: string; onCancel: () => void }) {
  return (
    <View className="mx-[10px] mb-[-2px] flex-row items-center gap-[8px] rounded-t-[14px] bg-chip px-[12px] py-[7px]">
      <Icon name="corner-left" size={14} tone="accent" />
      <View className="min-w-0 flex-1">
        <Txt tone="accent" className="text-[11.5px] font-bold" numberOfLines={1}>
          {title}
        </Txt>
        <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
          {text}
        </Txt>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("返信をやめる")}
        hitSlop={8}
        onPress={onCancel}
        style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
      >
        <Icon name="close" size={16} tone="sub" />
      </Pressable>
    </View>
  );
}
