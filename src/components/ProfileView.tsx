import { NDKKind, getReplyTag, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEvent, useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Linking, Pressable, useWindowDimensions, View } from "react-native";

import { parseContent } from "@/lib/content";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber, npubOf, shortLink } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";
import { Avatar } from "./Avatar";
import { Loading } from "./Cursor";
import { Icon } from "./icons/Icon";
import { ImageViewer, type Img } from "./note/Gallery";
import { NoteContent, QuoteCard } from "./note/NoteContent";
import { NoteList } from "./NoteList";
import { toast } from "./overlay/Toast";
import { Txt } from "./Txt";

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
      <Icon name={icon} size={16} tone="dim" />
      <Txt tone={onPress ? "encre" : "dim"} className="shrink text-[12px]" numberOfLines={1}>
        {text}
      </Txt>
    </Pressable>
  );
}

type Tab = "notes" | "all" | "media";
const TABS: { id: Tab; label: string }[] = [
  { id: "notes", label: "投稿" },
  { id: "all", label: "返信も" },
  { id: "media", label: "画像" },
];

const isRepost = (e: NDKEvent) => e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost;
/** 「投稿」タブ：返信を除く（リポストは出す） */
const notReply = (e: NDKEvent) => isRepost(e) || !getReplyTag(e);

function ProfileHeader({
  pubkey,
  actions,
  heading,
  tab,
  onTab,
}: {
  pubkey: string;
  actions?: ReactNode;
  heading?: ReactNode;
  tab: Tab;
  onTab: (t: Tab) => void;
}) {
  const me = useAccount((s) => s.pubkey);
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const npub = npubOf(pubkey);
  const banner = str(profile?.banner);
  const website = str(profile?.website);
  const lud16 = str(profile?.lud16);
  const nip05 = str(profile?.nip05);
  const verified = useNip05(pubkey, nip05);
  const about = str(profile?.about);
  const aboutEvent = useMemo(() => ({ content: about ?? "", tags: [] }), [about]);
  const [bannerOpen, setBannerOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const picture = str(profile?.picture);

  // その人のフォロー一覧（kind 3）：フォロー数と、自分をフォローしているか
  const contacts = useEvent({ kinds: [NDKKind.Contacts], authors: [pubkey] }, undefined, [pubkey]);
  const following = useMemo(
    () => contacts?.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]) ?? [],
    [contacts],
  );
  const followsMe = !!me && me !== pubkey && following.includes(me);

  const copyNpub = () => Clipboard.setStringAsync(npub).then(() => toast("npub をコピーしました"));

  return (
    <View>
      {heading}
      {/* バナー（なければ地の色の帯）。タップで全体を見る */}
      <Pressable
        accessibilityRole={banner ? "imagebutton" : undefined}
        accessibilityLabel={banner ? "バナー画像を拡大" : undefined}
        disabled={!banner}
        onPress={() => setBannerOpen(true)}
        className="border-b-2 border-line bg-grid"
        style={{ height: banner ? 128 : 56 }}
      >
        {banner ? (
          <Image source={banner} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={0} />
        ) : null}
      </Pressable>
      <View className="gap-[12px] px-[14px] pb-[14px]">
        <View className="flex-row items-end gap-[12px]" style={{ marginTop: -44 }}>
          <Pressable
            accessibilityRole={picture ? "imagebutton" : undefined}
            accessibilityLabel={picture ? "アイコン画像を拡大" : undefined}
            disabled={!picture}
            onPress={() => setAvatarOpen(true)}
            style={{ padding: 3 }}
            className="bg-papier"
          >
            <Avatar pubkey={pubkey} size={84} border="encre" />
          </Pressable>
          <View className="flex-1 flex-row flex-wrap items-center gap-[6px] pb-[4px]">
            {followsMe ? (
              <View className="border border-dim px-[6px] py-[1px]">
                <Txt tone="dim" className="text-[11px]">
                  フォローされています
                </Txt>
              </View>
            ) : null}
          </View>
        </View>

        <View className="gap-[4px]">
          <Txt tone="encre" className="text-[22px] leading-[28px]" numberOfLines={2}>
            {name}
          </Txt>
          {nip05 ? (
            <View className="flex-row items-center gap-[4px]">
              {verified ? <Icon name="check" size={16} tone="encre" /> : null}
              <Txt
                tone="dim"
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
              <Txt tone="dim" className="flex-1 text-[11px]" numberOfLines={1} ellipsizeMode="middle">
                {npub}
              </Txt>
              <Icon name="copy" size={16} tone="dim" />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="QR コードを表示"
              onPress={() => router.push(`/qr/${pubkey}`)}
              hitSlop={6}
            >
              <Icon name="qr" size={16} tone="dim" />
            </Pressable>
          </View>
        </View>

        {about ? <NoteContent event={aboutEvent} collapse /> : null}

        <View className="gap-[6px]">
          {website ? (
            <InfoRow
              icon="globe"
              text={shortLink(website)}
              onPress={() =>
                Linking.openURL(/^https?:\/\//.test(website) ? website : `https://${website}`).catch(() => {})
              }
            />
          ) : null}
          {lud16 ? <InfoRow icon="zap" text={lud16} /> : null}
          <View className="flex-row gap-[16px]">
            <Pressable
              accessibilityRole="link"
              onPress={() => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "following" } })}
              hitSlop={6}
            >
              <Txt tone="dim" className="text-[13px]">
                <Txt className="text-[13px]">{contacts ? formatNumber(following.length) : "-"}</Txt> フォロー中
              </Txt>
            </Pressable>
            <Pressable
              accessibilityRole="link"
              onPress={() => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "followers" } })}
              hitSlop={6}
            >
              <Txt tone="encre" className="text-[13px]">
                フォロワー
              </Txt>
            </Pressable>
          </View>
        </View>

        {actions ? <View className="flex-row flex-wrap gap-[6px]">{actions}</View> : null}

        <PinnedNotes pubkey={pubkey} />
      </View>

      {/* 投稿・返信も・画像の切り替え */}
      <View className="flex-row border-y-2 border-line">
        {TABS.map((t, i) => {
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
              className={`h-[40px] flex-1 items-center justify-center ${selected ? "bg-encre" : ""} ${
                i > 0 && !selected ? "border-l border-line" : ""
              }`}
            >
              <Txt tone={selected ? "papier" : "creme"} className="text-[13px]">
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
  const pins = useEvent({ kinds: [NDKKind.PinList], authors: [pubkey] }, undefined, [pubkey]);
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
        <Icon name="pin" size={16} tone="braise" />
        <Txt tone="braise" className="text-[12px]">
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
  const { width } = useWindowDimensions();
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
  // ウィンドウの枠と余白を引いたおおよその幅から 1 マスの大きさを決める
  const cell = Math.floor((width - 12 - 18 - 6 - 4) / 3);

  return (
    <View className="flex-1">
      <FlashList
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
            style={{ width: cell, height: cell, padding: 1 }}
          >
            <View className="flex-1 bg-grid">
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
              <Txt tone="dim" className="text-[12px]">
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
              <Loading label="loading older" className="self-center text-[11px]" />
            </View>
          ) : null
        }
      />
      {viewer !== null ? <ImageViewer images={items} start={viewer} onClose={() => setViewer(null)} /> : null}
    </View>
  );
}

/** プロフィールと、その人の投稿（投稿・返信も・画像のタブ） */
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
  const header = <ProfileHeader pubkey={pubkey} actions={actions} heading={heading} tab={tab} onTab={setTab} />;

  if (tab === "media") return <MediaGrid feed={feed} header={header} />;
  return (
    <NoteList
      feed={feed}
      header={header}
      only={tab === "notes" ? notReply : undefined}
      emptyText={tab === "notes" ? "投稿はまだありません" : undefined}
    />
  );
}
