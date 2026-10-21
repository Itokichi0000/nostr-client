import { View } from "react-native";

import { Txt } from "./Txt";

/** 画面の中の大きめの見出し（丸ゴシック）と右側の補足 */
export function Heading({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <View className="flex-row items-end justify-between px-[16px] pb-[8px] pt-[14px]">
      <Txt round accessibilityRole="header" className="text-[24px]" numberOfLines={1}>
        {title}
      </Txt>
      {right ?? (
        <Txt tone="sub" className="pb-[4px] text-[12px]">
          {sub}
        </Txt>
      )}
    </View>
  );
}
