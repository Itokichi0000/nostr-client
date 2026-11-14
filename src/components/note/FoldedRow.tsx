// 安全の設定でたたんだ投稿の代わりに出す 1 行（「知らない人・同じ文の連投」など、わけと「見る」）
import { Pressable, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { t } from "@/i18n";

export function FoldedRow({ reasons, onShow }: { reasons: string[]; onShow: () => void }) {
  // わけは安全の設定（shield.ts）が日本語で作る。出すところで訳す
  const text = reasons.map((r) => t(r)).join(t("・"));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("たたんだ投稿（{reasons}）。押すと見る", { reasons: text })}
      onPress={() => {
        feedback.tap();
        onShow();
      }}
      className="flex-row items-center gap-[10px] bg-panel px-[16px] py-[12px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <View className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
        <Icon name="shield" size={15} tone="sub" />
      </View>
      <View className="flex-1 gap-[1px]">
        <Txt tone="sub" className="text-[12.5px] font-bold" numberOfLines={1}>
          {t("たたんだ投稿")}
        </Txt>
        <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
          {text}
        </Txt>
      </View>
      <Txt tone="accent" className="text-[12.5px] font-bold">
        {t("見る")}
      </Txt>
    </Pressable>
  );
}
