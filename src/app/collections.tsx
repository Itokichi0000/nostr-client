// コレクション（NIP-51 kind 30004）：自分のもの・フォローしているもの・フォローの人のもの
import { useFollows } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { CollectionCard } from "@/components/CollectionCard";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { COLLECTION_KIND, useCollections, useFollowedCollections } from "@/nostr/collections";

type Tab = "mine" | "followed" | "people";

export default function CollectionsScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const follows = useFollows();
  const followed = useFollowedCollections();
  const [tab, setTab] = useState<Tab>("mine");
  const filters = useMemo(() => {
    if (tab === "mine") return me ? [{ kinds: [COLLECTION_KIND], authors: [me] }] : null;
    if (tab === "followed")
      return followed.length > 0
        ? followed.map((c) => {
            const [, author, ...d] = c.split(":");
            return { kinds: [COLLECTION_KIND], authors: [author], "#d": [d.join(":")] };
          })
        : null;
    const authors = [...follows].slice(0, 300);
    return authors.length > 0 ? [{ kinds: [COLLECTION_KIND], authors, limit: 100 }] : null;
  }, [tab, me, followed, follows]);
  const { list, loading } = useCollections(filters, `${tab}:${tab === "followed" ? followed.join(",") : tab === "people" ? follows.size : me}`, tab === "mine");
  const tabs: { id: Tab; label: string }[] = [
    { id: "mine", label: "自分" },
    { id: "followed", label: `フォロー中（${followed.length}）` },
    { id: "people", label: "フォローの人" },
  ];
  return (
    <ScreenFrame>
      <Window title="コレクション" onClose={goBack}>
        <FlatList
          data={list}
          keyExtractor={(c) => c.coord}
          contentContainerStyle={{ padding: 14, gap: 8 }}
          ListHeaderComponent={
            <View className="gap-[10px] pb-[6px]">
              <Txt tone="sub" className="text-[12.5px] leading-[19px]">
                好きな投稿を集めて題を付けた、公開のまとめ（NIP-51）。投稿のメニューの「コレクションに入れる」で集めます
              </Txt>
              <View className="flex-row flex-wrap gap-[6px]">
                {tabs.map((t) => (
                  <Pressable
                    key={t.id}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: tab === t.id }}
                    accessibilityLabel={t.label}
                    onPress={() => setTab(t.id)}
                    className={`rounded-full px-[13px] py-[7px] ${tab === t.id ? "bg-accent" : "bg-chip"}`}
                  >
                    <Txt tone={tab === t.id ? "panel" : "fg"} className="text-[13px] font-bold">
                      {t.label}
                    </Txt>
                  </Pressable>
                ))}
              </View>
              {tab === "mine" && canSign ? <Button variant="accent" icon="plus" label="新しいコレクション" onPress={() => router.push("/collection-new")} /> : null}
            </View>
          }
          renderItem={({ item }) => <CollectionCard c={item} />}
          ListEmptyComponent={
            filters && loading ? (
              <SkeletonRows count={3} />
            ) : (
              <EmptyState
                title={tab === "mine" ? "まだコレクションがありません" : tab === "followed" ? "フォローしているコレクションはありません" : "フォローの人のコレクションはまだありません"}
                body={tab === "mine" ? "投稿のメニューの「コレクションに入れる」から作れます" : "コレクションを開いて「フォロー」を押すと、ここに並びます"}
              />
            )
          }
        />
      </Window>
    </ScreenFrame>
  );
}
