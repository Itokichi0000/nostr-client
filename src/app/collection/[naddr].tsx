// コレクションの中身。フォローできる（自分のブックマークに a タグで入れる）
import { NDKKind, nip19 } from "@nostr-dev-kit/ndk";
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { CollectionCard } from "@/components/CollectionCard";
import { Icon } from "@/components/icons/Icon";
import { NoteList } from "@/components/NoteList";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { hashList } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { COLLECTION_KIND, setCollectionFollowed, useCollections, useFollowedCollections, type Collection } from "@/nostr/collections";
import { useNoteFeed } from "@/nostr/useNoteFeed";

function FollowButton({ c }: { c: Collection }) {
  const followed = useFollowedCollections().includes(c.coord);
  const [busy, setBusy] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={followed ? "このコレクションのフォローをやめる" : "このコレクションをフォロー"}
      accessibilityState={{ selected: followed, busy }}
      disabled={busy}
      onPress={async () => {
        setBusy(true);
        try {
          await setCollectionFollowed(c.coord, !followed);
          toast(followed ? "フォローをやめました" : "コレクションをフォローしました");
        } catch (e) {
          toast(e instanceof Error ? e.message : String(e), "error");
        } finally {
          setBusy(false);
        }
      }}
      className={`flex-row items-center gap-[4px] rounded-full px-[12px] py-[6px] ${followed ? "bg-chip" : "bg-accent"}`}
    >
      <Icon name={followed ? "check" : "plus"} size={13} tone={followed ? "sub" : "panel"} />
      <Txt tone={followed ? "sub" : "panel"} className="text-[12.5px] font-bold">
        {followed ? "フォロー中" : "フォロー"}
      </Txt>
    </Pressable>
  );
}

function Items({ c }: { c: Collection }) {
  // 集めた順のうち新しく足したものが上（ids は足した順）
  const ids = useMemo(() => [...c.ids].reverse().slice(0, 300), [c.ids]);
  const feed = useNoteFeed(ids.length > 0 ? { ids, kinds: [NDKKind.Text, 1222 as NDKKind, 20 as NDKKind] } : null, `collection:${c.coord}`, undefined, {
    paged: false,
    limit: 300,
    revision: hashList(ids),
  });
  return <NoteList feed={feed} header={<View className="p-[14px]"><CollectionCard c={c} /></View>} emptyText="まだ何も入っていません" />;
}

export default function CollectionScreen() {
  const { naddr = "" } = useLocalSearchParams<{ naddr: string }>();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const filters = useMemo(() => {
    try {
      const d = nip19.decode(naddr);
      if (d.type !== "naddr" || d.data.kind !== COLLECTION_KIND) return null;
      return [{ kinds: [COLLECTION_KIND], authors: [d.data.pubkey], "#d": [d.data.identifier] }];
    } catch {
      return null;
    }
  }, [naddr]);
  const { list, loading } = useCollections(filters, `one:${naddr}`, true);
  const c = list[0];
  return (
    <ScreenFrame>
      <Window title={c?.title ?? "コレクション"} onClose={goBack} right={c && canSign && c.author !== me ? <FollowButton c={c} /> : undefined}>
        {c ? <Items c={c} /> : loading && filters ? <SkeletonRows count={3} /> : <EmptyState title="コレクションが見つかりません" body="リンクが正しいか、確かめてください" />}
      </Window>
    </ScreenFrame>
  );
}
