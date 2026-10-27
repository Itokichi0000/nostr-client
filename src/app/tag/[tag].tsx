import { NDKKind } from "@nostr-dev-kit/ndk";
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { NoteList } from "@/components/NoteList";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useCanSign } from "@/nostr/account";
import { setTagFollowed, useFollowedTags } from "@/nostr/lists";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { goBack } from "@/lib/nav";

/** ハッシュタグをフォローする・やめる（NIP-51 kind 10015。ホームの「タグ」に流れる） */
function FollowTagButton({ tag }: { tag: string }) {
  const followed = useFollowedTags().includes(tag.toLowerCase());
  const canSign = useCanSign();
  const [busy, setBusy] = useState(false);
  if (!canSign) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={followed ? `#${tag} のフォローをやめる` : `#${tag} をフォロー`}
      accessibilityState={{ selected: followed, busy }}
      disabled={busy}
      onPress={async () => {
        setBusy(true);
        try {
          await setTagFollowed(tag, !followed);
          toast(followed ? `#${tag} のフォローをやめました` : `#${tag} をフォローしました。ホームの「タグ」に流れます`);
        } catch (e) {
          toast(e instanceof Error ? e.message : String(e), "error");
        } finally {
          setBusy(false);
        }
      }}
      className={`flex-row items-center gap-[4px] rounded-full px-[12px] py-[6px] ${followed ? "bg-chip" : "bg-accent"}`}
      style={{ opacity: busy ? 0.6 : 1 }}
    >
      <Icon name={followed ? "check" : "plus"} size={14} tone={followed ? "sub" : "panel"} />
      <Txt tone={followed ? "sub" : "panel"} className="text-[12.5px] font-bold">
        {followed ? "フォロー中" : "フォロー"}
      </Txt>
    </Pressable>
  );
}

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
      <Window title={`#${tag}`} onClose={goBack} right={tag ? <FollowTagButton tag={tag} /> : undefined}>
        <NoteList feed={feed} emptyText={`#${tag} の投稿はまだありません`} />
      </Window>
    </ScreenFrame>
  );
}
