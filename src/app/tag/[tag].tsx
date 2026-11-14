import { NDKKind } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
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
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { t } from "@/i18n";

/** ハッシュタグをフォローする・やめる（NIP-51 kind 10015。ホームの「タグ」に流れる） */
function FollowTagButton({ tag }: { tag: string }) {
  const followed = useFollowedTags().includes(tag.toLowerCase());
  const canSign = useCanSign();
  const [busy, setBusy] = useState(false);
  if (!canSign) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={followed ? t("#{tag} のフォローをやめる", { tag }) : t("#{tag} をフォロー", { tag })}
      accessibilityState={{ selected: followed, busy }}
      disabled={busy}
      onPress={async () => {
        setBusy(true);
        try {
          await setTagFollowed(tag, !followed);
          toast(followed ? t("#{tag} のフォローをやめました", { tag }) : t("#{tag} をフォローしました。ホームの「タグ」に流れます", { tag }));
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
        {followed ? t("フォロー中") : t("フォロー")}
      </Txt>
    </Pressable>
  );
}

/** ハッシュタグ（#t）のついた投稿の一覧。本文のハッシュタグをタップすると開く。author を渡すと、その人の投稿だけ（プロフィールの「よく話すこと」） */
export default function TagScreen() {
  const params = useLocalSearchParams<{ tag: string; author?: string }>();
  const author = params.author && /^[0-9a-f]{64}$/.test(params.author) ? params.author : undefined;
  const authorName = displayName(useProfileValue(author), author ?? "");
  // params は expo-router が復号済み（もう一度 decodeURIComponent すると「100%」などで落ちる）
  const tag = (params.tag ?? "").replace(/^#/, "");
  // t タグは小文字で付けるのが決まりだが、そのまま付けるクライアントもあるので両方で探す
  const tags = useMemo(() => [...new Set([tag, tag.toLowerCase()])], [tag]);
  const feed = useNoteFeed(
    tag ? { kinds: [NDKKind.Text], "#t": tags, ...(author ? { authors: [author] } : {}) } : null,
    `tag:${tags.join(",")}${author ? `:${author}` : ""}`,
    undefined,
    // 一覧（NoteList）に出すときに確かめる
    { verifyOnShow: true },
  );

  return (
    <ScreenFrame>
      <Window
        title={`#${tag}`}
        status={author ? t("{name} の投稿", { name: authorName }) : undefined}
        onClose={goBack}
        right={tag && !author ? <FollowTagButton tag={tag} /> : undefined}
      >
        <NoteList feed={feed} emptyText={author ? t("{name} の #{tag} の投稿はまだありません", { name: authorName, tag }) : t("#{tag} の投稿はまだありません", { tag })} />
      </Window>
    </ScreenFrame>
  );
}
