import { NDKKind } from "@nostr-dev-kit/ndk";
import { useLocalSearchParams } from "expo-router";
import { useMemo } from "react";

import { NoteList } from "@/components/NoteList";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { goBack } from "@/lib/nav";

/** ハッシュタグ（#t）のついた投稿の一覧。本文のハッシュタグをタップすると開く */
export default function TagScreen() {
  const params = useLocalSearchParams<{ tag: string }>();
  // params は expo-router が復号済み（もう一度 decodeURIComponent すると「100%」などで落ちる）
  const tag = (params.tag ?? "").replace(/^#/, "");
  // t タグは小文字で付けるのが決まりだが、そのまま付けるクライアントもあるので両方で探す
  const tags = useMemo(() => [...new Set([tag, tag.toLowerCase()])], [tag]);
  const feed = useNoteFeed(tag ? { kinds: [NDKKind.Text], "#t": tags } : null, `tag:${tags.join(",")}`);

  return (
    <ScreenFrame>
      <PathBar path={["tags", `#${tag}`]} back="戻る" />
      <Window title={`#${tag}`} onClose={goBack} status="# tag">
        <NoteList feed={feed} emptyText={`#${tag} の投稿はまだありません`} />
      </Window>
    </ScreenFrame>
  );
}
