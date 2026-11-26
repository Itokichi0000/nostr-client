// Zap の画面の「割り勘で送る」の入り口（遊び機能 splitZap。初期オフ）。押すと割り勘 Zap の画面（app/zap-split.tsx）を開く。
// オフのときは何も出さない。出すのは Zap の画面が「ウォレットあり・名前を出さない Zap でない」と決めたときだけ
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { t } from "@/i18n";
import { usePlay } from "@/lib/play/flags";
import { handOffSplitZap } from "@/lib/play/splitZapHandoff";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";

export function SplitZapLink({ event, pubkey, sats, comment, disabled }: { event?: string; pubkey: string; sats: number; comment: string; disabled?: boolean }) {
  const on = usePlay("splitZap");
  if (!on) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("割り勘で送る（ほかの人にも分ける）")}
      disabled={disabled}
      hitSlop={6}
      onPress={() => {
        // 額とひとことは URL に書かずに渡す（URL の額・ひとことは「リンクから入ったもの」として出すので）
        handOffSplitZap(event, pubkey, sats, comment);
        router.push({ pathname: "/zap-split", params: { ...(event ? { event } : {}), pubkey } });
      }}
      className="mx-[16px] mt-[10px] flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[10px]"
    >
      <Icon name="users" size={16} tone="accent" />
      <View className="flex-1">
        <Txt className="text-[13.5px] font-bold">{t("割り勘で送る")}</Txt>
        <Txt tone="sub" className="text-[11.5px]">
          {t("人を足して、割合を決めて分けて送ります")}
        </Txt>
      </View>
      <Icon name="chevron-right" size={14} tone="sub" />
    </Pressable>
  );
}
