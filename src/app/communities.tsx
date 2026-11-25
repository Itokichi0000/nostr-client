// コミュニティ（NIP-72）の一覧：参加しているもの・フォローの人が作った／参加しているもの・最近のもの
import { useFollows } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useMemo } from "react";
import { FlatList, Pressable, View } from "react-native";

import { DirectoryState } from "@/components/DirectoryState";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { safeNaddr } from "@/lib/nip19Safe";
import { useCanSign } from "@/nostr/account";
import { useCommunityDirectory, type Community } from "@/nostr/community";
import { useJoinedCommunities } from "@/nostr/lists";
import { t } from "@/i18n";

export const communityPath = (c: { author: string; d: string }) => `/community/${safeNaddr(34550, c.author, c.d) ?? ""}`;

function CommunityRow({ c, joined }: { c: Community; joined: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${c.name}${joined ? t("（参加中）") : ""}。${c.description.slice(0, 60)}`}
      onPress={() => router.push(communityPath(c))}
      className="flex-row items-center gap-[12px] px-[16px] py-[12px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <View className="h-[48px] w-[48px] items-center justify-center overflow-hidden rounded-[14px] bg-soft">
        {c.image ? <Image source={{ uri: c.image }} style={{ width: 48, height: 48 }} contentFit="cover" /> : <Icon name="users" size={22} tone="accent" />}
      </View>
      <View className="flex-1 gap-[2px]">
        <View className="flex-row items-center gap-[6px]">
          <Txt className="shrink text-[15px] font-bold" numberOfLines={1}>
            {c.name}
          </Txt>
          {joined ? (
            <View className="rounded-full bg-soft px-[7px] py-[1px]">
              <Txt tone="accent" className="text-[10.5px] font-bold">
                {t("参加中")}
              </Txt>
            </View>
          ) : null}
        </View>
        {c.description ? (
          <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={2}>
            {c.description}
          </Txt>
        ) : null}
        <Txt tone="sub" className="text-[11px]">
          {t("モデレーター {n} 人", { n: c.moderators.length })}
        </Txt>
      </View>
      <Icon name="chevron-right" size={16} tone="sub" />
    </Pressable>
  );
}

export default function CommunitiesScreen() {
  const joined = useJoinedCommunities();
  const followSet = useFollows();
  const follows = useMemo(() => [...followSet], [followSet]);
  const canSign = useCanSign();
  const { list, loading, failed, reload } = useCommunityDirectory(joined, follows);
  const joinedSet = new Set(joined);
  // 読み取り専用でも隠さず、押したらわけを出す
  const create = canSign ? () => router.push("/community-new") : explainReadonly;
  return (
    <ScreenFrame>
      <Window
        title={t("コミュニティ")}
        onClose={goBack}
        right={<Button size="sm" variant="primary" icon="plus" label={t("作る")} compact maxFontSizeMultiplier={1.1} accessibilityLabel={t("コミュニティを作る")} hitSlop={6} onPress={create} />}
      >
        <FlatList
          data={list}
          keyExtractor={(c) => c.coord}
          ListHeaderComponent={
            <View className="flex-row items-start gap-[8px] px-[16px] pb-[6px] pt-[12px]">
              <Icon name="users" size={14} tone="sub" />
              <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
                {t("話題ごとの集まり。参加すると、いちばん上に出ます")}
              </Txt>
            </View>
          }
          renderItem={({ item }) => <CommunityRow c={item} joined={joinedSet.has(item.coord)} />}
          ItemSeparatorComponent={() => <View className="ml-[76px] h-px bg-line" />}
          ListEmptyComponent={
            <DirectoryState loading={loading} failed={failed} reload={reload}>
              <EmptyState
                title={t("まだコミュニティがありません")}
                body={t("フォローの人が入っているコミュニティが、ここに並びます。自分で作ることもできます")}
                action={{ label: t("コミュニティを作る"), icon: "plus", onPress: create }}
              />
            </DirectoryState>
          }
        />
      </Window>
    </ScreenFrame>
  );
}
