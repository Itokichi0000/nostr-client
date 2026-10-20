import { View } from "react-native";

import { useBlockHeight } from "@/hooks/useBlockHeight";
import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "./Txt";

/** 最上部のメニューバー。左に ₿ Sats-OS / noroshi（Sats-OS の中で動く Noroshi）、右にブロック高 */
export function MenuBar() {
  const { colors } = useTheme();
  const height = useBlockHeight();

  return (
    <View className="h-[36px] flex-row items-center justify-between border-b-2 border-encre bg-bg-lo px-[14px]">
      <View className="flex-row items-baseline gap-[6px]">
        <Txt pixel tone="encre" className="text-[26px] leading-[26px]">
          ₿
        </Txt>
        <Txt pixel className="text-[22px] leading-[22px]">
          Sats-OS
        </Txt>
        <Txt tone="dim" className="text-[12px]">
          / noroshi
        </Txt>
      </View>
      <View
        className="flex-row items-center gap-[6px]"
        accessibilityLabel={height ? `ブロック高 ${height.toLocaleString("en-US")}` : "ブロック高を取得中"}
      >
        <View
          className="h-[8px] w-[8px]"
          style={{
            backgroundColor: height ? colors.encre : colors.line,
            boxShadow: height ? `0 0 6px ${colors.encre}` : undefined,
          }}
        />
        <Txt className="text-[13px]">{height ? height.toLocaleString("en-US") : "---,---"}</Txt>
      </View>
    </View>
  );
}
