// 写真だけで見る（Mac 版）。タイムラインとは別に、写真・動画のある投稿だけを小さな窓のタイルで敷き詰める。
// 見るもの：フォロー（フォローの人の写真つきの投稿）・みんな（つないでいるリレーの写真）・写真アプリ（Olas などの kind 20）・短い動画（kind 21・22）。
// 押すと大きく見る（← → でめくる）。□ で投稿を開く。キーボードの ← → で選び、Space・Enter で大きく見る
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { memo, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { ImageViewer } from "@/components/note/Gallery";
import { openReactionPicker } from "@/components/note/noteMenu";
import { Avatar } from "@/components/Avatar";
import { INK_SUB, lightDesk, SUNKEN } from "@/components/retro/bevel";
import { DotText, RetroButton, RetroWindow } from "@/components/retro/Retro";
import { RetroSensitive } from "@/components/retro/RetroSensitive";
import { StampArt } from "@/components/retro/RetroStamps";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { DEV_RELAY_URL } from "@/config/relays";
import { useScreenWebKeys } from "@/hooks/useWebKeys";
import { contentWarning } from "@/lib/content";
import { displayName, hashList } from "@/lib/format";
import {
  coverOf,
  fileNameOf,
  hasMedia,
  mediaOf,
  PICTURE_KIND,
  VIDEO_KINDS,
  type MediaImage,
} from "@/lib/media";
import { goBack } from "@/lib/nav";
import { isOverlayOpen } from "@/lib/overlay";
import { usePrefs, type PhotoSource } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { useMuteFilter } from "@/nostr/mute";
import { useNoteStats } from "@/nostr/stats";
import { useNoteFeed } from "@/nostr/useNoteFeed";

const SOURCES: { id: PhotoSource; label: string; hint: string }[] = [
  { id: "follow", label: "フォロー", hint: "フォローの人の写真つきの投稿" },
  { id: "global", label: "みんな", hint: "つないでいるリレーに流れている写真" },
  {
    id: "pictures",
    label: "写真アプリ",
    hint: "Olas などの写真アプリの投稿（kind 20）",
  },
  { id: "videos", label: "短い動画", hint: "短い動画の投稿（kind 21・22）" },
];

const GAP = 10;

type Tile = { event: NDKEvent; cover: MediaImage; ratio: number };

function ratioOf(img: MediaImage): number {
  const w = img.meta?.width;
  const h = img.meta?.height;
  // 縦横がわからない写真は正方形。極端に細長いものは収める
  return w && h ? Math.max(0.6, Math.min(1.8, w / h)) : 1;
}

function TopStamp({ id }: { id: string }) {
  const s = useNoteStats(id);
  const top = Object.entries(s.emojis)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  if (top.length === 0) return null;
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        right: 4,
        bottom: 4,
        flexDirection: "row",
        gap: 2,
      }}
    >
      {top.map(([label, n]) => (
        <View key={label} style={{ alignItems: "center" }}>
          <StampArt label={label} url={s.emojiUrls[label]} size={34} />
          <View
            style={{
              position: "absolute",
              right: -2,
              bottom: -2,
              paddingHorizontal: 3,
              backgroundColor: "#ffffff",
              borderWidth: 1,
              borderColor: "#0a0a0a",
            }}
          >
            <DotText style={{ fontSize: 10 }}>{n}</DotText>
          </View>
        </View>
      ))}
    </View>
  );
}

const PhotoTile = memo(function PhotoTile({
  tile,
  width,
  selected,
  hidden,
  onOpen,
  onReveal,
}: {
  tile: Tile;
  width: number;
  selected: boolean;
  /** 閲覧注意で、まだ表示していない */
  hidden: string | null;
  onOpen: () => void;
  onReveal: () => void;
}) {
  const profile = useProfileValue(tile.event.pubkey);
  const [hover, setHover] = useState(false);
  const name = displayName(profile, tile.event.pubkey);
  const video = mediaOf(tile.event).videos.length > 0;
  const count = mediaOf(tile.event).images.length;
  return (
    <View
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <RetroWindow
        title={`${name} — ${fileNameOf(tile.cover.url)}`}
        icon={<Avatar pubkey={tile.event.pubkey} size={14} />}
        active={hover || selected}
        onMaximize={() => router.push(`/thread/${tile.event.id}`)}
        maximizeLabel="投稿を開く"
        shadow={hover || selected}
      >
        {hidden !== null ? (
          <View style={{ marginTop: 3 }}>
            <RetroSensitive
              reason={hidden}
              onReveal={onReveal}
              height={(width - 10) / tile.ratio}
            />
          </View>
        ) : (
          <Pressable
            accessibilityRole="imagebutton"
            accessibilityLabel={`${name}の${video ? "動画" : "写真"}。押すと大きく見る`}
            onPress={onOpen}
            style={{
              marginTop: 3,
              padding: 2,
              backgroundColor: "#ffffff",
              boxShadow: SUNKEN,
            }}
          >
            <Image
              source={tile.cover.url}
              placeholder={
                tile.cover.meta?.blurhash
                  ? { blurhash: tile.cover.meta.blurhash }
                  : undefined
              }
              style={{ width: width - 10, height: (width - 10) / tile.ratio }}
              contentFit="cover"
              transition={0}
              accessibilityLabel={tile.cover.meta?.alt}
            />
            {video ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  left: 6,
                  top: 6,
                  paddingHorizontal: 5,
                  backgroundColor: "rgba(0,0,0,0.65)",
                }}
              >
                <DotText style={{ color: "#ffffff", fontSize: 12 }}>
                  ▶ 動画
                </DotText>
              </View>
            ) : count > 1 ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  left: 6,
                  top: 6,
                  paddingHorizontal: 5,
                  backgroundColor: "rgba(0,0,0,0.65)",
                }}
              >
                <DotText style={{ color: "#ffffff", fontSize: 12 }}>
                  {count} 枚
                </DotText>
              </View>
            ) : null}
            <TopStamp id={tile.event.id} />
          </Pressable>
        )}
        {hover && hidden === null ? (
          <View style={{ position: "absolute", left: 8, bottom: 8 }}>
            <RetroButton
              label="＋ スタンプ"
              a11y="この写真にスタンプを送る"
              onPress={() => openReactionPicker(tile.event)}
            />
          </View>
        ) : null}
      </RetroWindow>
    </View>
  );
});

export default function PhotosScreen() {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const source = usePrefs((s) => s.photoSource);
  const setSource = usePrefs((s) => s.setPhotoSource);
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const desk = usePrefs((s) => s.retroDesk);
  const visible = useMuteFilter();
  const [width, setWidth] = useState(0);
  const [viewer, setViewer] = useState<number | null>(null);
  const [selected, setSelected] = useState(0);
  // 閲覧注意の写真のうち、表示すると決めたもの
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());

  const authors = useMemo(
    () => [...new Set([...(me ? [me] : []), ...follows])].sort(),
    [me, follows],
  );
  const spec = useMemo(() => {
    const everywhere = devMode ? [DEV_RELAY_URL] : undefined;
    if (source === "follow") {
      return authors.length > 0
        ? {
            filter: { kinds: [NDKKind.Text, PICTURE_KIND], authors },
            key: "photos:follow",
            revision: hashList(authors),
          }
        : { filter: null, key: "photos:waiting" };
    }
    if (source === "pictures")
      return {
        filter: { kinds: [PICTURE_KIND] },
        key: "photos:pictures",
        relays: everywhere,
      };
    if (source === "videos")
      return {
        filter: { kinds: VIDEO_KINDS },
        key: "photos:videos",
        relays: everywhere,
      };
    return {
      filter: { kinds: [NDKKind.Text, PICTURE_KIND] },
      key: "photos:global",
      relays: everywhere,
    };
  }, [source, authors, devMode]);
  const feed = useNoteFeed(
    spec.filter,
    spec.key,
    "relays" in spec ? spec.relays : undefined,
    {
      revision: "revision" in spec ? spec.revision : undefined,
    },
  );

  const tiles = useMemo(() => {
    const out: Tile[] = [];
    for (const event of feed.events) {
      if (!hasMedia(event) || !visible(event)) continue;
      const cover = coverOf(event);
      if (cover) out.push({ event, cover, ratio: ratioOf(cover) });
    }
    return out;
  }, [feed.events, visible]);

  // 列の数は幅から（写真が小さくなりすぎないように）
  const columns =
    width > 0 ? Math.max(2, Math.min(4, Math.floor(width / 210))) : 3;
  const colWidth =
    width > 0 ? Math.floor((width - GAP * (columns + 1)) / columns) : 200;
  // 高さの低い列に順に積む（並びはおおむね新しい順のまま）
  const laidOut = useMemo(() => {
    const cols: { tile: Tile; index: number }[][] = Array.from(
      { length: columns },
      () => [],
    );
    const heights = new Array(columns).fill(0);
    tiles.forEach((tile, index) => {
      const c = heights.indexOf(Math.min(...heights));
      cols[c].push({ tile, index });
      heights[c] += 1 / tile.ratio + 0.2;
    });
    return cols;
  }, [tiles, columns]);

  const hiddenOf = (t: Tile) =>
    revealed.has(t.event.id) ? null : contentWarning(t.event.tags);
  // 大きく見るときにめくれるのは、隠していない写真だけ
  const viewable = useMemo(
    () =>
      tiles.filter(
        (t) =>
          revealed.has(t.event.id) || contentWarning(t.event.tags) === null,
      ),
    [tiles, revealed],
  );
  const images = useMemo(
    () => viewable.map((t) => ({ url: t.cover.url, meta: t.cover.meta })),
    [viewable],
  );
  const openTile = (index: number) => {
    const tile = tiles[index];
    if (!tile || hiddenOf(tile) !== null) return;
    setSelected(index);
    setViewer(viewable.indexOf(tile));
  };

  useScreenWebKeys((e) => {
    if (viewer !== null || isOverlayOpen() || tiles.length === 0) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      setSelected((i) =>
        Math.max(
          0,
          Math.min(tiles.length - 1, i + (e.key === "ArrowRight" ? 1 : -1)),
        ),
      );
      return true;
    }
    if (e.key === " " || e.key === "Enter") {
      openTile(Math.min(selected, tiles.length - 1));
      return true;
    }
  });

  const hint = SOURCES.find((s) => s.id === source)?.hint ?? "";
  return (
    <ScreenFrame>
      <Window title="写真" status={`${tiles.length} 枚`} onClose={goBack}>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 4,
            paddingHorizontal: 8,
            paddingVertical: 6,
          }}
        >
          {SOURCES.map((s) => (
            <RetroButton
              key={s.id}
              role="tab"
              label={s.label}
              a11y={`${s.label}の写真`}
              down={source === s.id}
              selected={source === s.id}
              onPress={() => setSource(s.id)}
              style={{ paddingHorizontal: 14 }}
            />
          ))}
          <DotText
            style={{ marginLeft: 8, fontSize: 12, color: INK_SUB }}
            numberOfLines={1}
          >
            {hint}
          </DotText>
        </View>
        <ScrollView
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          scrollEventThrottle={200}
          onScroll={(e) => {
            const { contentOffset, layoutMeasurement, contentSize } =
              e.nativeEvent;
            if (
              contentOffset.y + layoutMeasurement.height >
                contentSize.height - 600 &&
              !feed.loadingMore &&
              !feed.exhausted
            )
              feed.loadMore();
          }}
          style={{ flex: 1, backgroundColor: desk }}
        >
          {tiles.length === 0 ? (
            <View style={{ padding: 24, alignItems: "center" }}>
              <RetroWindow title="お知らせ" style={{ width: 340 }}>
                <DotText style={{ padding: 12, lineHeight: 20 }}>
                  {feed.eose
                    ? "まだ写真がありません。ほかの見るもの（みんな・写真アプリ）も試してください"
                    : "写真を集めています…"}
                </DotText>
              </RetroWindow>
            </View>
          ) : (
            <View
              style={{
                flexDirection: "row",
                gap: GAP,
                padding: GAP,
                alignItems: "flex-start",
              }}
            >
              {laidOut.map((col, c) => (
                <View key={c} style={{ width: colWidth, gap: GAP }}>
                  {col.map(({ tile, index }) => (
                    <PhotoTile
                      key={tile.event.id}
                      tile={tile}
                      width={colWidth}
                      selected={index === selected}
                      hidden={hiddenOf(tile)}
                      onOpen={() => openTile(index)}
                      onReveal={() =>
                        setRevealed((r) => new Set([...r, tile.event.id]))
                      }
                    />
                  ))}
                </View>
              ))}
            </View>
          )}
          {feed.loadingMore ? (
            <DotText
              style={{
                textAlign: "center",
                padding: 12,
                color: lightDesk(desk) ? "#000000" : "#ffffff",
              }}
            >
              さかのぼっています…
            </DotText>
          ) : null}
        </ScrollView>
      </Window>
      {viewer !== null ? (
        <ImageViewer
          images={images}
          start={viewer}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </ScreenFrame>
  );
}
