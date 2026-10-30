// プロフィールのバッジ（NIP-58）。飾っている順（飾っていなければ、もらった順）に並べ、押すと絵・名前・説明・贈った人を出す
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { displayName } from "@/lib/format";
import { useHeldBadges, type Badge } from "@/nostr/badges";
import { Icon } from "./icons/Icon";
import { closeSheet, openSheet } from "./overlay/ActionSheet";
import { CardBox } from "./profile/CardParts";
import { Txt } from "./Txt";

function BadgeInfo({ badge }: { badge: Badge }) {
  const issuer = useProfileValue(badge.issuer);
  return (
    <View className="items-center gap-[8px] px-[12px] pb-[8px]">
      <BadgeArt badge={badge} size={120} />
      {badge.description ? <Txt className="text-center text-[13.5px] leading-[20px]">{badge.description}</Txt> : null}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${displayName(issuer, badge.issuer)} のプロフィール`}
        onPress={() => closeSheet(() => router.push(`/user/${badge.issuer}`))}
        className="flex-row items-center gap-[4px] rounded-full bg-chip px-[10px] py-[4px]"
      >
        <Icon name="award" size={12} tone="sub" />
        <Txt tone="sub" className="text-[12px] font-bold">
          {displayName(issuer, badge.issuer)} が贈ったバッジ
        </Txt>
      </Pressable>
    </View>
  );
}

/** バッジの絵（なければ勲章のアイコン） */
export function BadgeArt({ badge, size = 40 }: { badge: Pick<Badge, "image" | "thumb">; size?: number }) {
  const uri = size <= 64 ? (badge.thumb ?? badge.image) : (badge.image ?? badge.thumb);
  return (
    <View className="items-center justify-center overflow-hidden rounded-[14px] bg-soft" style={{ width: size, height: size, borderRadius: size * 0.3 }}>
      {uri ? <Image source={{ uri }} style={{ width: size, height: size }} contentFit="cover" /> : <Icon name="award" size={size * 0.5} tone="accent" />}
    </View>
  );
}

export function openBadgeInfo(badge: Badge) {
  openSheet({ title: badge.name, header: <BadgeInfo badge={badge} />, items: [] });
}

/** バッジの札の色（アクセントの色を変えても変えない。金のメダル） */
export const BADGE_GOLD = "#e0a100";

/** その人が持っているバッジ（飾っているもの、なければもらったもの）。横に並べ、押すと絵・説明・贈った人 */
export function ProfileBadges({ pubkey }: { pubkey: string }) {
  const { list, chosen, loading } = useHeldBadges(pubkey);
  if (loading || list.length === 0) return null;
  return (
    <CardBox title="バッジ" icon="award" iconColor={BADGE_GOLD} right={`${list.length} 個${chosen ? "" : "（もらった順）"}`}>
      <ScrollView
        scrollsToTop={false}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ gap: 10 }}
        accessibilityLabel={`バッジ ${list.length} 個`}
      >
        {list.map((b) => (
          <Pressable
            key={b.coord}
            accessibilityRole="button"
            accessibilityLabel={`バッジ：${b.name}`}
            onPress={() => openBadgeInfo(b)}
            className="items-center gap-[5px]"
            style={({ pressed }) => ({ width: 66, opacity: pressed ? 0.7 : 1, transform: [{ scale: pressed ? 0.95 : 1 }] })}
          >
            <BadgeArt badge={b} size={58} />
            <Txt className="text-center text-[11px] font-bold" numberOfLines={1} style={{ width: 66 }}>
              {b.name}
            </Txt>
          </Pressable>
        ))}
      </ScrollView>
    </CardBox>
  );
}
