import { TextInput, View, type TextInputProps } from "react-native";

import { FONT_DOT } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "./Txt";

/** 入力欄。bg-lo 塗り＋line 2px 枠、先頭に > */
export function TextField({ className = "", ...rest }: TextInputProps & { className?: string }) {
  const { colors } = useTheme();
  return (
    <View className={`h-[44px] flex-row items-center gap-[6px] border-2 border-line bg-bg-lo px-[10px] ${className}`}>
      <Txt tone="encre" accessible={false}>
        {">"}
      </Txt>
      <TextInput
        placeholderTextColor={colors.dim}
        selectionColor={colors.encre}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        style={{ flex: 1, minWidth: 0, color: colors.creme, fontFamily: FONT_DOT, fontSize: 14, padding: 0, outlineWidth: 0 }}
        {...rest}
      />
    </View>
  );
}
