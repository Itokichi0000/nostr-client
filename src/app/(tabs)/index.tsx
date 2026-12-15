import { useTipDone } from "@/lib/beginnerTips";
import { countRender } from "@/nostr/diagnostics";
import { getReplyTag, NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { ComposeFab, useHideOnScroll } from "@/components/ComposeFab";
import { RoundIconButton } from "@/components/RoundIconButton";
import { Campfires, useCampfires } from "@/components/home/Campfires";
import {
  arrangeChips,
  BASE_FEEDS,
  effectiveHomeFeeds,
  feedLabel,
  isTagFeed,
  LANG_FEEDS,
  NEWCOMER_TAGS,
  tagChips,
  tagOfFeed,
  useAvailableFeeds,
} from "@/components/home/feedChips";
import { FeedSwipe } from "@/components/home/FeedSwipe";
import { FeedTabs } from "@/components/home/FeedTabs";
import { HighlightsList, useHighlightsFeed, usePopularFeed } from "@/components/home/HighlightsList";
import { ForYouList, useForYouFeed } from "@/components/home/ForYouFeed";
import { ArticleFeed } from "@/components/article/ArticleFeed";
import { PhotoGrid } from "@/components/home/PhotoGrid";
import { HomeHeader } from "@/components/home/HomeHeader";
import { useHomeDigest } from "@/components/home/homeDigest";
import { SignerBanner } from "@/components/account/SignerBanner";
import { StarterPeople } from "@/components/home/StarterPeople";
import { HelloCard } from "@/components/beginner/BeginnerCards";
import { ModeHost } from "@/components/modes/ModeHost";
import { OnThisDayCard } from "@/components/scene2/OnThisDayCard";
import { NoteList } from "@/components/NoteList";
import { Plaza } from "@/components/plaza/Plaza";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { JAPANESE_TEXT, TOPIC_TAGS } from "@/config/feeds";
import { DEV_RELAY_URL, GLOBAL_RELAYS, JAPANESE_RELAYS } from "@/config/relays";
import { t, useLang } from "@/i18n";
import { hashList } from "@/lib/format";
import { detectLang, type PostLang } from "@/lib/langDetect";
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
// 深夜タイムライン（遊び機能 midnightTL）
import { MIDNIGHT_FEED, MidnightClosed, useMidnight } from "@/components/live/MidnightFeed";

import { joinFilters, MEDIA_KINDS, mediaFeedFilter, needsMediaFilter, VIDEO_KINDS, withoutStories } from "@/nostr/mediaPosts";

type FeedId =
  | "follow"
  | "foryou"
  | "highlights"
  | "topic"
  | "japanese"
  | "english"
  | "global"
  | "popular"
  | "newcomers"
  | "plaza"
  | "relay"
  | "trend"
  | "tags"
  | "communities"
  | "photos"
  | "videos"
  | "midnight"
  | `list:${string}`
  | `dvm:${string}`
  | `lang:${string}`
  | `tag:${string}`;
// Amethyst・記事と予定：長い記事（NIP-23）のフィード
type ArticleFeedId = "articles";
/** フォローのタイムラインにカードで出すもの：ハイライト（NIP-84 kind 9802）・話題（NIP-7D kind 11） */
const FOLLOW_CARD_KINDS = [9802 as NDKKind, 11 as NDKKind];

/** 投票（NIP-88 kind 1068）。タイムラインに投稿と並べて出す */
const POLL_KIND = 1068 as NDKKind;
/** 写真の投稿（NIP-68 kind 20） */
const PHOTO_KIND = 20 as NDKKind;

/** 言葉ごとのフィードで 1 回に取る数（言葉で絞ると多くを捨てるので、ふだんより多く取る） */
const LANG_FEED_LIMIT = 120;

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
      setError(t("wss:// から始まる URL を入力してください"));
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
        keyboardShouldPersistTaps="handled"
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
        <Button size="sm" icon="plus" label={t("追加")} onPress={() => setAdding((a) => !a)} />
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
            accessibilityLabel={t("リレーの URL")}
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
/** 推しはかった言葉（同じ投稿を何度も数えない） */
const langMemo = new WeakMap<NDKEvent, PostLang | null>();
const langOf = (e: NDKEvent): PostLang | null => {
  if (langMemo.has(e)) return langMemo.get(e) ?? null;
  const lang = detectLang(e.content, e.tags);
  langMemo.set(e, lang);
  return lang;
};
/** その言葉の投稿だけを出す（言葉ごとに 1 つだけ作る） */
const langFilters = new Map<PostLang, (e: NDKEvent) => boolean>();
const onlyLang = (lang: PostLang) => {
  let f = langFilters.get(lang);
  if (!f) {
    f = (e: NDKEvent) => langOf(e) === lang;
    langFilters.set(lang, f);
  }
  return f;
};
/** 返信を出さない設定のとき、ほかの人への返信を隠す（自分の連投＝自分への返信は残す） */
const noReplies = (e: NDKEvent) => {
  if (e.kind !== NDKKind.Text || !getReplyTag(e)) return true;
  const to = e.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]);
  return to.length === 0 || to.every((p) => p === e.pubkey);
};

/** フォローをもとに選ぶフィード（フォロー 0 人のあいだは出さない） */
const FOLLOW_BASED_FEEDS = new Set(["foryou", "highlights"]);

export default function FeedScreen() {
  countRender("FeedScreen");
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const showReplies = usePrefs((s) => s.showReplies);
  const plazaSource = usePrefs((s) => s.plazaSource);
  const globalRelay = usePrefs((s) => s.globalRelay);
  const lists = usePeopleLists();
  const followedTags = useFollowedTags();
  const joinedCommunities = useJoinedCommunities();
  // 前回見ていたフィードを覚えておく（人物リストが消えていたらフォローに戻す）
  const savedFeed = usePrefs((s) => s.lastFeed) as FeedId;
  const setSavedFeed = usePrefs((s) => s.setLastFeed);
  const listsLoaded = lists.length > 0;
  const lang = useLang();
  const savedHomeFeeds = usePrefs((s) => s.homeFeeds);
  // 英語の画面で、はじめの並びのままなら「日本語」の代わりに「English」を出す
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 言葉が変わったら並びも変わる（effectiveHomeFeeds が言葉を読む）
  const savedOrder = useMemo(() => effectiveHomeFeeds(savedHomeFeeds), [savedHomeFeeds, lang]);
  // フォロー一覧が届くのを少し待つ。誰もフォローしていなければ自分の投稿だけを出す
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setWaited(true), 6000);
    return () => clearTimeout(id);
  }, []);
  // まだ誰もフォローしていないあいだは、フォローをもとにするタブ（おすすめ・ハイライト）は中身がないので出さない
  // このアプリで作ったばかりのアカウント（印は作ったときに付く）は、フォロー一覧を待たずに決める
  const createdHere = useTipDone(me, "newAccount") && !!me;
  const noFollowYet = follows.size === 0 && (waited || createdHere || knownEmptyContacts(me));
  const homeFeeds = useMemo(
    () => (noFollowYet ? savedOrder.filter((id) => !FOLLOW_BASED_FEEDS.has(id)) : savedOrder),
    [savedOrder, noFollowYet],
  );
  const appRelays = usePrefs((s) => s.relays);
  const dvmChips = useDvmChips();
  // 深夜タイムライン（遊び機能 midnightTL）：オンのあいだは、並びに足していなくても選べる
  const midnight = useMidnight();
  const feed: FeedId =
    (savedFeed.startsWith("dvm:") && !dvmChips.some((c) => c.id === savedFeed)) ||
    (savedFeed.startsWith("list:") && listsLoaded && !lists.some((l) => l.id === savedFeed)) ||
    (savedFeed === "tags" && followedTags.length === 0) ||
    (savedFeed === "communities" && joinedCommunities.length === 0) ||
    (savedFeed !== "follow" && !homeFeeds.includes(savedFeed) && !(savedFeed === MIDNIGHT_FEED && midnight.on))
      ? "follow"
      : savedFeed;
  const setFeed = useCallback((id: FeedId) => setSavedFeed(id), [setSavedFeed]);


  const followAuthors = useMemo(() => {
    const set = new Set(follows);
    if (me) set.add(me);
    return [...set].sort();
  }, [follows, me]);

  const list = lists.find((l) => l.id === feed);
  const trending = useTrendingIds(feed === "trend");
  // ハイライトのタブは自分の一覧（HighlightsList）が読む
  const highlightsList = feed === "highlights";
  const highlights = useHighlightsFeed(highlightsList);
  // 人気のタブ：大きなリレーの最近の投稿を、反応の多い順に（ハイライトと同じ並べ方）
  const popular = usePopularFeed(feed === "popular", devMode ? [DEV_RELAY_URL] : GLOBAL_RELAYS);
  // あなたへのおすすめ：フォローのフォローと世界のリレーから集め、端末の中だけで点数を付けて並べる（ほかのタブにいるあいだは読まない）
  const forYou = useForYouFeed(feed === "foryou");
  // 記事のフィードは自分の一覧（ArticleFeed）が読む
  const articlesList = (feed as FeedId | ArticleFeedId) === "articles";
  // 言葉ごとのフィード（English・中文など）
  const feedLang: PostLang | undefined = LANG_FEEDS[feed];
  // 広場のタブ：フォローの人か、日本語のリレーの人を住まわせる（広場の上の切り替えで変える）
  const plaza = feed === "plaza";
  const plazaJapanese = plaza && plazaSource === "japanese";
  const midnightSince = midnight.open ? midnight.since : 0;
  const spec = useMemo(() => {
    // 深夜：フォローの人と自分の、その日の 0 時からの投稿（深夜のあいだだけ）
    if (feed === MIDNIGHT_FEED)
      return midnightSince
        ? { filter: { kinds: [NDKKind.Text], authors: followAuthors, since: midnightSince }, key: `midnight:${midnightSince}`, revision: hashList(followAuthors) }
        : { filter: null, key: "midnight:closed" };
    if (highlightsList) return { filter: null, key: "highlights" };
    // おすすめは自分の一覧（useForYouFeed）が読む
    if (feed === "foryou") return { filter: null, key: "foryou" };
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
    if (feed === "japanese" || plazaJapanese) {
      return {
        filter: { kinds: [NDKKind.Text] },
        // 広場と同じ読み方なので、同じフィードにする（タブを切り替えるたびに、同じ投稿を取り直さない）
        key: "japanese",
        relays: devMode ? [DEV_RELAY_URL] : JAPANESE_RELAYS,
      };
    }
    if (feedLang) {
      return {
        filter: { kinds: [NDKKind.Text] },
        key: feed,
        relays: devMode ? [DEV_RELAY_URL] : GLOBAL_RELAYS,
        limit: LANG_FEED_LIMIT,
      };
    }
    if (feed === "global") return { filter: { kinds: [NDKKind.Text] }, key: "global", relays: devMode ? [DEV_RELAY_URL] : GLOBAL_RELAYS };
    if (feed === "newcomers") {
      return {
        filter: { kinds: [NDKKind.Text], "#t": NEWCOMER_TAGS },
        key: "newcomers",
        relays: devMode ? [DEV_RELAY_URL] : [...new Set([...appRelays, ...GLOBAL_RELAYS])],
      };
    }
    // 人気のタブは自分の一覧（HighlightsList）が読む
    if (feed === "popular") return { filter: null, key: "popular" };
    if (isTagFeed(feed)) {
      const tag = tagOfFeed(feed);
      // t タグは小文字で付けるのが決まりだが、そのまま付けるクライアントもあるので両方で探す
      const tags = [...new Set([tag, tag.toLowerCase()])];
      return { filter: { kinds: [NDKKind.Text, POLL_KIND], "#t": tags }, key: `hometag:${tag.toLowerCase()}` };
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
          // 広場（フォロー）とも同じフィード（タブを切り替えるたびに、全員の書き込みリレーへ聞き直さない）
          key: "follow",
          revision: hashList(followAuthors),
        }
      : { filter: null, key: "waiting" };
  }, [midnightSince, feed, highlightsList, articlesList, plazaJapanese, feedLang, appRelays, list, follows.size, waited, followAuthors, devMode, globalRelay, trending.ids, followedTags, joinedCommunities, me]);

  const notes = useNoteFeed(spec.filter, spec.key, "relays" in spec ? spec.relays : undefined, {
    revision: "revision" in spec ? spec.revision : undefined,
    limit: "limit" in spec ? spec.limit : undefined,
    // 届いた投稿を全部は確かめず、出すときに確かめる（verifyShown.ts）。一覧は NoteList、広場・写真・焚き火・右の列は
    // それぞれ出す分だけを useVerifiedOnly で確かめる。けむりは使う前に verified() を通している
    verifyOnShow: true,
  });
  // 写真の投稿（kind 20）も読むので、Kemuri（ストーリー）の写真が混ざる。焚き火・右の列・広場には渡さない
  const shownEvents = useMemo(() => withoutStories(notes.events), [notes.events]);
  // 日本語の広場には、日本語の投稿だけを住まわせる（日本語のタイムラインと同じ）
  const plazaEvents = useMemo(() => (plazaJapanese ? shownEvents.filter(onlyJapanese) : shownEvents), [plazaJapanese, shownEvents]);
  // 広い画面の右の列（話題・よく見るタグ）に、フォローのタイムラインを渡す
  useEffect(() => {
    if (feed === "follow") useHomeDigest.setState({ events: shownEvents });
  }, [feed, shownEvents]);

  // タブの並びは、中身が変わったときだけ作り直す（一覧の新着が届くたびに、上のタブまで描き直さないように）
  const hasTags = followedTags.length > 0;
  const midnightOn = midnight.on;
  const hasCommunities = joinedCommunities.length > 0;
  const tagFeedsKey = homeFeeds.filter(isTagFeed).join("|");
  const allChips = useMemo<{ id: FeedId; label: string }[]>(
    () =>
      // 名前は画面の言葉にしてから渡す（言葉の名前・タグ・人が付けた名前はそのまま）
      [
        ...BASE_FEEDS,
        ...(hasTags ? [{ id: "tags", label: "タグ" }] : []), // i18n-ignore（feedLabel で訳す）
        ...(hasCommunities ? [{ id: "communities", label: "コミュニティ" }] : []), // i18n-ignore
        ...tagChips(tagFeedsKey ? tagFeedsKey.split("|") : []),
        ...lists.map((l) => ({ id: l.id, label: l.label })),
        ...dvmChips,
        ...(midnightOn ? [{ id: MIDNIGHT_FEED, label: "深夜" }] : []), // i18n-ignore（feedLabel で訳す）
      ].map((c) => ({ id: c.id as FeedId, label: feedLabel(c) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 言葉が変わったら名前も変わる
    [hasTags, hasCommunities, tagFeedsKey, lists, dvmChips, lang, midnightOn],
  );
  const chipsKey = allChips.map((c) => `${c.id}=${c.label}`).join("|");
  // 並びを変える画面に、いま出せるフィードを知らせる
  useEffect(() => {
    useAvailableFeeds.setState({ chips: chipsKey.split("|").map((x) => ({ id: x.split("=")[0], label: x.slice(x.indexOf("=") + 1) })) });
  }, [chipsKey]);
  // 深夜のフィードは、オンのあいだ並びのいちばん後ろに出す（自分で並べたときはその位置）
  const chips = useMemo(
    () => arrangeChips(allChips, midnightOn && !homeFeeds.includes(MIDNIGHT_FEED) ? [...homeFeeds, MIDNIGHT_FEED] : homeFeeds),
    [allChips, homeFeeds, midnightOn],
  );
  const feedIndex = chips.findIndex((c) => c.id === feed);
  const prevFeed = feedIndex > 0 ? (chips[feedIndex - 1].id as FeedId) : undefined;
  const nextFeed = feedIndex >= 0 && feedIndex < chips.length - 1 ? (chips[feedIndex + 1].id as FeedId) : undefined;
  // 広場には新着をそのまま流す（タイムラインのように、読み進めているあいだ溜めておくことはしない）
  // 広場のあいだは、ほかの画面・タブを開いたら止める（タイムラインは NoteList が止める）。止めないと、見ていないあいだも
  // 新着を描き直し、届くたびに反応の数を聞きに行っていた（2026-11-03）
  const { setFrozen } = notes;
  useFocusEffect(
    useCallback(() => {
      if (!plaza) return;
      setFrozen(false);
      return () => setFrozen(true);
    }, [plaza, setFrozen]),
  );
  const fires = useCampfires(feed === "follow" ? shownEvents : NO_EVENTS);
  // Kemuri（ストーリー）の写真は出さない・置き換え型の動画は新しい版だけ（あるときだけ絞り込む）
  const baseOnly = feed === "japanese" ? onlyJapanese : feedLang ? onlyLang(feedLang) : showReplies || feed === "topic" ? undefined : noReplies;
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
  // Kemuri の列も広げる（位置を覚えている一覧は、戻した位置の知らせでまたたたむ。
  // 位置を知らせない一覧で、前のタブのたたみ方が残らないように）
  const [compactFeed, setCompactFeed] = useState(feed);
  if (compactFeed !== feed) {
    setCompactFeed(feed);
    setCompact(false);
  }

  // 一覧に渡すものは、中身が変わったときだけ作り直す（新着を溜めているあいだ、ホームは 1 秒ごとに描き直される。
  // そのたびに新しいものを渡すと、上の見出し・けむりの列・焚き火まで描き直していた）
  const headerRight = useMemo(
    () => (
      <>
        <RoundIconButton icon="search" size={30} label={t("さがす")} onPress={() => router.push("/search")} />
      </>
    ),
    [],
  );
  // まだ誰もフォローしていないとわかったら（読み込み待ちで出さない）、最近よく書いている人をまとめてフォローできるように
  const starter = noFollowYet;
  const listHeader = useMemo(
    () =>
      feed === "follow" ? (
        <View>
          <SignerBanner />
          {starter ? <StarterPeople /> : null}
          <HelloCard />
          {/* 遊び機能（初期オン）：1 年前・2 年前…の今日の自分の投稿 */}
          <OnThisDayCard />
          <Campfires fires={fires} />
        </View>
      ) : undefined,
    [feed, fires, starter],
  );
  const noFollows = follows.size === 0;
  // はじめての人（フォロー 0 人）は、まず日本語のタイムラインを眺めて、気になる人を見つけられるように（すぐ結果の出るほうを主のボタンに）。
  // 英語の画面では English のタイムラインを。フォローがいる人は「人を探す」だけ
  const emptyAction = useMemo(
    () =>
      feed !== "follow"
        ? undefined
        : !noFollows
          ? { label: t("人を探す"), icon: "search" as const, onPress: () => router.push("/search") }
          : lang === "en"
            ? { label: t("英語のタイムラインを見る"), icon: "globe" as const, onPress: () => setFeed("english") }
            : { label: t("日本語のタイムラインを見る"), icon: "globe" as const, onPress: () => setFeed("japanese") },
    [feed, noFollows, setFeed, lang],
  );
  const emptySecondary = useMemo(
    () => (feed === "follow" && noFollows ? { label: t("人を探す"), icon: "search" as const, onPress: () => router.push("/search") } : undefined),
    [feed, noFollows],
  );

  return (
    <View className="flex-1 bg-panel">
      <HomeHeader compact={compact} right={headerRight} />
      <FeedTabs tabs={chips} current={feed} onSelect={setFeed} />
      {feed === "relay" ? <RelayPicker /> : null}
      {/* 一覧を横にはらって、となりのフィードへ（広場は横にすべらせて歩くので使わない） */}
      <FeedSwipe motionKey={feed} enabled={!plaza} onPrev={prevFeed ? () => setFeed(prevFeed) : undefined} onNext={nextFeed ? () => setFeed(nextFeed) : undefined}>
      {feed === "trend" && trending.error ? (
        <View className="items-start gap-[10px] p-[16px]">
          <Txt tone="sub" className="text-[13px] leading-[21px]">
            {t("話題の投稿を取得できませんでした。nostr.band の集計（直近 24 時間でよく反応された投稿）を使っています。")}
          </Txt>
          <Button icon="repost" label={t("もう一度")} onPress={trending.reload} />
        </View>
      ) : feed.startsWith("dvm:") ? (
        <DvmFeedView pubkey={feed.slice(4)} />
      ) : plaza ? (
        // フォロー・日本語を切り替えたら、広場を作り直す（顔ぶれ・既読の印・カメラは広場ごと）
        <Plaza
          key={plazaJapanese ? "japanese" : "follow"}
          source={{
            key: spec.key,
            kind: plazaJapanese ? "japanese" : "follow",
            label: plazaJapanese ? "日本語" : lang === "en" ? t("フォロー中") : "フォロー", // i18n-ignore（言葉の名前はそのまま。フォローは英語では Following）
            events: plazaEvents,
            ready: notes.eose || waited,
            statsByView: notes.statsByView,
          }}
          emptyText={
            plazaJapanese
              ? t("日本語のリレーに、まだ投稿が届いていません")
              : follows.size === 0
                ? t("まだ誰もフォローしていません。人をフォローすると、その人たちがここに集まります")
                : t("フォロー中の人の投稿がまだありません")
          }
          emptyAction={plazaJapanese ? undefined : { label: t("人を探す"), icon: "search", onPress: () => router.push("/search") }}
          emptySecondary={plazaJapanese ? undefined : { label: t("日本語の広場を見る"), icon: "globe", onPress: () => usePrefs.getState().setPlazaSource("japanese") }}
        />
      ) : feed === MIDNIGHT_FEED && !midnight.open ? (
        <MidnightClosed opensIn={midnight.opensIn} off={!midnight.on} />
      ) : feed === "foryou" ? (
        <ForYouList feed={forYou} onScrolled={onScrolled} rememberPosition={me ? `home:${me}` : undefined} />
      ) : feed === "highlights" ? (
        <HighlightsList feed={highlights} onScrolled={onScrolled} />
      ) : feed === "popular" ? (
        <HighlightsList feed={popular} mode="popular" onScrolled={onScrolled} />
      ) : articlesList ? (
        <ArticleFeed authors={followAuthors} onScrolled={onScrolled} />
      ) : feed === "photos" ? (
        <PhotoGrid feed={notes} />
      ) : (
        // 表示モード（遊び機能でオンにしたものがあれば、ここで見た目を選べる。なければタイムラインをそのまま描く）
        <ModeHost feed={notes} feedId={feed}>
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
                ? // 改行のあとは、空の画面の補足として小さく出る（EmptyState）
                  `${t("まだ誰もフォローしていません")}\n${t("気になる人をフォローすると、ここに投稿が流れます")}`
                : t("フォロー中の人の投稿がまだありません")
              : feed === "relay"
                ? t("{relay} に投稿がないか、つながりません", { relay: hostOf(globalRelay) })
                : feed === "videos"
                  ? t("フォローの人の動画の投稿がまだありません")
                  : feedLang
                    ? t("この言葉の投稿が見つかりませんでした")
                    : feed === "newcomers"
                      ? t("はじめましての投稿が見つかりませんでした")
                      : feed === MIDNIGHT_FEED
                        ? t("今夜はまだだれも投稿していません")
                        : t("投稿がありません")
          }
          emptyAction={emptyAction}
          emptySecondary={emptySecondary}
        />
        </ModeHost>
      )}
      </FeedSwipe>
      {/* 広場では出さない（右下の「話す」・返信の欄と重なる。広場は「広場で話す」から投稿する） */}
      {plaza ? null : <ComposeFab hidden={fabHidden} />}
    </View>
  );
}
