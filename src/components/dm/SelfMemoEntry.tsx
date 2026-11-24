// DM の一覧の上に出す「自分へのメモ」の入り口（遊び機能）。自分宛ての DM（NIP-17）を、メモ・リンクの置き場として使う。
// 自分にしか開けない形で暗号化して、自分の DM 用リレーに置く（ほかの端末・NIP-17 を読むほかのクライアントでも読める）。
// メモを 1 つでも書いたあとは、ふつうの会話として一覧に並ぶ（名前は「自分へのメモ」。ピン留めもできる）ので、この入り口は出さない
import { router } from "expo-router";
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { RowPress } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { usePlay } from "@/lib/play/flags";
import { useAccount, useCanSign } from "@/nostr/account";
import { useDmStore } from "@/nostr/dm/store";

export function SelfMemoEntry() {
  const on = usePlay("selfMemo");
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const started = useDmStore((s) => (me ? (s.byPeer[me]?.length ?? 0) > 0 : false));
  if (!on || !me || !canSign || started) return null;
  return (
    <RowPress
      accessibilityRole="link"
      accessibilityLabel={t("自分へのメモを開く")}
      onPress={() => router.push(`/dm/${me}`)}
      className="flex-row items-center gap-[12px] px-[16px] py-[9px]"
    >
      {/* 会話の行と同じ寸法（56 の丸・名前 16・ひとこと 14）。文字の左端を会話の名前とそろえる */}
      <View className="h-[56px] w-[56px] items-center justify-center rounded-full bg-soft">
        <Icon name="draft" size={24} tone="accent" />
      </View>
      <View className="min-w-0 flex-1 gap-[2px]">
        <Txt className="text-[16px]" numberOfLines={1}>
          {t("自分へのメモ")}
        </Txt>
        <Txt tone="sub" className="text-[14px]" numberOfLines={1}>
          {t("自分だけが読める、メモとリンクの置き場（暗号化）")}
        </Txt>
      </View>
    </RowPress>
  );
}
