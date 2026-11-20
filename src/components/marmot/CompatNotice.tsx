// グループチャットの注意書き：Marmot（マーモット）という方式に対応したアプリを使っている人とだけ話せる
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";

export function CompatNotice({ compact }: { compact?: boolean }) {
  // 一覧の上の小さな形：目立たせすぎず 1 つの帯に（相手のアプリ名も添える）
  if (compact)
    return (
      <View testID="marmot-compat-notice" className="flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[9px]">
        <Icon name="lock" size={14} tone="accent" />
        <Txt className="flex-1 text-[12.5px] leading-[18px]">
          <Txt className="text-[12.5px] font-bold">{t("Marmot 対応のアプリどうしで話せます")}</Txt>
          <Txt tone="sub" className="text-[12px]">
            {t("（Noroshi・White Noise など）")}
          </Txt>
        </Txt>
      </View>
    );
  return (
    <View testID="marmot-compat-notice" className="flex-row items-start gap-[8px] rounded-[16px] border border-accent/40 bg-soft px-[12px] py-[10px]">
      <Icon name="flag" size={15} tone="accent" />
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[13px] font-bold">{t("Marmot 対応のアプリどうしで話せます")}</Txt>
        {compact ? null : (
          <Txt tone="sub" className="text-[12px] leading-[18px]">
            {t("このグループチャットは「Marmot（マーモット）」という暗号化の方式を使います。相手も Marmot に対応したアプリ（Noroshi・White Noise など）を使っていて、グループチャットをはじめている必要があります。ふつうの DM のグループとは別のものです")}
          </Txt>
        )}
      </View>
    </View>
  );
}
