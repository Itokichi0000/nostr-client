import { ActivityIndicator, View } from "react-native";

import { useSay } from "@/lib/tone";
import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "./Txt";

/** 読み込み中の表示（くるくる＋小さな文字） */
export function Loading({ label = "読み込み中", className = "" }: { label?: string; className?: string }) {
  const { colors } = useTheme();
  // アプリの口調（設定）。表にある文だけを変える
  const shown = useSay()(label);
  return (
    <View className={`flex-row items-center gap-[8px] ${className}`} accessibilityLabel={shown}>
      <ActivityIndicator size="small" color={colors.accent} />
      <Txt tone="sub" className="text-[12px]">
        {shown}…
      </Txt>
    </View>
  );
}
