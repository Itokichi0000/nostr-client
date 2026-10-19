import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

/**
 * line 色の 1px 破線。iOS は片側だけの破線枠を描けないため、
 * 破線の四角を 1px の高さで切り抜いて上辺だけを見せる。
 */
export function DashedLine() {
  const { colors } = useTheme();
  return (
    <View style={{ height: 1, overflow: "hidden" }}>
      <View style={{ height: 3, borderWidth: 1, borderStyle: "dashed", borderColor: colors.line }} />
    </View>
  );
}
