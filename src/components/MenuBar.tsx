import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "./Txt";

type Props = {
  /** 最新のブロック高。取得はフェーズ1で入れる（それまでは表示しない） */
  blockHeight?: number;
};

/** 最上部のメニューバー：₿ Sats-OS / nostr と、右にブロック高 */
export function MenuBar({ blockHeight }: Props) {
  const { colors } = useTheme();

  return (
    <View
      style={{
        height: 36,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 14,
        backgroundColor: colors.bgLo,
        borderBottomWidth: 2,
        borderBottomColor: colors.encre,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
        <Txt variant="pixel" size={26} color="encre" maxFontSizeMultiplier={1}>
          ₿
        </Txt>
        <Txt variant="pixel" size={22} maxFontSizeMultiplier={1}>
          Sats-OS
        </Txt>
        <Txt size={12} color="dim" maxFontSizeMultiplier={1.2}>
          / nostr
        </Txt>
      </View>
      <View
        style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
        accessibilityLabel={blockHeight ? `ブロック高 ${blockHeight}` : "ブロック高 取得前"}
      >
        <View style={{ width: 8, height: 8, backgroundColor: blockHeight ? colors.encre : colors.line }} />
        <Txt size={13} maxFontSizeMultiplier={1.2}>
          {blockHeight ? blockHeight.toLocaleString("en-US") : "------"}
        </Txt>
      </View>
    </View>
  );
}
