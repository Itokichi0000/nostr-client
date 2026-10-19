import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** 下部メニューのない重ね表示の画面。ホームインジケーターの分だけ下をあける */
export function ScreenFrame({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return <View style={{ flex: 1, paddingBottom: insets.bottom }}>{children}</View>;
}
