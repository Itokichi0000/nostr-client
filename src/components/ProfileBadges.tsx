// プロフィールのバッジ（NIP-58）。押すと名前と説明を出す
import { Image } from "expo-image";
import { Pressable, ScrollView, View } from "react-native";

import { useProfileValue } from "@nostr-dev-kit/react";

import { displayName } from "@/lib/format";
import { useProfileBadges, type Badge } from "@/nostr/badges";
import { Icon } from "./icons/Icon";
import { openSheet } from "./overlay/ActionSheet";
import { Txt } from "./Txt";

function BadgeInfo({ badge }: { badge: Badge }) {
  const issuer = useProfileValue(badge.issuer);
  return (
    <View className="items-center gap-[8px] px-[12px] pb-[8px]">
      {badge.image ? <Image source={{ uri: badge.image }} style={{ width: 120, height: 120 }} contentFit="contain" /> : null}
      {badge.description ? <Txt className="text-center text-[13.5px] leading-[20px]">{badge.description}</Txt> : null}
      <Txt tone="sub" className="text-[12px]">
        {displayName(issuer, badge.issuer)} が贈ったバッジ
      </Txt>
    </View>
  );
}

export function ProfileBadges({ pubkey }: { pubkey: string }) {
  const badges = useProfileBadges(pubkey);
  if (badges.length === 0) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} accessibilityLabel="バッジ">
      {badges.map((b) => (
        <Pressable
          key={b.coord}
          accessibilityRole="button"
          accessibilityLabel={`バッジ：${b.name}`}
          onPress={() => openSheet({ title: b.name, header: <BadgeInfo badge={b} />, items: [] })}
          className="h-[40px] w-[40px] items-center justify-center overflow-hidden rounded-[12px] bg-chip"
        >
          {b.thumb || b.image ? (
            <Image source={{ uri: b.thumb ?? b.image }} style={{ width: 36, height: 36 }} contentFit="contain" />
          ) : (
            <Icon name="award" size={20} tone="accent" />
          )}
        </Pressable>
      ))}
    </ScrollView>
  );
}
