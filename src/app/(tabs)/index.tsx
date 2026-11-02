import { getReplyTag, NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { ComposeFab, useHideOnScroll } from "@/components/ComposeFab";
import { Icon } from "@/components/icons/Icon";
import { Campfires, useCampfires } from "@/components/home/Campfires";
import { arrangeChips, BASE_FEEDS, useAvailableFeeds } from "@/components/home/feedChips";
import { FeedSwipe } from "@/components/home/FeedSwipe";
import { FeedTabs } from "@/components/home/FeedTabs";
import { HighlightsList, useHighlightsFeed } from "@/components/home/HighlightsList";
import { ArticleFeed } from "@/components/article/ArticleFeed";
import { PhotoGrid } from "@/components/home/PhotoGrid";
import { HomeHeader } from "@/components/home/HomeHeader";
import { useHomeDigest } from "@/components/home/homeDigest";
import { SignerBanner } from "@/components/account/SignerBanner";
import { NoteList } from "@/components/NoteList";
import { Plaza } from "@/components/plaza/Plaza";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { JAPANESE_TEXT, TOPIC_TAGS } from "@/config/feeds";
import { DEV_RELAY_URL, JAPANESE_RELAYS } from "@/config/relays";
import { useActiveRelayCount } from "@/hooks/useRelayCount";
import { feedback } from "@/lib/feedback";
import { hashList } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { knownEmptyContacts } from "@/nostr/actions";
import { useAccount } from "@/nostr/account";
import { useFollowedTags, useJoinedCommunities } from "@/nostr/lists";
import { useMyPeopleLists } from "@/nostr/peopleLists";
import { TRENDING_RELAYS, useTrendingIds } from "@/nostr/trending";
import { useNoteFeed } from "@/nostr/useNoteFeed";
// おすすめのフィード（NIP-90 DVM。Amethyst・絵文字とフィード）
import { DvmFeedView } from "@/components/home/DvmFeedView";
import { useDvmChips } from "@/nostr/dvmFeeds";

import { joinFilters, MEDIA_KINDS, mediaFeedFilter, needsMediaFilter, VIDEO_KINDS, withoutStories } from "@/nostr/mediaPosts";

type FeedId = "follow" | "highlights" | "topic" | "japanese" | "relay" | "trend" | "tags" | "communities" | "photos" | "videos" | `list:${string}` | `dvm:${string}`;
// Amethyst・記事と予定：長い記事（NIP-23）のフィード
type ArticleFeedId = "articles";
/** フォローのタイムラインにカードで出すもの：ハイライト（NIP-84 kind 9802）・話題（NIP-7D kind 11） */
const FOLLOW_CARD_KINDS = [9802 as NDKKind, 11 as NDKKind];

/** 投票（NIP-88 kind 1068）。タイムラインに投稿と並べて出す */
const POLL_KIND = 1068 as NDKKind;
/** 写真の投稿（NIP-68 kind 20） */
const PHOTO_KIND = 20 as NDKKind;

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
  const [error, setError] = useState<string | null>(null);
  const options = useMemo(
    () => [...new Set([current, ...(devMode ? [DEV_RELAY_URL] : []), ...mine, ...JAPANESE_RELAYS, ...GLOBAL_RELAYS])],
    [current, devMode, mine],
  );
  const submit = () => {
    const url = text.trim().replace(/\/$/, "");
    const full = /^wss?:\/\//.test(url) ? url : `wss://${url}`;
    if (!/^wss?:\/\/[^\s/]+/.test(full)) {
      // 黙って何もしないのではなく、形が違うことを知らせる
      setError("wss:// から始まる URL を入力してください");
      return;
    }
    setError(null);
    setRelay(full);
    setText("");
    setAdding(false);
  };
  return (
    <View>
      <ScrollView
        scrollsToTop={false}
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
        <View className="gap-[6px] px-[10px] pb-[10px]">
          <TextField
            autoFocus
            value={text}
            onChangeText={(t) => {
              setText(t);
              if (error) setError(null);
            }}
            placeholder="wss://relay.example.com"
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={submit}
            accessibilityLabel="リレーの URL"
          />
          {error ? (
            <Txt tone="hot" className="text-[12px]" accessibilityLiveRegion="polite">
              {error}
            </Txt>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/**
 * 自分の NIP-51 人物リスト（kind 30000）。タイトルがなければ d タグを名前にする。
 * 読むのは Services が始めている人のリストの置き場（peopleLists.ts。署名を確かめ、消したリスト・親しい友達は除く）。
 * 前はホームでも同じ条件（kind 30000・自分）の続く購読をもう 1 本開いていた
 */
function usePeopleLists() {
  const { lists } = useMyPeopleLists();
  return useMemo(
    () =>
      lists
        .map((l) => ({ id: `list:${l.d}` as const, label: l.title, pubkeys: l.pubkeys }))
        .filter((l) => l.pubkeys.length > 0 && l.label)
        .sort((a, b) => a.label.localeCompare(b.label)),
    [lists],
  );
}

const NO_EVENTS: NDKEvent[] = [];
const onlyJapanese = (e: NDKEvent) => JAPANESE_TEXT.test(e.content);
/** 返信を出さない設定のとき、ほかの人への返信を隠す（自分の連投＝自分への返信は残す） */
const noReplies = (e: NDKEvent) => {
  if (e.kind !== NDKKind.Text || !getReplyTag(e)) return true;
  const to = e.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]);
  return to.length === 0 || to.every((p) => p === e.pubkey);
};

/** ホームの見せ方の切り替え：いつものタイムラインと、投稿をアバターの吹き出しにして並べる広場 */
function ViewToggle() {
  const view = usePrefs((s) => s.homeView);
  const setView = usePrefs((s) => s.setHomeView);
  const item = (id: "timeline" | "plaza", icon: "list" | "users", label: string) => {
    const on = view === id;
    return (
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={label}
        hitSlop={4}
        onPress={() => {
          if (on) return;
          feedback.tap();
          setView(id);
        }}
        className={`h-[26px] w-[30px] items-center justify-center rounded-full ${on ? "bg-accent" : ""}`}
      >
        <Icon name={icon} size={15} color={on ? "#ffffff" : undefined} tone="sub" weight={2.4} />
      </Pressable>
    );
  };
  return (
    <View accessibilityRole="tablist" className="h-[32px] flex-row items-center gap-[2px] rounded-full bg-chip px-[3px]">
      {item("timeline", "list", "タイムライン")}
      {item("plaza", "users", "広場")}
    </View>
  );
}

export default function FeedScreen() {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const relays = useActiveRelayCount();
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const showReplies = usePrefs((s) => s.showReplies);
  const homeView = usePrefs((s) => s.homeView);
  const globalRelay = usePrefs((s) => s.globalRelay);
  const lists = usePeopleLists();
  const followedTags = useFollowedTags();
  const joinedCommunities = useJoinedCommunities();
  // 前回見ていたフィードを覚えておく（人物リストが消えていたらフォローに戻す）
  const savedFeed = usePrefs((s) => s.lastFeed) as FeedId;
  const setSavedFeed = usePrefs((s) => s.setLastFeed);
  const listsLoaded = lists.length > 0;
  const homeFeeds = usePrefs((s) => s.homeFeeds);
  const dvmChips = useDvmChips();
  const feed: FeedId =
    (savedFeed.startsWith("dvm:") && !dvmChips.some((c) => c.id === savedFeed)) ||
    (savedFeed.startsWith("list:") && listsLoaded && !lists.some((l) => l.id === savedFeed)) ||
    (savedFeed === "tags" && followedTags.length === 0) ||
    (savedFeed === "communities" && joinedCommunities.length === 0) ||
    (savedFeed !== "follow" && !homeFeeds.includes(savedFeed))
      ? "follow"
      : savedFeed;
  const setFeed = useCallback((id: FeedId) => setSavedFeed(id), [setSavedFeed]);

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
  // ハイライトのタブは、タイムラインでは自分の一覧（HighlightsList）が読む。広場ではフォローの人を住まわせる
  const highlightsList = feed === "highlights" && homeView !== "plaza";
  const highlights = useHighlightsFeed(highlightsList);
  // 記事のフィードは、タイムラインでは自分の一覧（ArticleFeed）が読む。広場ではフォローの人を住まわせる
  const articlesList = (feed as FeedId | ArticleFeedId) === "articles" && homeView !== "plaza";
  const spec = useMemo(() => {
    if (highlightsList) return { filter: null, key: "highlights" };
    // おすすめのフィード（DVM）は自分の一覧（DvmFeedView）が読む
    if (feed.startsWith("dvm:")) return { filter: null, key: feed };
    if (articlesList) return { filter: null, key: "articles" };
    if (feed === "topic") return { filter: { kinds: [NDKKind.Text], "#t": TOPIC_TAGS }, key: "topic" };
    if (feed === "tags" && followedTags.length > 0)
      return { filter: { kinds: [NDKKind.Text, POLL_KIND], "#t": followedTags }, key: "tags", revision: hashList(followedTags) };
    if (feed === "communities" && joinedCommunities.length > 0)
      return {
        filter: { kinds: [NDKKind.Text, NDKKind.GenericReply], "#a": joinedCommunities },
        key: "communities",
        revision: hashList(joinedCommunities),
      };
    if (feed === "photos")
      return { filter: { kinds: [NDKKind.Text, PHOTO_KIND], authors: followAuthors }, key: "photos", revision: hashList(followAuthors) };
    // 動画（NIP-71）：フォローの人の動画の投稿を新しい順に
    if (feed === "videos")
      return { filter: { kinds: VIDEO_KINDS as NDKKind[], authors: followAuthors }, key: "videos", revision: hashList(followAuthors) };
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
        key: feed,
        revision: hashList(list.pubkeys),
      };
    }
    // このアプリで作ったばかりのアカウント（フォロー一覧は空）は、待たずに案内を出す
    const ready = follows.size > 0 || waited || knownEmptyContacts(me);
    return ready
      ? {
          // 写真の投稿（NIP-68）・動画の投稿（NIP-71）・ハイライトと話題のカードも並べる
          filter: { kinds: [NDKKind.Text, NDKKind.Repost, POLL_KIND, ...(MEDIA_KINDS as NDKKind[]), ...FOLLOW_CARD_KINDS], authors: followAuthors },
          // フォローが変わっても同じフィードのまま（読んでいる位置を残して取り直す）
          key: "follow",
          revision: hashList(followAuthors),
        }
      : { filter: null, key: "waiting" };
  }, [feed, highlightsList, articlesList, list, follows.size, waited, followAuthors, devMode, globalRelay, trending.ids, followedTags, joinedCommunities, me]);

  const notes = useNoteFeed(spec.filter, spec.key, "relays" in spec ? spec.relays : undefined, {
    revision: "revision" in spec ? spec.revision : undefined,
    // 届いた投稿を全部は確かめず、出すときに確かめる（verifyShown.ts）。一覧は NoteList、広場・写真・焚き火・右の列は
    // それぞれ出す分だけを useVerifiedOnly で確かめる。けむりは使う前に verified() を通している
    verifyOnShow: true,
  });
  // 写真の投稿（kind 20）も読むので、Kemuri（ストーリー）の写真が混ざる。焚き火・右の列・広場には渡さない
  const shownEvents = useMemo(() => withoutStories(notes.events), [notes.events]);
  // 広い画面の右の列（話題・よく見るタグ）に、フォローのタイムラインを渡す
  useEffect(() => {
    if (feed === "follow") useHomeDigest.setState({ events: shownEvents });
  }, [feed, shownEvents]);

  // タブの並びは、中身が変わったときだけ作り直す（一覧の新着が届くたびに、上のタブまで描き直さないように）
  const hasTags = followedTags.length > 0;
  const hasCommunities = joinedCommunities.length > 0;
  const allChips = useMemo<{ id: FeedId; label: string }[]>(
    () => [
      ...(BASE_FEEDS as { id: FeedId; label: string }[]),
      ...(hasTags ? [{ id: "tags" as const, label: "タグ" }] : []),
      ...(hasCommunities ? [{ id: "communities" as const, label: "コミュニティ" }] : []),
      ...lists.map((l) => ({ id: l.id, label: l.label })),
      ...dvmChips,
    ],
    [hasTags, hasCommunities, lists, dvmChips],
  );
  const chipsKey = allChips.map((c) => `${c.id}=${c.label}`).join("|");
  // 並びを変える画面に、いま出せるフィードを知らせる
  useEffect(() => {
    useAvailableFeeds.setState({ chips: chipsKey.split("|").map((x) => ({ id: x.split("=")[0], label: x.slice(x.indexOf("=") + 1) })) });
  }, [chipsKey]);
  const chips = useMemo(() => arrangeChips(allChips, homeFeeds), [allChips, homeFeeds]);
  const feedIndex = chips.findIndex((c) => c.id === feed);
  const prevFeed = feedIndex > 0 ? (chips[feedIndex - 1].id as FeedId) : undefined;
  const nextFeed = feedIndex >= 0 && feedIndex < chips.length - 1 ? (chips[feedIndex + 1].id as FeedId) : undefined;
  const plaza = homeView === "plaza" && !(feed === "trend" && trending.error);
  // 広場には新着をそのまま流す（タイムラインのように、読み進めているあいだ溜めておくことはしない）
  const { setFrozen } = notes;
  useEffect(() => {
    if (plaza) setFrozen(false);
  }, [plaza, setFrozen]);
  const fires = useCampfires(feed === "follow" ? shownEvents : NO_EVENTS);
  // Kemuri（ストーリー）の写真は出さない・置き換え型の動画は新しい版だけ（あるときだけ絞り込む）
  const baseOnly = feed === "japanese" ? onlyJapanese : showReplies || feed === "topic" ? undefined : noReplies;
  const mediaOnly = useMemo(
    () => ((feed === "follow" || feed === "videos") && needsMediaFilter(notes.events) ? mediaFeedFilter(notes.events) : undefined),
    [feed, notes.events],
  );
  const only = useMemo(() => joinFilters(baseOnly, mediaOnly), [baseOnly, mediaOnly]);

  // 読み進めたら空を細い帯に縮め、先頭近くに戻ったら広げる（行き来でちらつかないよう、縮める・広げる位置をずらす）
  const [compact, setCompact] = useState(false);
  // 投稿のボタンは、下へ読み進めているあいだ沈める
  const [fabHidden, fabScrolled] = useHideOnScroll();
  const onScrolled = useCallback(
    (y: number) => {
      setCompact((c) => (c ? y > 24 : y > 90));
      fabScrolled(y);
    },
    [fabScrolled],
  );
  // フィードを替えたら（新しい一覧は先頭から）、投稿のボタンをまた出す
  useEffect(() => fabScrolled(0), [feed, fabScrolled]);

  // 一覧に渡すものは、中身が変わったときだけ作り直す（新着を溜めているあいだ、ホームは 1 秒ごとに描き直される。
  // そのたびに新しいものを渡すと、上の見出し・けむりの列・焚き火まで描き直していた）
  const headerRight = useMemo(
    () => (
      <>
        <ViewToggle />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="さがす"
          hitSlop={8}
          onPress={() => router.push("/search")}
          className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip"
        >
          <Icon name="search" size={17} tone="fg" weight={2.3} />
        </Pressable>
      </>
    ),
    [],
  );
  const listHeader = useMemo(
    () =>
      feed === "follow" ? (
        <View>
          <SignerBanner />
          <Campfires fires={fires} />
        </View>
      ) : undefined,
    [feed, fires],
  );
  const noFollows = follows.size === 0;
  const emptyAction = useMemo(
    () => (feed === "follow" ? { label: "人を探す", icon: "search" as const, onPress: () => router.push("/search") } : undefined),
    [feed],
  );
  const emptySecondary = useMemo(
    () =>
      // はじめての人は、まず日本語のタイムラインを眺めて、気になる人を見つけられるように
      feed === "follow" && noFollows ? { label: "日本語のタイムラインを見る", icon: "globe" as const, onPress: () => setFeed("japanese") } : undefined,
    [feed, noFollows, setFeed],
  );

  return (
    <View className="flex-1 bg-panel">
      <HomeHeader
        compact={compact}
        lit={relays.lit}
        total={Math.max(relays.total, 1)}
        right={headerRight}
      />
      <FeedTabs tabs={chips} current={feed} onSelect={setFeed} />
      {feed === "relay" ? <RelayPicker /> : null}
      {/* 一覧を横にはらって、となりのフィードへ（広場は横にすべらせて歩くので使わない） */}
      <FeedSwipe enabled={!plaza} onPrev={prevFeed ? () => setFeed(prevFeed) : undefined} onNext={nextFeed ? () => setFeed(nextFeed) : undefined}>
      {feed === "trend" && trending.error ? (
        <View className="items-start gap-[10px] p-[16px]">
          <Txt tone="sub" className="text-[13px] leading-[21px]">
            話題の投稿を取得できませんでした。nostr.band の集計（直近 24 時間でよく反応された投稿）を使っています。
          </Txt>
          <Button icon="repost" label="もう一度" onPress={trending.reload} />
        </View>
      ) : feed.startsWith("dvm:") ? (
        <DvmFeedView pubkey={feed.slice(4)} plaza={plaza} />
      ) : plaza ? (
        <Plaza
          source={{ key: feed, label: chips.find((c) => c.id === feed)?.label ?? "フォロー", events: shownEvents, ready: notes.eose || waited }}
          emptyText={
            feed === "follow"
              ? follows.size === 0
                ? "まだ誰もフォローしていません。人をフォローすると、その人たちがここに集まります"
                : "フォロー中の人の投稿がまだありません"
              : "この広場にはまだ投稿がありません"
          }
          emptyAction={feed === "follow" ? { label: "人を探す", icon: "search", onPress: () => router.push("/search") } : undefined}
          emptySecondary={feed === "follow" ? { label: "日本語の広場を見る", icon: "globe", onPress: () => setFeed("japanese") } : undefined}
        />
      ) : feed === "highlights" ? (
        <HighlightsList feed={highlights} />
      ) : articlesList ? (
        <ArticleFeed authors={followAuthors} onScrolled={onScrolled} />
      ) : feed === "photos" ? (
        <PhotoGrid feed={notes} />
      ) : (
        <NoteList
          feed={notes}
          onScrolled={onScrolled}
          readMarkId={feed === "follow" && me ? `follow:${me}` : undefined}
          // フィードを切り替えて戻ったとき、読んでいた位置に戻す（このあいだだけ覚える）
          rememberPosition={me ? `home:${me}` : undefined}
          header={listHeader}
          only={only}
          emptyText={
            feed === "follow"
              ? follows.size === 0
                ? "まだ誰もフォローしていません。人を探してフォローすると、ここに投稿が流れます"
                : "フォロー中の人の投稿がまだありません"
              : feed === "relay"
                ? `${hostOf(globalRelay)} に投稿がないか、つながりません`
                : feed === "videos"
                  ? "フォローの人の動画の投稿がまだありません"
                  : "投稿がありません"
          }
          emptyAction={emptyAction}
          emptySecondary={emptySecondary}
        />
      )}
      </FeedSwipe>
      {/* 広場では出さない（右下の「話す」・返信の欄と重なる。広場は「広場で話す」から投稿する） */}
      {plaza ? null : <ComposeFab hidden={fabHidden} />}
    </View>
  );
}
