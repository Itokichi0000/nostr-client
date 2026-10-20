import { getReplyTag, NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useSubscribe } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { NoteList } from "@/components/NoteList";
import { PathBar } from "@/components/PathBar";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { JAPANESE_TEXT, TOPIC_TAGS } from "@/config/feeds";
import { DEV_RELAY_URL, JAPANESE_RELAYS } from "@/config/relays";
import { useRelayCount } from "@/hooks/useRelayCount";
import { feedback } from "@/lib/feedback";
import { hashList } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useAccount, useCanSign } from "@/nostr/account";
import { TRENDING_RELAYS, useTrendingIds } from "@/nostr/trending";
import { useNoteFeed } from "@/nostr/useNoteFeed";

type FeedId = "follow" | "topic" | "japanese" | "relay" | "trend" | `list:${string}`;

/** 「リレー」フィードの選択肢に出す、よく使われる公開リレー */
const GLOBAL_RELAYS = ["wss://yabu.me", "wss://relay-jp.nostr.wirednet.jp", "wss://nos.lol", "wss://relay.damus.io"];

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** 「リレー」フィードで読むリレーを選ぶ。＋ で好きなリレーの URL を入れられる */
function RelayPicker() {
  const current = usePrefs((s) => s.globalRelay);
  const setRelay = usePrefs((s) => s.setGlobalRelay);
  const mine = usePrefs((s) => s.relays);
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const options = useMemo(
    () => [...new Set([current, ...(devMode ? [DEV_RELAY_URL] : []), ...mine, ...JAPANESE_RELAYS, ...GLOBAL_RELAYS])],
    [current, devMode, mine],
  );
  const submit = () => {
    const url = text.trim().replace(/\/$/, "");
    const full = /^wss?:\/\//.test(url) ? url : `wss://${url}`;
    if (!/^wss?:\/\/[^\s/]+/.test(full)) return;
    setRelay(full);
    setText("");
    setAdding(false);
  };
  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6, paddingHorizontal: 10, paddingBottom: 10 }}
      >
        {options.map((url) => (
          <Button
            key={url}
            size="sm"
            icon="server"
            label={hostOf(url)}
            variant={url === current ? "selected" : "outline"}
            accessibilityState={{ selected: url === current }}
            onPress={() => setRelay(url)}
          />
        ))}
        <Button size="sm" icon="plus" label="追加" onPress={() => setAdding((a) => !a)} />
      </ScrollView>
      {adding ? (
        <View className="px-[10px] pb-[10px]">
          <TextField
            autoFocus
            value={text}
            onChangeText={setText}
            placeholder="wss://relay.example.com"
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={submit}
            accessibilityLabel="リレーの URL"
          />
        </View>
      ) : null}
    </View>
  );
}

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
/** 返信を出さない設定のとき、ほかの人への返信を隠す（自分の連投＝自分への返信は残す） */
const noReplies = (e: NDKEvent) => {
  if (e.kind !== NDKKind.Text || !getReplyTag(e)) return true;
  const to = e.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]);
  return to.length === 0 || to.every((p) => p === e.pubkey);
};

export default function FeedScreen() {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const relays = useRelayCount();
  const canSign = useCanSign();
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const showReplies = usePrefs((s) => s.showReplies);
  const globalRelay = usePrefs((s) => s.globalRelay);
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
  const trending = useTrendingIds(feed === "trend");
  const spec = useMemo(() => {
    if (feed === "topic") return { filter: { kinds: [NDKKind.Text], "#t": TOPIC_TAGS }, key: "topic" };
    if (feed === "japanese") {
      return {
        filter: { kinds: [NDKKind.Text] },
        key: "japanese",
        relays: devMode ? [DEV_RELAY_URL] : JAPANESE_RELAYS,
      };
    }
    if (feed === "relay") {
      return { filter: { kinds: [NDKKind.Text, NDKKind.Repost] }, key: `relay:${globalRelay}`, relays: [globalRelay] };
    }
    if (feed === "trend") {
      return trending.ids
        ? {
            filter: { ids: trending.ids },
            key: `trend:${hashList(trending.ids)}`,
            relays: devMode ? [DEV_RELAY_URL] : TRENDING_RELAYS,
          }
        : { filter: null, key: "trend:waiting" };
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
  }, [feed, list, follows.size, waited, followAuthors, devMode, globalRelay, trending.ids]);

  const notes = useNoteFeed(spec.filter, spec.key, "relays" in spec ? spec.relays : undefined);

  const chips: { id: FeedId; label: string }[] = [
    { id: "follow", label: "フォロー" },
    { id: "topic", label: "₿トピック" },
    { id: "japanese", label: "日本語" },
    { id: "relay", label: "リレー" },
    { id: "trend", label: "トレンド" },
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
        {feed === "relay" ? <RelayPicker /> : null}
        <DashedLine />
        {feed === "trend" && trending.error ? (
          <View className="items-start gap-[10px] p-[12px]">
            <Txt tone="dim" className="text-[12px] leading-[20px]">
              話題の投稿を取得できませんでした。nostr.band の集計（直近 24 時間でよく反応された投稿）を使っています。
            </Txt>
            <Button icon="repost" label="もう一度" onPress={trending.reload} />
          </View>
        ) : (
          <NoteList
            feed={notes}
            only={feed === "japanese" ? onlyJapanese : showReplies || feed === "topic" ? undefined : noReplies}
            emptyText={
              feed === "follow"
                ? "フォロー中の人の投稿がまだありません"
                : feed === "relay"
                  ? `${hostOf(globalRelay)} に投稿がないか、つながりません`
                  : "投稿がありません"
            }
            emptyAction={
              feed === "follow"
                ? { label: "人を探す", icon: "search", onPress: () => router.push("/search") }
                : undefined
            }
            bottomInset={canSign ? 56 : 0}
          />
        )}
        {canSign ? (
          <View style={{ position: "absolute", right: 12, bottom: 12 }}>
            <Button label="＋ new.note" variant="primary" size="lg" onPress={() => router.push("/compose")} />
          </View>
        ) : null}
      </Window>
    </View>
  );
}
