import { NDKKind, getReplyTag, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { useNow } from "@/lib/clock";
import { parseContent } from "@/lib/content";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber, npubOf, shortLink } from "@/lib/format";
import { isHttpUrl, openUrl } from "@/lib/openUrl";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { useSvgId } from "@/lib/svgId";
import { useAccount } from "@/nostr/account";
import { fetchStatus, useStatus } from "@/nostr/status";
import { useFetchEvent } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { useStatsStore } from "@/nostr/stats";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";
import { useMuteState } from "@/nostr/mute";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar } from "./Avatar";
import { Diary } from "./Diary";
import { Loading } from "./Cursor";
import { Icon } from "./icons/Icon";
import { ImageViewer, type Img } from "./note/Gallery";
import { NoteContent, QuoteCard } from "./note/NoteContent";
import { ReactionGlyph } from "./note/NoteRow";
import { skyAt } from "./SkyHeader";
import { NoteList } from "./NoteList";
import { toast } from "./overlay/Toast";
import { Txt } from "./Txt";
import { ProfileBadges } from "./ProfileBadges";
import { ListGuard } from "@/components/ListGuard";

/** NIP-05 の確認結果（同じ組み合わせは 1 回だけ確かめる） */
const nip05Results = new Map<string, boolean | null>();

function useNip05(pubkey: string, nip05: string | undefined): boolean | null | undefined {
  const key = `${pubkey}:${nip05}`;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!nip05 || nip05Results.has(key)) return;
    let alive = true;
    ndk
      .getUser({ pubkey })
      .validateNip05(nip05)
      .catch(() => null)
      .then((ok) => {
        nip05Results.set(key, ok);
        if (alive) setTick((t) => t + 1);
      });
    return () => {
      alive = false;
    };
  }, [key, nip05, pubkey]);
  return nip05 ? nip05Results.get(key) : undefined;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function InfoRow({ icon, text, onPress }: { icon: "globe" | "zap"; text: string; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole={onPress ? "link" : undefined}
      disabled={!onPress}
      onPress={onPress}
      className="flex-row items-center gap-[6px]"
    >
      <Icon name={icon} size={16} tone="sub" />
      <Txt tone={onPress ? "accent" : "sub"} className="shrink text-[12px]" numberOfLines={1}>
        {text}
      </Txt>
    </Pressable>
  );
}

type Tab = "notes" | "all" | "media" | "diary";
const TABS: { id: Tab; label: string }[] = [
  { id: "notes", label: "投稿" },
  { id: "all", label: "返信も" },
  { id: "media", label: "画像" },
  { id: "diary", label: "日記" },
];

const isRepost = (e: NDKEvent) => e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost;
/** 「投稿」タブ：返信を除く（リポストは出す） */
const notReply = (e: NDKEvent) => isRepost(e) || !getReplyTag(e);

/** その人の丘とけむり（のろし台）。バナー画像がなければ空と丘を描き、今週の投稿が多いほどけむりが高い */
function ProfileSky({ banner, weekly, onPress }: { banner?: string; weekly: number; onPress: () => void }) {
  const { colors } = useTheme();
  const now = useNow();
  const sky = useMemo(() => skyAt(new Date(now * 1000)), [now]);
  const puffs = Math.min(8, Math.ceil(weekly / 3));
  const gid = useSvgId("psky");
  return (
    <Pressable
      accessibilityRole={banner ? "imagebutton" : undefined}
      accessibilityLabel={banner ? "バナー画像を拡大" : `今週 ${weekly} 件の投稿`}
      disabled={!banner}
      onPress={onPress}
      style={{ height: 150 }}
      className="overflow-hidden bg-chip"
    >
      {banner ? (
        <Image source={banner} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={0} />
      ) : (
        <Svg width="100%" height={150} viewBox="0 0 390 150" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              {sky.stops.map((c, i) => (
                <Stop key={c} offset={i / (sky.stops.length - 1)} stopColor={c} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={390} height={150} fill={`url(#${gid})`} />
          {Array.from({ length: puffs }, (_, i) => (
            <Circle key={i} cx={262 + Math.sin(i * 1.3) * 6} cy={100 - i * 12} r={4 + i * 1.4} fill="#f6efff" opacity={0.85 - i * 0.08} />
          ))}
          <Path d="M0 128 Q120 96 262 108 Q330 114 390 98 V150 H0Z" fill={sky.mid} />
          <Path d="M262 98 C269 106 269 113 262 117 C255 113 255 106 262 98Z" fill="#ff8a3d" />
          <Path d="M262 107 C265 110 265 113 262 116 C259 113 259 110 262 107Z" fill="#ffd166" />
          <Path d="M0 142 Q160 130 390 144 V150 H0Z" fill={colors.panel} />
        </Svg>
      )}
      <View className="absolute right-[12px] top-[10px] flex-row items-center gap-[4px] rounded-full px-[10px] py-[4px]" style={{ backgroundColor: "rgba(0,0,0,0.3)" }}>
        <Icon name="flame" size={12} tone="accent" />
        <Txt className="text-[11.5px] font-bold" style={{ color: "#fff" }}>
          今週のけむり {weekly} 投稿
        </Txt>
      </View>
    </Pressable>
  );
}

/** よくもらうリアクション（読み込んだ投稿の分を数える） */
function TopReactions({ ids }: { ids: string[] }) {
  const byId = useStatsStore((s) => s.byId);
  const top = useMemo(() => {
    const count: Record<string, number> = {};
    const urls: Record<string, string> = {};
    for (const id of ids) {
      const st = byId[id];
      if (!st) continue;
      for (const [label, n] of Object.entries(st.emojis)) count[label] = (count[label] ?? 0) + n;
      Object.assign(urls, st.emojiUrls);
    }
    return Object.entries(count)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([label, n]) => ({ label, n, url: urls[label] }));
  }, [byId, ids]);
  if (top.length === 0) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-x-[10px] gap-y-[4px] rounded-[14px] bg-chip px-[12px] py-[8px]">
      <Txt tone="sub" className="text-[12px]">
        よくもらう
      </Txt>
      {top.map((r) => (
        <View key={r.label} className="flex-row items-center gap-[3px]">
          <ReactionGlyph label={r.label === "♥" ? "❤️" : r.label} url={r.url} size={17} />
          <Txt className="text-[12.5px] font-bold">{formatNumber(r.n)}</Txt>
        </View>
      ))}
    </View>
  );
}

function ProfileHeader({
  pubkey,
  actions,
  heading,
  tab,
  onTab,
  weekly,
  ids,
}: {
  pubkey: string;
  actions?: ReactNode;
  heading?: ReactNode;
  tab: Tab;
  onTab: (t: Tab) => void;
  weekly: number;
  ids: string[];
}) {
  const me = useAccount((s) => s.pubkey);
  const { colors } = useTheme();
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const npub = npubOf(pubkey);
  const banner = isHttpUrl(profile?.banner) ? profile.banner : undefined;
  const website = str(profile?.website);
  const lud16 = str(profile?.lud16);
  const nip05 = str(profile?.nip05);
  const verified = useNip05(pubkey, nip05);
  const about = str(profile?.about);
  const aboutEvent = useMemo(() => ({ content: about ?? "", tags: [] }), [about]);
  const [bannerOpen, setBannerOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const picture = isHttpUrl(profile?.picture) ? profile.picture : undefined;

  // その人のフォロー一覧（kind 3）：フォロー数と、自分をフォローしているか
  const fetchedContacts = useFetchEvent({ kinds: [NDKKind.Contacts], authors: [pubkey] });
  // 自分のときはログイン中に購読し続けているものを使う（フォローしたらすぐ数が変わる）
  const myContacts = useNDKSessionEvent(NDKKind.Contacts);
  const contacts = pubkey === me && myContacts ? myContacts : fetchedContacts;
  const following = useMemo(
    () => contacts?.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]) ?? [],
    [contacts],
  );
  const followsMe = !!me && me !== pubkey && following.includes(me);

  // 空の合図（NIP-38）。フォローしていない人は、開いたときに取りに行く
  const status = useStatus(pubkey);
  useEffect(() => fetchStatus(pubkey), [pubkey]);

  const copyNpub = () => Clipboard.setStringAsync(npub).then(() => toast("npub をコピーしました"));

  return (
    <View>
      {heading}
      <ProfileSky banner={banner} weekly={weekly} onPress={() => setBannerOpen(true)} />
      <View className="gap-[12px] px-[16px] pb-[14px]">
        <View className="flex-row items-end gap-[12px]" style={{ marginTop: -42 }}>
          <Pressable
            accessibilityRole={picture ? "imagebutton" : undefined}
            accessibilityLabel={picture ? "アイコン画像を拡大" : undefined}
            disabled={!picture}
            onPress={() => setAvatarOpen(true)}
          >
            <Avatar pubkey={pubkey} size={84} border="panel" />
          </Pressable>
          <View className="flex-1 flex-row flex-wrap items-center gap-[6px] pb-[4px]">
            {status ? (
              <View className="flex-row items-center gap-[4px] rounded-full bg-soft px-[10px] py-[3px]">
                <Icon name="flame" size={12} tone="accent" />
                <Txt tone="accent" className="text-[12px] font-bold" numberOfLines={1}>
                  {status.text}
                </Txt>
              </View>
            ) : null}
            {followsMe ? (
              <View className="rounded-full bg-chip px-[10px] py-[3px]">
                <Txt tone="sub" className="text-[11.5px] font-bold">
                  フォローされています
                </Txt>
              </View>
            ) : null}
          </View>
        </View>

        <View className="gap-[4px]">
          <Txt className="text-[22px] font-bold leading-[29px]" numberOfLines={2}>
            {name}
          </Txt>
          {nip05 ? (
            <View className="flex-row items-center gap-[4px]">
              {verified ? <Icon name="check" size={16} tone="accent" /> : null}
              <Txt
                tone="sub"
                className="shrink text-[13px]"
                numberOfLines={1}
                style={verified === false ? { textDecorationLine: "line-through" } : undefined}
                accessibilityLabel={`NIP-05 ${nip05}${verified ? "、確認済み" : verified === false ? "、確認できません" : ""}`}
              >
                {nip05.replace(/^_@/, "")}
              </Txt>
            </View>
          ) : null}
          <View className="flex-row items-center gap-[12px]">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="npub をコピー"
              onPress={copyNpub}
              hitSlop={6}
              className="flex-1 flex-row items-center gap-[6px]"
            >
              <Txt tone="sub" className="flex-1 text-[11px]" numberOfLines={1} ellipsizeMode="middle">
                {npub}
              </Txt>
              <Icon name="copy" size={16} tone="sub" />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="QR コードを表示"
              onPress={() => router.push(`/qr/${pubkey}`)}
              hitSlop={10}
            >
              <Icon name="qr" size={16} tone="sub" />
            </Pressable>
          </View>
        </View>

        {about ? <NoteContent event={aboutEvent} collapse /> : null}
        <ProfileBadges pubkey={pubkey} />

        <View className="gap-[6px]">
          {website ? (
            <InfoRow
              icon="globe"
              text={shortLink(website)}
              onPress={() => openUrl(/^https?:\/\//.test(website) ? website : `https://${website}`)}
            />
          ) : null}
          {lud16 ? <InfoRow icon="zap" text={lud16} /> : null}
          <View className="flex-row gap-[16px]">
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`フォロー中 ${contacts ? formatNumber(following.length) : "-"} 人を見る`}
              onPress={() => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "following" } })}
              hitSlop={6}
            >
              <Txt tone="sub" className="text-[14px]">
                <Txt className="text-[14px] font-bold">{contacts ? formatNumber(following.length) : "-"}</Txt> フォロー中
              </Txt>
            </Pressable>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="フォロワーを見る"
              onPress={() => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "followers" } })}
              hitSlop={6}
            >
              <Txt tone="accent" className="text-[14px] font-bold">
                フォロワーを見る ›
              </Txt>
            </Pressable>
          </View>
        </View>

        <TopReactions ids={ids} />

        {actions ? <View className="flex-row flex-wrap gap-[6px]">{actions}</View> : null}

        <PinnedNotes pubkey={pubkey} />
      </View>

      {/* 投稿・返信も・画像・日記の切り替え */}
      <View className="flex-row border-b border-line">
        {TABS.map((t) => {
          const selected = tab === t.id;
          return (
            <Pressable
              key={t.id}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => {
                if (!selected) feedback.tap();
                onTab(t.id);
              }}
              className="h-[44px] flex-1 items-center justify-center"
              style={selected ? { borderBottomWidth: 3, borderBottomColor: colors.accent } : undefined}
            >
              <Txt tone={selected ? "accent" : "sub"} className="text-[14px] font-bold">
                {t.label}
              </Txt>
            </Pressable>
          );
        })}
      </View>

      {bannerOpen && banner ? (
        <ImageViewer images={[{ url: banner }]} start={0} onClose={() => setBannerOpen(false)} />
      ) : null}
      {avatarOpen && picture ? (
        <ImageViewer images={[{ url: picture }]} start={0} onClose={() => setAvatarOpen(false)} />
      ) : null}
    </View>
  );
}

/** ピン留めした投稿（NIP-51 kind 10001）。新しく留めたものから 3 件まで */
function PinnedNotes({ pubkey }: { pubkey: string }) {
  const pins = useFetchEvent({ kinds: [NDKKind.PinList], authors: [pubkey] });
  const ids = useMemo(
    () =>
      (pins?.tags ?? [])
        .filter((t) => t[0] === "e" && t[1])
        .map((t) => t[1])
        .reverse()
        .slice(0, 3),
    [pins],
  );
  if (ids.length === 0) return null;
  return (
    <View className="gap-[6px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="pin" size={16} tone="accent" />
        <Txt tone="accent" className="text-[12.5px] font-bold">
          ピン留め
        </Txt>
      </View>
      {ids.map((id) => (
        <QuoteCard key={id} id={id} depth={0} />
      ))}
    </View>
  );
}

type MediaItem = Img & { noteId: string };

/** 「画像」タブ：その人の投稿に入っている画像を 3 列のマス目で */
function MediaGrid({ feed, header }: { feed: NoteFeed; header: ReactElement }) {
  const [viewer, setViewer] = useState<number | null>(null);
  const items = useMemo(() => {
    const out: MediaItem[] = [];
    for (const e of feed.events) {
      if (e.kind !== NDKKind.Text) continue;
      for (const seg of parseContent(e.content, e.tags)) {
        if (seg.type === "image") out.push({ url: seg.url, meta: seg.meta, noteId: e.id });
      }
    }
    return out;
  }, [feed.events]);

  return (
    <View className="flex-1">
      <ListGuard>
        <FlashList
          maxItemsInRecyclePool={RECYCLE_POOL}
          data={items}
          numColumns={3}
          keyExtractor={(m, i) => `${m.noteId}:${m.url}:${i}`}
          ListHeaderComponent={header}
          onEndReached={feed.loadMore}
          onEndReachedThreshold={0.8}
          renderItem={({ item, index }) => (
            <Pressable
              accessibilityRole="imagebutton"
              accessibilityLabel={`画像 ${index + 1}。タップで拡大、長押しで投稿を開く`}
              onPress={() => setViewer(index)}
              onLongPress={() => router.push(`/thread/${item.noteId}`)}
              // 1 マスは列の幅（FlashList が 3 等分する）の正方形。パソコンの広い画面でも列からはみ出さない
              style={{ width: "100%", aspectRatio: 1, padding: 1 }}
            >
              <View className="flex-1 bg-chip">
                <Image
                  source={item.url}
                  placeholder={item.meta?.blurhash ? { blurhash: item.meta.blurhash } : undefined}
                  style={{ width: "100%", height: "100%" }}
                  contentFit="cover"
                  transition={0}
                  recyclingKey={item.url}
                />
              </View>
            </Pressable>
          )}
          ListEmptyComponent={
            <View className="p-[14px]">
              {feed.eose ? (
                <Txt tone="sub" className="text-[12px]">
                  画像の投稿はまだありません
                </Txt>
              ) : (
                <Loading />
              )}
            </View>
          }
          ListFooterComponent={
            items.length > 0 && feed.loadingMore ? (
              <View className="p-[12px]">
                <Loading label="さかのぼって読み込み中" className="self-center text-[11px]" />
              </View>
            ) : null
          }
        />
      </ListGuard>
      {viewer !== null ? <ImageViewer images={items} start={viewer} onClose={() => setViewer(null)} /> : null}
    </View>
  );
}

/** プロフィールと、その人の投稿（投稿・返信も・画像のタブ） */
/** ミュート中の人のプロフィールで、投稿をすべて隠す */
const hideAll = () => false;

export function ProfileView({
  pubkey,
  actions,
  heading,
}: {
  pubkey: string;
  actions?: ReactNode;
  heading?: ReactNode;
}) {
  const feed = useNoteFeed({ kinds: [NDKKind.Text, NDKKind.Repost], authors: [pubkey] }, pubkey);
  const [tab, setTab] = useState<Tab>("notes");
  const { muted } = useMuteState(pubkey);
  const [reveal, setReveal] = useState(false);
  // 今週の投稿数（のろし台のけむりの高さ）と、よくもらうリアクションを数える投稿
  const now = useNow();
  const weekly = useMemo(
    () => feed.events.filter((e) => e.kind === NDKKind.Text && (e.created_at ?? 0) > now - 7 * 86400).length,
    [feed.events, now],
  );
  const ids = useMemo(() => feed.events.filter((e) => e.kind === NDKKind.Text).map((e) => e.id), [feed.events]);
  const header = (
    <ProfileHeader pubkey={pubkey} actions={actions} heading={heading} tab={tab} onTab={setTab} weekly={weekly} ids={ids} />
  );

  if (tab === "media") return <MediaGrid feed={feed} header={header} />;
  if (tab === "diary")
    return (
      <ScrollView>
        {header}
        <Diary pubkey={pubkey} />
      </ScrollView>
    );
  // ミュート中の人は投稿を隠しておき、「表示する」でこのときだけ出す
  if (muted && !reveal) {
    return (
      <NoteList
        feed={feed}
        header={header}
        only={hideAll}
        emptyText="ミュート中なので投稿を隠しています"
        emptyAction={{ label: "表示する", icon: "eye", onPress: () => setReveal(true) }}
      />
    );
  }
  return (
    <NoteList
      feed={feed}
      header={header}
      only={tab === "notes" ? notReply : undefined}
      emptyText={tab === "notes" ? "投稿はまだありません" : undefined}
      ignoreMute={reveal}
    />
  );
}
