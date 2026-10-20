import { ActivityIndicator, View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "./Txt";

/** 読み込み中の表示（くるくる＋小さな文字） */
export function Loading({ label = "読み込み中", className = "" }: { label?: string; className?: string }) {
  const { colors } = useTheme();
  return (
    <View className={`flex-row items-center gap-[8px] ${className}`} accessibilityLabel={label}>
      <ActivityIndicator size="small" color={colors.accent} />
      <Txt tone="sub" className="text-[12px]">
        {label}…
      </Txt>
    </View>
  );
}
