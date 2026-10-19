import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

/**
 * 一覧の行の間の 1px 破線。
 * iOS は四辺の太さがそろっていないと破線にならないため、破線の枠を 1px だけ見せる。
 */
export function DashedLine() {
  const { colors } = useTheme();
  return (
    <View style={{ height: 1, overflow: "hidden" }} importantForAccessibility="no">
      <View style={{ height: 2, borderWidth: 1, borderColor: colors.line, borderStyle: "dashed" }} />
    </View>
  );
}
