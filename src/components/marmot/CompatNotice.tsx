// グループチャットの注意書き：Marmot（マーモット）という方式に対応したアプリを使っている人とだけ話せる
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";

export function CompatNotice({ compact }: { compact?: boolean }) {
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
