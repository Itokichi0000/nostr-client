// いいね・ブックマーク：自分がいいねした投稿と、ブックマーク（NIP-51 kind 10003）した投稿を 1 か所で見る
import { router, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { View } from "react-native";

import { FeedTabs } from "@/components/home/FeedTabs";
import { NoteList } from "@/components/NoteList";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { hashList } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { useLikedNoteIds } from "@/nostr/likes";
import { useBookmarkIds } from "@/nostr/lists";
import { useNoteFeed } from "@/nostr/useNoteFeed";

type Tab = "likes" | "bookmarks";

const TABS = [
  { id: "likes", label: "いいね", icon: "heart" as const },
  { id: "bookmarks", label: "ブックマーク", icon: "bookmark" as const },
];

/** id の一覧の投稿を並べる（並べ直しや外したときは、一覧を残したまま取り直す） */
function IdNotes({ ids, feedKey, emptyTitle, emptyBody }: { ids: string[]; feedKey: string; emptyTitle: string; emptyBody: string }) {
  const sorted = useMemo(() => [...ids].sort(), [ids]);
  const feed = useNoteFeed(sorted.length > 0 ? { ids: sorted } : null, sorted.length > 0 ? feedKey : `${feedKey}:empty`, undefined, {
    paged: false,
    limit: Math.max(sorted.length, 50),
    revision: hashList(sorted),
  });
  if (ids.length === 0) return <EmptyState title={emptyTitle} body={emptyBody} />;
  return <NoteList feed={feed} emptyText="投稿が見つかりません" />;
}

export default function SavedScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const tab: Tab = params.tab === "bookmarks" ? "bookmarks" : "likes";
  const me = useAccount((s) => s.pubkey);
  const liked = useLikedNoteIds(me);
  const bookmarks = useBookmarkIds();

  return (
    <ScreenFrame>
      <Window title="いいね・ブックマーク" onClose={goBack}>
        <FeedTabs<Tab> tabs={TABS} current={tab} onSelect={(t) => router.setParams({ tab: t })} homeFeeds={false} />
        <View className="flex-1">
          {tab === "likes" ? (
            liked === null ? (
              <SkeletonRows />
            ) : (
              <IdNotes
                ids={liked}
                feedKey="saved:likes"
                emptyTitle="いいねした投稿はまだありません"
                emptyBody="投稿の下の ＋ や長押しでいいねすると、ここに残ります（新しいほうから 300 件まで）"
              />
            )
          ) : (
            <IdNotes
              ids={bookmarks}
              feedKey="saved:bookmarks"
              emptyTitle="ブックマークはまだありません"
              emptyBody="投稿の「⋯」から「ブックマーク」を選ぶと、ここに残ります"
            />
          )}
        </View>
      </Window>
    </ScreenFrame>
  );
}
