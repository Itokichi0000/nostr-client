import { View } from "react-native";

/** 一覧の行の間の細い区切り線（名前は以前の破線のなごり） */
export function DashedLine({ inset = 0 }: { inset?: number }) {
  return <View className="h-px bg-line" style={{ marginLeft: inset }} />;
}
