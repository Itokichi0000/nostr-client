// バッジ（NIP-58）の絵。小さく出すときは小さな絵（thumb）、大きく出すときは大きな絵（image）。なければ勲章のアイコン
import { Image } from "expo-image";
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import type { Badge } from "@/nostr/badges";

/** バッジの札の色（アクセントの色を変えても変えない。金のメダル） */
export const BADGE_GOLD = "#e0a100";

export function BadgeArt({ badge, size = 40 }: { badge: Pick<Badge, "image" | "thumb">; size?: number }) {
  const uri = size <= 96 ? (badge.thumb ?? badge.image) : (badge.image ?? badge.thumb);
  return (
    <View className="items-center justify-center overflow-hidden bg-soft" style={{ width: size, height: size, borderRadius: size * 0.3 }}>
      {uri ? (
        <Image source={{ uri }} style={{ width: size, height: size }} contentFit="cover" transition={0} recyclingKey={uri} />
      ) : (
        <Icon name="award" size={size * 0.5} tone="accent" />
      )}
    </View>
  );
}
