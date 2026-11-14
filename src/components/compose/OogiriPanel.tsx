// 投稿画面の、大喜利のお題の説明（大喜利の画面の「お題を出す」から開いたとき）
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";

/** 大喜利のお題：説明 */
export function OogiriPanel() {
  return (
    <View className="flex-row items-start gap-[8px] border-t border-line bg-soft px-[12px] py-[10px]">
      <Icon name="smile" size={15} tone="accent" />
      <Txt className="flex-1 text-[12.5px] leading-[18px]">
        {t("本文が大喜利のお題になります。返信が回答になり、スレッドの「回答」で座布団の多い順に並びます")}
      </Txt>
    </View>
  );
}
