// 投稿に貼られた請求書を、つないだウォレット（NWC）がないときに払う：ウォレットのアプリに渡す・コピーする・QR コードで読む
import { View } from "react-native";

import { openSheet } from "@/components/overlay/ActionSheet";
import { QrCode } from "@/components/QrCode";
import { Txt } from "@/components/Txt";
import { formatNumber } from "@/lib/format";
import { copyInvoice, payInWalletApp } from "./ZapInvoices";
import { t } from "@/i18n";

/** 請求書の払い方を選ぶメニュー（QR コードつき） */
export function openPayElsewhere(pr: string, msat: number | undefined) {
  const sats = msat ? Math.round(msat / 1000) : undefined;
  openSheet({
    title: sats !== undefined ? t("{n} sats の請求書", { n: formatNumber(sats) }) : t("ライトニングの請求書"),
    header: (
      <View className="items-center gap-[6px] pb-[6px]">
        <QrCode value={`lightning:${pr.toLowerCase()}`} size={196} />
        <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
          {t("ウォレットをつないでいないので、ウォレットのアプリで払います（ほかの端末なら QR コードを読みます）")}
        </Txt>
      </View>
    ),
    items: [
      { label: t("ウォレットのアプリで払う"), icon: "zap", onPress: () => void payInWalletApp(pr) },
      { label: t("請求書をコピー"), icon: "copy", onPress: () => void copyInvoice(pr) },
    ],
  });
}
