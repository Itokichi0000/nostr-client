// DM の一覧の上に出す、Marmot のグループへの入り口（Marmot を使っているアカウントだけ）。未読・招待の数も出す
import { router } from "expo-router";
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { RowPress } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { useAccount } from "@/nostr/account";
import { isMarmotOn } from "@/nostr/marmot/flags";
import { useMarmot, useMarmotUnread } from "@/nostr/marmot/state";
import { t } from "@/i18n";

export function MarmotEntry() {
  const me = useAccount((s) => s.pubkey);
  // 動いているアカウントが替わったら描き直す（印は端末の置き場にある）
  const owner = useMarmot((s) => s.owner);
  const groups = useMarmot((s) => Object.keys(s.groups).length);
  const invites = useMarmot((s) => s.invites.filter((i) => i.joinable).length);
  const unread = useMarmotUnread();
  if (!me || (!isMarmotOn(me) && owner !== me)) return null;
  const sub = invites > 0 ? t("招待が {n} 件届いています", { n: invites }) : groups > 0 ? t("{n} 個のグループ（MLS で暗号化）", { n: groups }) : t("MLS で暗号化したグループチャット");
  return (
    <RowPress
      accessibilityRole="link"
      accessibilityLabel={t("Marmot のグループ") + (unread > 0 ? t("（新着 {n} 件）", { n: unread }) : "")}
      onPress={() => router.push("/marmot")}
      className="flex-row items-center gap-[12px] border-b border-line px-[16px] py-[10px]"
    >
      <View className="h-[40px] w-[40px] items-center justify-center rounded-[14px] bg-soft">
        <Icon name="shield" size={19} tone="accent" />
      </View>
      <View className="flex-1 gap-[1px]">
        <Txt className="text-[14.5px] font-bold">{t("Marmot のグループ")}</Txt>
        <Txt tone={invites > 0 ? "accent" : "sub"} className="text-[12px]" numberOfLines={1}>
          {sub}
        </Txt>
      </View>
      {unread > 0 ? (
        <View className="min-h-[20px] min-w-[20px] items-center justify-center rounded-full bg-hot px-[6px]">
          <Txt tone="panel" className="text-[11.5px] font-bold" maxFontSizeMultiplier={1}>
            {unread > 99 ? "99+" : unread}
          </Txt>
        </View>
      ) : null}
      <Icon name="chevron-right" size={16} tone="sub" />
    </RowPress>
  );
}
