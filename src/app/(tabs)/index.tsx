import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useSubscribe } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { NoteList } from "@/components/NoteList";
import { PathBar } from "@/components/PathBar";
import { Window } from "@/components/Window";
import { JAPANESE_TEXT, TOPIC_TAGS } from "@/config/feeds";
import { DEV_RELAY_URL, JAPANESE_RELAYS } from "@/config/relays";
import { useRelayCount } from "@/hooks/useRelayCount";
import { feedback } from "@/lib/feedback";
import { hashList } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useAccount, useCanSign } from "@/nostr/account";
import { useNoteFeed } from "@/nostr/useNoteFeed";

type FeedId = "follow" | "topic" | "japanese" | `list:${string}`;

/** 自分の NIP-51 人物リスト（kind 30000）。タイトルがなければ d タグを名前にする */
function usePeopleLists(me: string | null) {
  const { events } = useSubscribe(
    me ? [{ kinds: [NDKKind.FollowSet], authors: [me] }] : false,
    { closeOnEose: false },
    [me],
  );
  return useMemo(() => {
    const latest = new Map<string, NDKEvent>();
    for (const e of events) {
      const d = e.tagValue("d") ?? "";
      const prev = latest.get(d);
      if (!prev || (prev.created_at ?? 0) < (e.created_at ?? 0)) latest.set(d, e);
    }
    return [...latest.entries()]
      .map(([d, e]) => ({
        id: `list:${d}` as const,
        label: e.tagValue("title") || e.tagValue("name") || d,
        pubkeys: e.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]),
      }))
      .filter((l) => l.pubkeys.length > 0 && l.label)
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [events]);
}

const onlyJapanese = (e: NDKEvent) => JAPANESE_TEXT.test(e.content);

export default function FeedScreen() {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const relays = useRelayCount();
  const canSign = useCanSign();
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const lists = usePeopleLists(me);
  // 前回見ていたフィードを覚えておく（人物リストが消えていたらフォローに戻す）
  const savedFeed = usePrefs((s) => s.lastFeed) as FeedId;
  const setSavedFeed = usePrefs((s) => s.setLastFeed);
  const listsLoaded = lists.length > 0;
  const feed: FeedId =
    savedFeed.startsWith("list:") && listsLoaded && !lists.some((l) => l.id === savedFeed) ? "follow" : savedFeed;
  const setFeed = (id: FeedId) => setSavedFeed(id);

  // フォロー一覧が届くのを少し待つ。誰もフォローしていなければ自分の投稿だけを出す
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setWaited(true), 6000);
    return () => clearTimeout(id);
  }, []);

  const followAuthors = useMemo(() => {
    const set = new Set(follows);
    if (me) set.add(me);
    return [...set].sort();
  }, [follows, me]);

  const list = lists.find((l) => l.id === feed);
  const spec = useMemo(() => {
    if (feed === "topic") return { filter: { kinds: [NDKKind.Text], "#t": TOPIC_TAGS }, key: "topic" };
    if (feed === "japanese") {
      return {
        filter: { kinds: [NDKKind.Text] },
        key: "japanese",
        relays: devMode ? [DEV_RELAY_URL] : JAPANESE_RELAYS,
      };
    }
    if (list) {
      return {
        filter: { kinds: [NDKKind.Text, NDKKind.Repost], authors: list.pubkeys },
        key: `${feed}:${hashList(list.pubkeys)}`,
      };
    }
    const ready = follows.size > 0 || waited;
    return ready
      ? {
          filter: { kinds: [NDKKind.Text, NDKKind.Repost], authors: followAuthors },
          key: `follow:${hashList(followAuthors)}`,
        }
      : { filter: null, key: "waiting" };
  }, [feed, list, follows.size, waited, followAuthors, devMode]);

  const notes = useNoteFeed(spec.filter, spec.key, "relays" in spec ? spec.relays : undefined);

  const chips: { id: FeedId; label: string }[] = [
    { id: "follow", label: "フォロー" },
    { id: "topic", label: "₿トピック" },
    { id: "japanese", label: "日本語" },
    ...lists.map((l) => ({ id: l.id, label: l.label })),
  ];
  const fileName =
    feed === "follow" ? "home.feed" : feed.startsWith("list:") ? `${list?.label ?? "list"}.feed` : `${feed}.feed`;

  return (
    <View className="flex-1">
      <PathBar path={[fileName]} right={`${relays} ${relays === 1 ? "relay" : "relays"}`} />
      <Window title={fileName} status={relays > 0 ? "● live" : "○ offline"} bitty>
        <View className="flex-row items-center">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, padding: 10 }}
            style={{ flexGrow: 0, flexShrink: 1 }}
          >
            {chips.map((c) => (
              <Button
                key={c.id}
                label={c.label}
                variant={feed === c.id ? "selected" : "outline"}
                accessibilityState={{ selected: feed === c.id }}
                onPress={() => {
                  if (feed !== c.id) feedback.tap();
                  setFeed(c.id);
                }}
              />
            ))}
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="検索"
            onPress={() => router.push("/search")}
            className="mr-[10px] h-[32px] w-[36px] items-center justify-center border-2 border-line"
          >
            <Icon name="search" size={16} tone="encre" />
          </Pressable>
        </View>
        <DashedLine />
        <NoteList
          feed={notes}
          only={feed === "japanese" ? onlyJapanese : undefined}
          emptyText={feed === "follow" ? "フォロー中の人の投稿がまだありません" : "投稿がありません"}
          emptyAction={
            feed === "follow" ? { label: "人を探す", icon: "search", onPress: () => router.push("/search") } : undefined
          }
          bottomInset={canSign ? 56 : 0}
        />
        {canSign ? (
          <View style={{ position: "absolute", right: 12, bottom: 12 }}>
            <Button label="＋ new.note" variant="primary" size="lg" onPress={() => router.push("/compose")} />
          </View>
        ) : null}
      </Window>
    </View>
  );
}
