import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "./icons/Icon";
import { Txt } from "./Txt";

type Variant =
  /** encre 塗り＋papier 文字＋rouille の影（主ボタン） */
  | "primary"
  /** line の 2px 枠（普通のボタン、非選択のフィルタ） */
  | "outline"
  /** encre 塗り（選択中のフィルタ） */
  | "selected"
  /** encre の 2px 枠＋encre 文字（＋ new など） */
  | "accent";

type Props = Omit<PressableProps, "children" | "style"> & {
  label: string;
  /** ラベルの前に出すドット絵アイコン */
  icon?: IconName;
  variant?: Variant;
  size?: "sm" | "md" | "lg";
  style?: StyleProp<ViewStyle>;
};

const HEIGHT = { sm: 30, md: 32, lg: 44 };
const FONT = { sm: "text-[12px]", md: "text-[13px]", lg: "text-[14px]" };

/**
 * 角丸なしのボタン。押している間は塗りが一段で切り替わる（コマ送り）。
 * 押した状態で見た目が変わるため、className ではなく style 関数で描く。
 */
export function Button({ label, icon, variant = "outline", size = "md", disabled, style, ...rest }: Props) {
  const { colors } = useTheme();
  const isFilled = (pressed: boolean) => variant === "primary" || variant === "selected" || (pressed && !disabled);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      style={({ pressed }) => [
        {
          height: HEIGHT[size],
          paddingHorizontal: 10,
          flexDirection: "row",
          gap: 6,
          alignItems: "center",
          justifyContent: "center",
          opacity: disabled ? 0.45 : 1,
          borderWidth: variant === "primary" ? 0 : 2,
          borderColor: variant === "outline" && !pressed ? colors.line : colors.encre,
          backgroundColor: isFilled(pressed) ? colors.encre : "transparent",
          boxShadow: variant === "primary" ? `4px 4px 0 ${colors.rouille}` : undefined,
        },
        style,
      ]}
      {...rest}
    >
      {({ pressed }) => {
        const tone = isFilled(pressed) ? "papier" : variant === "accent" ? "encre" : "creme";
        return (
          <>
            {icon ? <Icon name={icon} size={16} tone={tone} /> : null}
            <Txt tone={tone} className={FONT[size]} numberOfLines={1}>
              {label}
            </Txt>
          </>
        );
      }}
    </Pressable>
  );
}
