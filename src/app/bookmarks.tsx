import { useMemo } from "react";

import { NoteList } from "@/components/NoteList";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { hashList } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useBookmarkIds } from "@/nostr/lists";
import { useNoteFeed } from "@/nostr/useNoteFeed";

/** ブックマーク（NIP-51 kind 10003）した投稿の一覧。投稿の長押しメニューから入れる */
export default function BookmarksScreen() {
  const ids = useBookmarkIds();
  const sorted = useMemo(() => [...ids].sort(), [ids]);
  const feed = useNoteFeed(sorted.length > 0 ? { ids: sorted } : null, `bookmarks:${hashList(sorted)}`);

  return (
    <ScreenFrame>
      <PathBar path={["me.usr", "bookmarks"]} back="Me" />
      <Window title="bookmarks.lst" status={`■ ${ids.length} saved`} onClose={goBack}>
        {ids.length === 0 ? (
          <Txt tone="dim" className="p-[12px] text-[12px] leading-[20px]">
            まだありません。投稿の長押しメニュー（⋯）から「ブックマーク」で保存できます。
          </Txt>
        ) : (
          <NoteList feed={feed} emptyText="ブックマークした投稿が見つかりません" />
        )}
      </Window>
    </ScreenFrame>
  );
}
