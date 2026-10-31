// 人の名前・アイコンにマウスを乗せると出る、小さなプロフィールのカード（パソコンの Web 版・Mac アプリだけ。HoverCard.web.tsx）。
// iPhone・Android はマウスがないので、何もしないでそのまま描く
import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

export function HoverCardAnchor({ children }: { pubkey: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <>{children}</>;
}
