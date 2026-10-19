import { NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { NoteList } from "@/components/NoteList";
import { PathBar } from "@/components/PathBar";
import { Window } from "@/components/Window";
import { useRelayCount } from "@/hooks/useRelayCount";
import { hashList } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { useNoteFeed } from "@/nostr/useNoteFeed";

// 【要確認】フェーズ5の自分専用フィード。いまは見た目だけ置いて押せないようにしている
const FUTURE_FEEDS = ["₿トピック", "日本語", "TBB"];

export default function FeedScreen() {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const relays = useRelayCount();

  // フォロー（kind 3）＋自分の投稿とリポスト
  const authors = useMemo(() => {
    const set = new Set(follows);
    if (me) set.add(me);
    return [...set].sort();
  }, [follows, me]);
  // フォロー一覧が届くのを少し待つ。誰もフォローしていなければ自分の投稿だけを出す
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setWaited(true), 6000);
    return () => clearTimeout(id);
  }, []);
  const ready = follows.size > 0 || waited;
  const key = ready ? hashList(authors) : "waiting";

  const feed = useNoteFeed(
    ready ? { kinds: [NDKKind.Text, NDKKind.Repost], authors } : null,
    key,
  );

  return (
    <View className="flex-1">
      <PathBar path={["home.feed"]} right={`${relays} ${relays === 1 ? "relay" : "relays"}`} />
      <Window title="home.feed" status={relays > 0 ? "● live" : "○ offline"} bitty>
        <View className="flex-row gap-[6px] p-[10px]">
          <Button label="フォロー" variant="selected" />
          {FUTURE_FEEDS.map((label) => (
            <Button key={label} label={label} disabled accessibilityHint="フェーズ5で追加します" />
          ))}
        </View>
        <DashedLine />
        <NoteList
          events={feed.events}
          eose={ready && feed.eose}
          loadMore={feed.loadMore}
          loadingMore={feed.loadingMore}
          exhausted={feed.exhausted}
          emptyText="フォロー中の人の投稿がまだありません"
        />
      </Window>
    </View>
  );
}
