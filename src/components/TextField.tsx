import { TextInput, View, type TextInputProps } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

/** 入力欄。薄い地の角丸 */
export function TextField({ className = "", ...rest }: TextInputProps & { className?: string }) {
  const { colors } = useTheme();
  return (
    <View className={`h-[44px] flex-row items-center rounded-[14px] bg-chip px-[14px] ${className}`}>
      <TextInput
        placeholderTextColor={colors.sub}
        selectionColor={colors.accent}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        style={{ flex: 1, minWidth: 0, color: colors.fg, fontSize: 15, padding: 0, outlineWidth: 0 }}
        {...rest}
      />
    </View>
  );
}
