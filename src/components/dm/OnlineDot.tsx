// オンラインの緑の点（DM の一覧の行のアイコンの右下）。オンラインは本人が設定で出したときだけ（nostr/presence.ts）
import { View } from "react-native";

/** オンラインの点の色（親しい友達の緑とそろえる） */
export const ONLINE_GREEN = "#1fbf5f";

/** アイコンの右下の緑の点（オンライン）。size：アイコンの大きさ */
export function OnlineDot({ size }: { size: number }) {
  const d = Math.max(10, Math.round(size * 0.24));
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no"
      className="absolute border-panel"
      style={{ right: 0, bottom: 0, width: d, height: d, borderRadius: d / 2, borderWidth: 2, backgroundColor: ONLINE_GREEN }}
    />
  );
}
