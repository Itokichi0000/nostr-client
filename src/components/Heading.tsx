import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "./Txt";

/** 画面見出し（Jacquard 12、52px、rouille の影 4px 4px 0）と右側の補足 */
export function Heading({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-end justify-between px-[12px] pb-[8px] pt-[12px]">
      <Txt
        pixel
        accessibilityRole="header"
        className="text-[52px] leading-[48px]"
        style={{ textShadowColor: colors.rouille, textShadowOffset: { width: 4, height: 4 }, textShadowRadius: 0 }}
        numberOfLines={1}
      >
        {title}
      </Txt>
      {right ?? (
        <Txt tone="dim" className="pb-[4px] text-[12px]">
          {sub}
        </Txt>
      )}
    </View>
  );
}
