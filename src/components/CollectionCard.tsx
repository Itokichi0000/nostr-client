// コレクション（NIP-51 kind 30004）のカード
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import type { Collection } from "@/nostr/collections";

export function CollectionCard({ c, right }: { c: Collection; right?: React.ReactNode }) {
  const profile = useProfileValue(c.author);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`コレクション ${c.title}、${c.ids.length} 件`}
      onPress={() => router.push(`/collection/${c.naddr}`)}
      className="flex-row items-center gap-[12px] rounded-[18px] border border-line bg-panel px-[12px] py-[11px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
    >
      <View className="h-[48px] w-[48px] items-center justify-center overflow-hidden rounded-[14px] bg-soft">
        {c.image ? <Image source={{ uri: c.image }} style={{ width: 48, height: 48 }} contentFit="cover" /> : <Icon name="layers" size={22} tone="accent" />}
      </View>
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[15px] font-bold" numberOfLines={1}>
          {c.title}
        </Txt>
        {c.description ? (
          <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
            {c.description}
          </Txt>
        ) : null}
        <View className="flex-row items-center gap-[5px]">
          <Avatar pubkey={c.author} size={14} />
          <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
            {displayName(profile, c.author)} · {c.ids.length} 件
          </Txt>
        </View>
      </View>
      {right}
    </Pressable>
  );
}
