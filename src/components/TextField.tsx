import { useState, type Ref } from "react";
import { TextInput, View, type TextInputProps } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

/** 入力欄。薄い地の角丸。打っているあいだは、ブラウザの黒い枠の代わりに淡いオレンジの縁を出す */
export function TextField({ className = "", onFocus, onBlur, ref, ...rest }: TextInputProps & { className?: string; ref?: Ref<TextInput> }) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      // 高さは下限だけ（文字を大きくする設定でも、文字が切れないように）
      className={`min-h-[44px] flex-row items-center rounded-[14px] px-[14px] ${className}`}
      style={{
        backgroundColor: focused ? colors.panel : colors.chip,
        borderWidth: 1.5,
        borderColor: focused ? colors.accent : "transparent",
      }}
    >
      <TextInput
        ref={ref}
        placeholderTextColor={colors.sub}
        selectionColor={colors.accent}
        // Android の入力欄に出る下線を消す（縁は外の View で出している）
        underlineColorAndroid="transparent"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={{ flex: 1, minWidth: 0, color: colors.fg, fontSize: 15, padding: 0, outlineWidth: 0, outlineStyle: "none" as never }}
        {...rest}
      />
    </View>
  );
}
