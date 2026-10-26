// ブックマーク（NIP-51 kind 10003）した投稿。パソコンは左のメニュー、スマホはメニューから開く。
// いいねした投稿は、プロフィールの「いいね」タブ（ほかの人のものも見られる）
import { useMemo } from "react";
import { View } from "react-native";

import { NoteList } from "@/components/NoteList";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { hashList } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useBookmarkIds } from "@/nostr/lists";
import { useNoteFeed } from "@/nostr/useNoteFeed";

export default function BookmarksScreen() {
  const bookmarks = useBookmarkIds();
  const sorted = useMemo(() => [...bookmarks].sort(), [bookmarks]);
  // 並べ直しや外したときは、一覧を残したまま取り直す
  const feed = useNoteFeed(sorted.length > 0 ? { ids: sorted } : null, sorted.length > 0 ? "saved:bookmarks" : "saved:bookmarks:empty", undefined, {
    paged: false,
    limit: Math.max(sorted.length, 50),
    revision: hashList(sorted),
  });
  return (
    <ScreenFrame>
      <Window title="ブックマーク" onClose={goBack}>
        <View className="flex-1">
          {bookmarks.length === 0 ? (
            <EmptyState title="ブックマークはまだありません" body="投稿の「⋯」から「ブックマーク」を選ぶと、ここに残ります" />
          ) : (
            <NoteList feed={feed} emptyText="投稿が見つかりません" />
          )}
        </View>
      </Window>
    </ScreenFrame>
  );
}
