// フォローパック（kind 39089、Bluesky のスターターパックのようなもの）：おすすめの人のまとめ。
// フォローの人が作ったものと、最近のものを並べる。押すと中の人を見て、まとめてフォローできる
import { NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useMemo } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { naddrOf, useAddressables } from "@/nostr/addressable";
import { parsePack, type Pack } from "@/nostr/packs";

function PackRow({ pack }: { pack: Pack }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${pack.title}、${pack.people.length} 人`}
      onPress={() => router.push(`/pack/${naddrOf(pack.event)}`)}
      className="gap-[8px] px-[16px] py-[12px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <View className="flex-row items-center gap-[12px]">
        <View className="h-[44px] w-[44px] items-center justify-center overflow-hidden rounded-[14px] bg-soft">
          {pack.image ? <Image source={{ uri: pack.image }} style={{ width: 44, height: 44 }} contentFit="cover" /> : <Icon name="users" size={20} tone="accent" />}
        </View>
        <View className="flex-1 gap-[2px]">
          <Txt className="text-[15px] font-bold" numberOfLines={1}>
            {pack.title}
          </Txt>
          <View className="flex-row items-center gap-[4px]">
            <Avatar pubkey={pack.event.pubkey} size={14} />
            <Txt tone="sub" className="text-[11.5px]">
              {pack.people.length} 人
            </Txt>
          </View>
        </View>
        <Icon name="chevron-right" size={16} tone="sub" />
      </View>
      {pack.description ? (
        <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={2}>
          {pack.description}
        </Txt>
      ) : null}
      <View className="flex-row">
        {pack.people.slice(0, 8).map((p, i) => (
          <View key={p} style={{ marginLeft: i === 0 ? 0 : -6 }}>
            <Avatar pubkey={p} size={24} border="line" />
          </View>
        ))}
      </View>
    </Pressable>
  );
}

export default function PacksScreen() {
  const followSet = useFollows();
  const authors = useMemo(() => [...followSet].slice(0, 300), [followSet]);
  const filters = useMemo(
    () => [
      { kinds: [NDKKind.FollowPack], limit: 60 },
      ...(authors.length > 0 ? [{ kinds: [NDKKind.FollowPack], authors, limit: 100 }] : []),
    ],
    [authors],
  );
  const { events, loading } = useAddressables(filters, `packs:${authors.length}`);
  const packs = useMemo(
    () =>
      events
        .map(parsePack)
        .filter((p) => p.people.length > 0)
        // フォローの人が作ったものを先に、あとは新しい順
        .sort((a, b) => Number(followSet.has(b.event.pubkey)) - Number(followSet.has(a.event.pubkey)) || (b.event.created_at ?? 0) - (a.event.created_at ?? 0)),
    [events, followSet],
  );
  return (
    <ScreenFrame>
      <Window title="フォローパック" onClose={goBack}>
        <FlatList
          data={packs}
          keyExtractor={(p) => p.event.id}
          ListHeaderComponent={
            <View className="flex-row items-start gap-[8px] px-[16px] pb-[6px] pt-[12px]">
              <Icon name="users" size={14} tone="sub" />
              <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
                おすすめの人のまとめ（kind 39089）。中の人をまとめてフォローできます
              </Txt>
            </View>
          }
          renderItem={({ item }) => <PackRow pack={item} />}
          ItemSeparatorComponent={() => <View className="mx-[16px] h-px bg-line" />}
          ListEmptyComponent={loading ? <SkeletonRows count={4} /> : <EmptyState title="フォローパックが見つかりません" body="リレーにまだないようです" />}
        />
      </Window>
    </ScreenFrame>
  );
}
