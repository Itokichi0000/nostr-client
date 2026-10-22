import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

/**
 * 一覧の行の間の細い区切り線（名前は以前の破線のなごり）。
 * tinted：上下の行がどちらも未読の色のとき、左の空きもその色で埋める（白い切れ目が出ないように）。
 * 未読の薄いオレンジの地の上では、ふつうの線の色が溶けて見えなくなるので、アクセントの色を薄く引く
 */
export function DashedLine({ inset = 0, tinted = false }: { inset?: number; tinted?: boolean }) {
  const { colors } = useTheme();
  return (
    <View className={tinted ? "bg-soft" : undefined}>
      <View style={{ height: 1, marginLeft: inset, backgroundColor: tinted ? colors.accent : colors.line, opacity: tinted ? 0.18 : 1 }} />
    </View>
  );
}
