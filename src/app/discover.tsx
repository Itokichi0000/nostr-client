// 見つける（信頼の輪）：フォローしている人たちがフォローしている人と、その人たちの投稿
import { NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows, useUserProfilesStore } from "@nostr-dev-kit/react";
import { useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { NoteList } from "@/components/NoteList";
import { FollowButton, PersonRow } from "@/components/PersonRow";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { displayName, hashList } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { usePreloadProfiles } from "@/nostr/directory";
import { useFriendsOfFriends, type Suggestion } from "@/nostr/discover";
import { useNoteFeed } from "@/nostr/useNoteFeed";

type Tab = "people" | "notes";

function Why({ s }: { s: Suggestion }) {
  const names = useUserProfilesStore(useShallow((st) => s.via.map((p) => displayName(st.profiles.get(p), p))));
  const rest = s.count - names.length;
  return (
    <Txt tone="sub" className="text-[11.5px]" numberOfLines={2}>
      {names.join("、")} {rest > 0 ? `ほか ${rest} 人` : ""}がフォロー
    </Txt>
  );
}

function Tabs({ tab, setTab, count }: { tab: Tab; setTab: (t: Tab) => void; count: number }) {
  return (
    <View className="gap-[10px] px-[14px] pb-[8px] pt-[14px]">
      <Txt tone="sub" className="text-[12.5px] leading-[19px]">
        あなたがフォローしている人たちが、よくフォローしている人です（{count} 人の一覧から）。知らない人も、つながりで選べば安心です
      </Txt>
      <View className="flex-row gap-[6px]">
        {(
          [
            { id: "people", label: "人" },
            { id: "notes", label: "その人たちの投稿" },
          ] as const
        ).map((t) => (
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
    </View>
  );
}

export default function DiscoverScreen() {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const { list, loading, from } = useFriendsOfFriends(me, follows);
  const [tab, setTab] = useState<Tab>("people");
  usePreloadProfiles(useMemo(() => [...list.map((s) => s.pubkey), ...list.flatMap((s) => s.via)].slice(0, 300), [list]));
  const authors = useMemo(() => list.slice(0, 100).map((s) => s.pubkey), [list]);
  const feed = useNoteFeed(tab === "notes" && authors.length > 0 ? { kinds: [NDKKind.Text], authors } : null, `discover:${tab}`, undefined, {
    revision: hashList(authors),
    // 一覧（NoteList）に出すときに確かめる
    verifyOnShow: true,
  });
  const header = <Tabs tab={tab} setTab={setTab} count={from} />;
  return (
    <ScreenFrame>
      <Window title="見つける" onClose={goBack}>
        {tab === "notes" ? (
          <NoteList feed={feed} header={header} emptyText="まだ投稿がありません" />
        ) : (
          <FlatList
            data={list}
            keyExtractor={(s) => s.pubkey}
            ListHeaderComponent={header}
            renderItem={({ item }) => <PersonRow pubkey={item.pubkey} sub={<Why s={item} />} right={<FollowButton pubkey={item.pubkey} />} />}
            ListEmptyComponent={
              loading ? (
                <SkeletonRows count={5} />
              ) : (
                <EmptyState title="おすすめできる人がまだいません" body={follows.size === 0 ? "まず何人かフォローすると、そのつながりから見つけられます" : "フォローしている人のフォロー一覧が届いていません"} />
              )
            }
          />
        )}
      </Window>
    </ScreenFrame>
  );
}
