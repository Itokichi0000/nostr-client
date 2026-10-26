import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { Icon, type IconName } from "./icons/Icon";
import { Txt } from "./Txt";

type Variant =
  /** 炎のオレンジで塗る（主ボタン）。左下の角だけ尖らせた Noroshi の形 */
  | "primary"
  /** 薄い地（普通のボタン、選ばれていないフィルタ） */
  | "outline"
  /** オレンジで塗る（選択中のフィルタ） */
  | "selected"
  /** 薄いオレンジの地＋オレンジの文字（＋ 追加 など） */
  | "accent";

type Props = Omit<PressableProps, "children" | "style"> & {
  label: string;
  /** ラベルの前に出すアイコン */
  icon?: IconName;
  variant?: Variant;
  size?: "sm" | "md" | "lg";
  style?: StyleProp<ViewStyle>;
};

const HEIGHT = { sm: 30, md: 36, lg: 46 };
const FONT = { sm: "text-[12.5px]", md: "text-[14px]", lg: "text-[15.5px]" };

/** 角の丸いボタン */
export function Button({ label, icon, variant = "outline", size = "md", disabled, style, ...rest }: Props) {
  const { colors } = useTheme();
  const filled = variant === "primary" || variant === "selected";
  const r = HEIGHT[size] / 2;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      style={({ pressed }) => [
        {
          // 高さは下限だけ（文字を大きくする設定で、文字がはみ出さないように）
          minHeight: HEIGHT[size],
          paddingHorizontal: size === "sm" ? 12 : 16,
          flexDirection: "row",
          gap: 6,
          alignItems: "center",
          justifyContent: "center",
          opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
          // 押すと少し沈む
          transform: [{ scale: pressed && !disabled ? 0.96 : 1 }],
          borderRadius: r,
          borderBottomLeftRadius: variant === "primary" ? 8 : r,
          backgroundColor: filled ? (pressed ? colors.deep : colors.accent) : variant === "accent" ? colors.soft : colors.chip,
          boxShadow: variant === "primary" ? `0 6px 16px ${withAlpha(colors.accent, 0.3)}` : undefined,
        },
        style,
      ]}
      {...rest}
    >
      {icon ? <Icon name={icon} size={size === "sm" ? 15 : 18} tone={filled ? "panel" : variant === "accent" ? "accent" : "fg"} weight={2.2} /> : null}
      {label ? (
        <Txt tone={filled ? "panel" : variant === "accent" ? "accent" : "fg"} className={`${FONT[size]} font-bold`} numberOfLines={1}>
          {label}
        </Txt>
      ) : null}
    </Pressable>
  );
}
