// ショート動画（遊び機能。初期オフ）：フォローしている人と自分の、縦の短い動画（NIP-71 の kind 22・34236 と、縦長の動画）を、
// 縦にはらって 1 本ずつ続けて見る。データは動画のフィードと同じ（useNoteFeed）。再生するのは、見えている 1 本だけ。
// 投稿を押すと、ふつうのスレッドの画面が開く
import type { NDKEvent, NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router, useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, useWindowDimensions, View, type ViewToken } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import { Icon, type IconName } from "@/components/icons/Icon";
import { ShortVideo } from "@/components/media/ShortVideo";
import { explainReadonly, toggleQuickReaction } from "@/components/note/noteMenu";
import { ScreenOverlays } from "@/components/overlay/ScreenOverlays";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { openUrl } from "@/lib/openUrl";
import { usePlay } from "@/lib/play/flags";
import { useAccount, useCanSign } from "@/nostr/account";
import { usePreloadProfiles } from "@/nostr/directory";
import { useDeleted } from "@/nostr/hidden";
import { GLOBAL_RELAYS } from "@/config/relays";
import { mediaFeedFilter, parseVideo, VIDEO_KINDS, type VideoInfo } from "@/nostr/mediaPosts";
import { useMuteFilter } from "@/nostr/mute";
import { useNoteStats, watchStats } from "@/nostr/stats";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";

type Item = { event: NDKEvent; info: VideoInfo };

const WHITE = "#ffffff";

function SideButton({ icon, label, count, color = WHITE, onPress }: { icon: IconName; label: string; count?: number; color?: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6} onPress={onPress} style={{ alignItems: "center", gap: 2 }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size={22} color={color} />
      </View>
      {count ? (
        <Txt className="text-[11.5px] font-bold" style={{ color: WHITE }} maxFontSizeMultiplier={1.2}>
          {count}
        </Txt>
      ) : null}
    </Pressable>
  );
}

const Page = memo(function Page({ item, active, height, width }: { item: Item; active: boolean; height: number; width: number }) {
  const { event, info } = item;
  const insets = useSafeAreaInsets();
  const canSign = useCanSign();
  const profile = useProfileValue(event.pubkey);
  const name = displayName(profile, event.pubkey);
  const stats = useNoteStats(event.id);
  const [failed, setFailed] = useState(false);
  const fail = useCallback(() => setFailed(true), []);
  const caption = (info.title || event.content || "").trim();
  return (
    <View style={{ width, height, backgroundColor: "#000" }} testID="short-page">
      {/* 見えていない動画は、表紙の絵だけ（再生の部品を置かない） */}
      {info.thumb ? <Image source={info.thumb} style={StyleSheet.absoluteFill} contentFit="contain" recyclingKey={info.thumb} /> : null}
      {active && !failed ? <ShortVideo url={info.url} onError={fail} /> : null}
      {failed ? (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: 24 }]}>
          <Txt className="text-center text-[13px]" style={{ color: WHITE }}>
            {t("動画を再生できませんでした")}
          </Txt>
          <Pressable accessibilityRole="link" accessibilityLabel={t("動画をブラウザで開く")} onPress={() => openUrl(info.url)} className="rounded-full bg-accent px-[14px] py-[7px]">
            <Txt tone="panel" className="text-[12.5px] font-bold">
              {t("ブラウザで開く")}
            </Txt>
          </Pressable>
        </View>
      ) : null}
      {/* 右：いいね・返信・投稿を開く */}
      <View style={{ position: "absolute", right: 12, bottom: insets.bottom + 96, gap: 16 }}>
        <SideButton
          icon={stats.likedByMe ? "heart-filled" : "heart"}
          color={stats.likedByMe ? "#ff5268" : WHITE}
          count={stats.likes}
          label={stats.likedByMe ? t("いいね {n}件、いいね済み", { n: stats.likes }) : t("いいね {n}件", { n: stats.likes })}
          onPress={canSign ? () => toggleQuickReaction(event) : explainReadonly}
        />
        <SideButton
          icon="reply"
          count={stats.replies}
          label={t("返信 {n}件。返信する", { n: stats.replies })}
          onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: event.id } }) : explainReadonly}
        />
        <SideButton icon="external" label={t("投稿を開く")} onPress={() => router.push(`/thread/${event.id}`)} />
      </View>
      {/* 下：だれの・どんな動画か */}
      <View style={{ position: "absolute", left: 12, right: 76, bottom: insets.bottom + 20, gap: 6 }}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t("{name} のプロフィール", { name })}
          onPress={() => router.push(`/user/${event.pubkey}`)}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start" }}
        >
          <Avatar pubkey={event.pubkey} size={34} />
          <Txt round className="shrink text-[14.5px]" style={{ color: WHITE }} numberOfLines={1}>
            {name}
          </Txt>
        </Pressable>
        {caption ? (
          <Txt className="text-[13.5px] leading-[19px]" style={{ color: WHITE }} numberOfLines={3}>
            {caption.slice(0, 280)}
          </Txt>
        ) : null}
      </View>
    </View>
  );
});

/** 「みんな」の動画を読むリレー：世界の大きなリレーと、縦の短い動画の多い divine.video のリレー */
const SHORTS_RELAYS = [...GLOBAL_RELAYS, "wss://relay.divine.video"];

export default function ShortsScreen() {
  const on = usePlay("shorts");
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const focused = useIsFocused();
  const authors = useMemo(() => [...new Set([...follows, ...(me ? [me] : [])])].sort(), [follows, me]);
  // フォローの人だけか、みんな（世界の大きなリレーと、縦の短い動画の多い divine.video のリレー）か
  const [source, setSource] = useState<"follow" | "all">("follow");
  const all = source === "all";
  const feed = useNoteFeed(
    !on ? null : all ? { kinds: VIDEO_KINDS as NDKKind[] } : authors.length > 0 ? { kinds: VIDEO_KINDS as NDKKind[], authors } : null,
    all ? "shorts:all" : "shorts",
    all ? SHORTS_RELAYS : undefined,
    { verifyOnShow: true, revision: all ? "all" : String(authors.length) },
  );
  // 行（NoteRow）を通らずに、人の名前と一緒に出すので、署名を確かめたものだけ
  const verified = useVerifiedOnly(feed.events);
  const notMuted = useMuteFilter();
  const deleted = useDeleted((s) => s.ids);
  const items = useMemo(() => {
    const fresh = mediaFeedFilter(verified);
    const out: Item[] = [];
    for (const event of verified) {
      if (!fresh(event) || !notMuted(event) || deleted[event.id]) continue;
      // 知らない人の動画（みんな）は、閲覧注意のものを出さない（押す前に再生がはじまるため）
      if (all && event.tags.some((tag) => tag[0] === "content-warning")) continue;
      const info = parseVideo(event);
      if (info?.short) out.push({ event, info });
    }
    return out;
  }, [verified, notMuted, deleted, all]);

  // 上げた人の名前・アイコンを、まとめて読んでおく（フォローの人でも、開いてすぐは手元にないことがある）
  const people = useMemo(() => [...new Set(items.map((i) => i.event.pubkey))], [items]);
  usePreloadProfiles(people);

  const [index, setIndex] = useState(0);
  // FlatList は、この関数を途中で替えると怒るので、同じ関数のまま渡す
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems.find((v) => v.isViewable && typeof v.index === "number");
    if (first && typeof first.index === "number") setIndex(first.index);
  });
  // 反応の数は、見えている動画と前後の分だけ聞く（フィードには全部を聞かせない）
  const windowPosts = useMemo(() => items.slice(Math.max(0, index - 1), index + 3).map((i) => i.event), [items, index]);
  const windowIds = useMemo(() => windowPosts.map((e) => e.id), [windowPosts]);
  const { statsByView } = feed;
  useEffect(() => statsByView(() => windowIds), [statsByView, windowIds]);
  useEffect(() => {
    if (windowPosts.length > 0) watchStats(windowPosts, me ?? null);
  }, [windowPosts, me]);

  const renderItem = useCallback(
    ({ item, index: i }: { item: Item; index: number }) => <Page item={item} active={focused && i === index} height={height} width={width} />,
    [focused, index, height, width],
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      {focused ? <StatusBar style="light" /> : null}
      {!on ? (
        <Notice title={t("ショート動画はいまは使えません")} />
      ) : items.length === 0 ? (
        <Notice
          title={feed.eose || (!all && authors.length === 0) ? t("縦の短い動画がまだありません") : t("読み込んでいます…")}
          body={feed.eose || (!all && authors.length === 0) ? (all ? t("しばらくしてから、もう一度開いてください") : t("フォローしている人が縦の短い動画（NIP-71）を上げると、ここに並びます")) : ""}
          action={!all ? { label: t("みんなの動画を見る"), onPress: () => setSource("all") } : undefined}
        />
      ) : (
        <FlatList
          key={source}
          data={items}
          keyExtractor={(i) => i.event.id}
          renderItem={renderItem}
          pagingEnabled
          showsVerticalScrollIndicator={false}
          scrollsToTop={false}
          getItemLayout={(_, i) => ({ length: height, offset: height * i, index: i })}
          onViewableItemsChanged={onViewable}
          viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
          onEndReached={() => feed.loadMore()}
          onEndReachedThreshold={1.5}
          windowSize={3}
          initialNumToRender={2}
          maxToRenderPerBatch={2}
          accessibilityLabel={t("ショート動画。縦にはらうと次の動画")}
        />
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("ショート動画を閉じる")}
        hitSlop={8}
        onPress={goBack}
        style={{ position: "absolute", top: insets.top + 10, left: 12, width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" }}
      >
        <Icon name="close" size={20} color={WHITE} />
      </Pressable>
      {on ? (
        <View style={{ position: "absolute", top: insets.top + 12, alignSelf: "center", flexDirection: "row", gap: 4, padding: 3, borderRadius: 18, backgroundColor: "rgba(0,0,0,0.45)" }}>
          {(["follow", "all"] as const).map((s) => (
            <Pressable
              key={s}
              accessibilityRole="tab"
              accessibilityState={{ selected: source === s }}
              accessibilityLabel={s === "follow" ? t("フォローの人の動画") : t("みんなの動画")}
              onPress={() => {
                setIndex(0);
                setSource(s);
              }}
              style={{ height: 30, paddingHorizontal: 14, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: source === s ? WHITE : "transparent" }}
            >
              <Txt maxFontSizeMultiplier={1} className="text-[13px] font-bold" style={{ color: source === s ? "#000" : WHITE }}>
                {s === "follow" ? t("フォロー") : t("みんな")}
              </Txt>
            </Pressable>
          ))}
        </View>
      ) : null}
      {items.length > 0 ? (
        <View style={{ position: "absolute", top: insets.top + 20, right: 14 }} pointerEvents="none">
          <Txt maxFontSizeMultiplier={1} className="text-[12px] font-bold" style={{ color: WHITE, opacity: 0.8 }} testID="shorts-position">
            {`${Math.min(index + 1, items.length)} / ${items.length}`}
          </Txt>
        </View>
      ) : null}
      <ScreenOverlays />
    </View>
  );
}

function Notice({ title, body, action }: { title: string; body?: string; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 28 }}>
      <Txt round className="text-center text-[16px]" style={{ color: WHITE }}>
        {title}
      </Txt>
      {body ? (
        <Txt className="text-center text-[13px] leading-[20px]" style={{ color: WHITE, opacity: 0.75 }}>
          {body}
        </Txt>
      ) : null}
      {action ? (
        <Pressable accessibilityRole="button" onPress={action.onPress} style={{ marginTop: 8, height: 40, paddingHorizontal: 18, borderRadius: 20, backgroundColor: WHITE, alignItems: "center", justifyContent: "center" }}>
          <Txt className="text-[14px] font-bold" style={{ color: "#000" }}>
            {action.label}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}
