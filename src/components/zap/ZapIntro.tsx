// はじめて Zap の画面を開いた人への案内（Zap とは何か・何が要るか）。閉じたらアカウントごとに覚えて出さない。
// ウォレットをつないでいる人には出さない。アプリの入れ方の案内はせず、名前だけを並べる
import { View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { markTip, useTipDone } from "@/lib/beginnerTips";
import { useAccount } from "@/nostr/account";

export function ZapIntro({ show }: { show: boolean }) {
  const me = useAccount((s) => s.pubkey);
  const done = useTipDone(me, "zapIntro");
  if (!show || done || !me) return null;
  return (
    <View
      testID="zap-intro"
      className="mx-[16px] mb-[10px] gap-[8px] rounded-[16px] rounded-bl-[6px] border border-accent/40 bg-soft px-[14px] py-[12px]"
    >
      <View className="flex-row items-center gap-[6px]">
        <Icon name="zap" size={16} tone="accent" />
        <Txt round className="text-[14px]">
          {t("Zap ってなに？")}
        </Txt>
      </View>
      <Txt className="text-[12.5px] leading-[19px]">
        {t("Zap は、ビットコインの小さな投げ銭です。sats（サッツ）は 1 億分の 1 ビットコインで、21 sats はだいたい数円です")}
      </Txt>
      <Txt className="text-[12.5px] leading-[19px]">
        {t("送るには、ライトニングに対応したウォレットのアプリ（Wallet of Satoshi・Alby・Phoenix など）が要ります。下の「Zap する」を押すと請求書ができるので、そのアプリで払えます。設定 → ウォレットでつなぐと、押すだけで送れます")}
      </Txt>
      <Txt tone="sub" className="text-[11.5px] leading-[17px]">
        {t("送ったお金は戻せません。金額を確かめてから送ってください")}
      </Txt>
      <View className="flex-row justify-end">
        <Button size="sm" label={t("わかった")} onPress={() => markTip(me, "zapIntro")} />
      </View>
    </View>
  );
}
