// 着せ替え（theme/skins.ts）の、ポップの仲間の小さな部品：太い線の丸いボタン・札の線。
// 「いつもの」（もちもち）のときは前の見た目（淡い地の丸）で描く
import type { ReactNode } from "react";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";

import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "../icons/Icon";

/** ポップのときの線（札・ボタン）。もちもちのときは何も足さない */
export function usePopEdge(shadow = false): ViewStyle | null {
  const { pop, skin, chipLine } = useSkin();
  if (!pop) return null;
  return { borderWidth: chipLine, borderColor: skin.ink, ...(shadow ? { boxShadow: `2px 2px 0 ${skin.ink}` } : null) };
}

/** 丸いアイコンのボタン（見出しのさがす・設定など）。ポップは白い地に太い線とずらした影 */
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
  const { pop, skin, chipLine } = useSkin();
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
        },
        pop
          ? { backgroundColor: colors.panel, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}` }
          : { backgroundColor: colors.chip },
        style,
      ]}
    >
      <Icon name={icon} size={Math.round(size * 0.53)} tone="fg" weight={pop ? 2.6 : 2.3} />
      {children}
    </Pressable>
  );
}
