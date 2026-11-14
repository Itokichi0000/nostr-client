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
import { t } from "@/i18n";

type Tab = "people" | "notes";

function Why({ s }: { s: Suggestion }) {
  const names = useUserProfilesStore(useShallow((st) => s.via.map((p) => displayName(st.profiles.get(p), p))));
  const rest = s.count - names.length;
  return (
    <Txt tone="sub" className="text-[11.5px]" numberOfLines={2}>
      {rest > 0 ? t("{names} ほか {n} 人がフォロー", { names: names.join("、"), n: rest }) : t("{names} がフォロー", { names: names.join("、") })}
    </Txt>
  );
}

function Tabs({ tab, setTab, count }: { tab: Tab; setTab: (t: Tab) => void; count: number }) {
  return (
    <View className="gap-[10px] px-[14px] pb-[8px] pt-[14px]">
      <Txt tone="sub" className="text-[12.5px] leading-[19px]">
        {t("あなたがフォローしている人たちが、よくフォローしている人です（{count} 人の一覧から）。知らない人も、つながりで選べば安心です", { count })}
      </Txt>
      <View className="flex-row gap-[6px]">
        {(
          [
            { id: "people", label: "人" }, // i18n-ignore（出すところで t() を通す）
            { id: "notes", label: "その人たちの投稿" }, // i18n-ignore
          ] as const
        ).map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === item.id }}
            accessibilityLabel={t(item.label)}
            onPress={() => setTab(item.id)}
            className={`rounded-full px-[13px] py-[7px] ${tab === item.id ? "bg-accent" : "bg-chip"}`}
          >
            <Txt tone={tab === item.id ? "panel" : "fg"} className="text-[13px] font-bold">
              {t(item.label)}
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
      <Window title={t("見つける")} onClose={goBack}>
        {tab === "notes" ? (
          <NoteList feed={feed} header={header} emptyText={t("まだ投稿がありません")} />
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
                <EmptyState title={t("おすすめできる人がまだいません")} body={follows.size === 0 ? t("まず何人かフォローすると、そのつながりから見つけられます") : t("フォローしている人のフォロー一覧が届いていません")} />
              )
            }
          />
        )}
      </Window>
    </ScreenFrame>
  );
}
