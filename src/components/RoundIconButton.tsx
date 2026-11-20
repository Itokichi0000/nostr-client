// 小さな部品：丸いアイコンのボタン（見出しのさがす・設定など）・未読の数の札・お知らせの帯。
// 2026-11-20 にネオブルータルの着せ替え（components/skin/Pop.tsx）を消したとき、ここに移した（10-106 章）
import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "./icons/Icon";
import { Txt } from "./Txt";

/** 丸いアイコンのボタン。淡い地の丸 */
export function RoundIconButton({
  icon,
  label,
  onPress,
  size = 32,
  children,
  style,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  size?: number;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.7 : 1,
          backgroundColor: colors.chip,
        },
        style,
      ]}
    >
      <Icon name={icon} size={Math.round(size * 0.53)} tone="fg" weight={2.3} />
      {children}
    </Pressable>
  );
}

/** 未読の数の札（アクセントの丸） */
export function CountBadge({ n, muted }: { n: number; muted?: boolean }) {
  const text = n > 99 ? "99+" : `${n}`;
  return (
    <View className={`min-w-[22px] items-center rounded-full px-[6px] py-[2px] ${muted ? "bg-sub" : "bg-accent"}`}>
      <Txt tone="panel" className="text-[11.5px] font-bold" maxFontSizeMultiplier={1.2}>
        {text}
      </Txt>
    </View>
  );
}

/** 小さなお知らせの帯（暗号化の説明・リクエストの説明・あとで知らせるなど）。淡いアクセントの地 */
export function Notice({ icon, children, right, onPress, label, style }: { icon?: IconName; children: ReactNode; right?: ReactNode; onPress?: () => void; label?: string; style?: StyleProp<ViewStyle> }) {
  const box: ViewStyle = { borderRadius: 14 };
  const inner = (
    <>
      {icon ? <Icon name={icon} size={15} tone="accent" weight={2.2} /> : null}
      <View className="flex-1" style={{ minWidth: 0 }}>
        {children}
      </View>
      {right}
    </>
  );
  const cls = "mx-[16px] mb-[8px] flex-row items-center gap-[8px] bg-soft px-[12px] py-[9px]";
  if (onPress)
    return (
      // 関数の style に地の色を書かない（10-14 章）。地は決まった style で渡す
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className={cls} style={[box, style]}>
        {inner}
      </Pressable>
    );
  return (
    <View className={cls} style={[box, style]}>
      {inner}
    </View>
  );
}
