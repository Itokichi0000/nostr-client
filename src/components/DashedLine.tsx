import { View } from "react-native";

/**
 * 一覧の行の間の細い区切り線（名前は以前の破線のなごり）。
 * tinted：上下の行がどちらも未読の色のとき、左の空きもその色で埋める（白い切れ目が出ないように）
 */
export function DashedLine({ inset = 0, tinted = false }: { inset?: number; tinted?: boolean }) {
  return (
    <View className={tinted ? "bg-soft" : undefined}>
      <View className="h-px bg-line" style={{ marginLeft: inset }} />
    </View>
  );
}
