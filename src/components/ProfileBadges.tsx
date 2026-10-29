// プロフィールのバッジ（NIP-58）。飾っている順に並べ、押すと絵・名前・説明・贈った人を出す
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { displayName } from "@/lib/format";
import { useProfileBadges, type Badge } from "@/nostr/badges";
import { Icon } from "./icons/Icon";
import { closeSheet, openSheet } from "./overlay/ActionSheet";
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

export function ProfileBadges({ pubkey }: { pubkey: string }) {
  const badges = useProfileBadges(pubkey);
  if (badges.length === 0) return null;
  return (
    <ScrollView
      scrollsToTop={false}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0, marginTop: 10 }}
      contentContainerStyle={{ gap: 8 }}
      accessibilityLabel={`バッジ ${badges.length} 個`}
    >
      {badges.map((b) => (
        <Pressable
          key={b.coord}
          accessibilityRole="button"
          accessibilityLabel={`バッジ：${b.name}`}
          onPress={() => openBadgeInfo(b)}
          className="items-center gap-[3px]"
          style={({ pressed }) => ({ width: 58, opacity: pressed ? 0.7 : 1 })}
        >
          <BadgeArt badge={b} size={44} />
          <Txt tone="sub" className="text-center text-[10.5px]" numberOfLines={1} style={{ width: 58 }}>
            {b.name}
          </Txt>
        </Pressable>
      ))}
    </ScrollView>
  );
}
