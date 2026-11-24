// プロフィールのバッジ（NIP-58）。飾っている順（飾っていなければ、もらった順）に横に並べ、押すとバッジの画面。
// 多いときは「すべて見る」でその人のバッジの一覧（/user-badges/[pubkey]）。読み込みは badges.ts が 10 分おぼえる
import { router } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { badgeRoute, useHeldBadges, type Badge } from "@/nostr/badges";
import { BadgeArt, BADGE_GOLD } from "./badges/BadgeArt";
import { BadgeTile } from "./badges/BadgeTile";
import { Icon } from "./icons/Icon";
import { CardBox } from "./profile/CardParts";
import { Txt } from "./Txt";
import { t } from "@/i18n";

export { BadgeArt, BADGE_GOLD };

/** バッジの画面を開く（前は下から出るシートだった） */
export function openBadgeInfo(badge: Pick<Badge, "coord">) {
  router.push(badgeRoute(badge.coord));
}

/** カードの中に並べる数（それより多ければ「すべて見る」） */
const PREVIEW = 12;
/** これより多ければ「すべて見る」を出す（スマホの幅に入りきらない） */
const SEE_ALL_FROM = 5;

/** その人が持っているバッジ（飾っているもの、なければもらったもの）。横に並べ、押すとバッジの画面 */
export function ProfileBadges({ pubkey }: { pubkey: string }) {
  const { list, chosen, loading } = useHeldBadges(pubkey);
  if (loading || list.length === 0) return null;
  const seeAll = () => router.push(`/user-badges/${pubkey}`);
  return (
    <CardBox
      title={t("バッジ")}
      icon="award"
      iconColor={BADGE_GOLD}
      right={
        <View className="flex-row items-center gap-[8px]">
          <Txt tone="sub" className="text-[11.5px]">
            {t("{n} 個", { n: list.length }) + (chosen ? "" : t("（もらった順）"))}
          </Txt>
          {list.length >= SEE_ALL_FROM ? (
            <Pressable accessibilityRole="link" accessibilityLabel={t("バッジをすべて見る")} hitSlop={10} onPress={seeAll} className="flex-row items-center gap-[2px]">
              <Txt tone="accent" className="text-[12px] font-bold">
                {t("すべて見る")}
              </Txt>
              <Icon name="chevron-right" size={13} tone="accent" />
            </Pressable>
          ) : null}
        </View>
      }
    >
      <ScrollView
        scrollsToTop={false}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ gap: 10 }}
        accessibilityLabel={t("バッジ {n} 個", { n: list.length })}
      >
        {list.slice(0, PREVIEW).map((b) => (
          <BadgeTile key={b.coord} badge={b} width={76} nameLines={2} />
        ))}
        {list.length > PREVIEW ? (
          <Pressable accessibilityRole="link" accessibilityLabel={t("ほかのバッジ {n} 個を見る", { n: list.length - PREVIEW })} onPress={seeAll} className="items-center gap-[5px]" style={{ width: 76 }}>
            <View className="h-[58px] w-[58px] items-center justify-center rounded-[17px] bg-chip">
              <Txt tone="sub" className="text-[13px] font-bold">
                +{list.length - PREVIEW}
              </Txt>
            </View>
            <Txt tone="sub" className="text-center text-[11px]" numberOfLines={1} style={{ width: 76 }}>
              {t("すべて見る")}
            </Txt>
          </Pressable>
        ) : null}
      </ScrollView>
    </CardBox>
  );
}
