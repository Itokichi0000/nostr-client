// ホームの「写真」：フォローの人の投稿から画像だけを、3 列のタイルで並べる。押すとその投稿へ
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { router } from "expo-router";
import { memo, useMemo } from "react";
import { FlatList, Pressable, useWindowDimensions, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { Enter } from "@/components/Enter";
import { imagesOf as parsedImages } from "@/lib/parseCache";
import { isMediaUrl } from "@/lib/mediaUrl";
import { useMuteFilter } from "@/nostr/mute";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { STORY_TAG } from "@/nostr/stories";
import type { NoteFeed } from "@/nostr/useNoteFeed";
import { imageFade, markImageShown } from "@/lib/imageFade";
import { t } from "@/i18n";

type Tile = { key: string; url: string; event: NDKEvent; more: number };

/** 投稿の画像（本文の URL と、kind 20 の imeta）。閲覧注意のものは出さない */
export function imagesOf(e: NDKEvent): string[] {
  if (e.tags.some((t) => t[0] === "content-warning") || e.tags.some((t) => t[0] === "t" && t[1] === STORY_TAG)) return [];
  const out = new Set<string>();
  // 本文の解析は投稿の id ごとに覚えたものを使う（lib/parseCache.ts）
  for (const s of parsedImages(e)) if (isMediaUrl(s.url)) out.add(s.url);
  if (e.kind === 20)
    for (const t of e.tags) {
      if (t[0] !== "imeta") continue;
      const url = t.find((v) => v.startsWith("url "))?.slice(4);
      const mime = t.find((v) => v.startsWith("m "))?.slice(2);
      if (url && isMediaUrl(url) && (!mime || mime.startsWith("image/"))) out.add(url);
    }
  return [...out];
}

const TileView = memo(function TileView({ tile, size }: { tile: Tile; size: number }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={tile.more > 0 ? t("写真（ほか {n} 枚）。押すと投稿へ", { n: tile.more }) : t("写真。押すと投稿へ")}
      onPress={() => router.push(`/thread/${tile.event.id}`)}
      style={({ pressed }) => ({ width: size, height: size, opacity: pressed ? 0.8 : 1 })}
      className="overflow-hidden bg-chip"
    >
      <Image source={{ uri: tile.url }} style={{ width: size, height: size }} contentFit="cover" recyclingKey={tile.url} transition={imageFade(tile.url)} onLoad={() => markImageShown(tile.url)} />
      {tile.more > 0 ? (
        <View className="absolute right-[5px] top-[5px] rounded-full p-[4px]" style={{ backgroundColor: "rgba(0,0,0,0.45)" }}>
          <Icon name="layers" size={12} color="#fff" />
        </View>
      ) : null}
    </Pressable>
  );
});

export function PhotoGrid({ feed, header }: { feed: NoteFeed; header?: React.ReactElement }) {
  const { width } = useWindowDimensions();
  const visible = useMuteFilter();
  const cols = width >= 900 ? 4 : 3;
  // 広い画面では真ん中の列の幅（600）に収める
  const size = Math.floor((Math.min(width, 600) - (cols - 1) * 2) / cols);
  const all = useMemo(() => {
    const out: Tile[] = [];
    for (const e of feed.events) {
      if (!visible(e)) continue;
      const imgs = imagesOf(e);
      if (imgs.length > 0) out.push({ key: e.id, url: imgs[0], event: e, more: imgs.length - 1 });
    }
    return out;
  }, [feed.events, visible]);
  // ホームの投稿は、出すときに確かめる（verifyShown.ts）。写真のある投稿だけを確かめ、確かめたものだけを並べる
  // （署名の偽物で、フォローの人の写真に知らない画像を混ぜさせない）
  const photoPosts = useMemo(() => all.map((t) => t.event), [all]);
  const checked = useVerifiedOnly(photoPosts);
  const tiles = useMemo(() => {
    if (checked.length === all.length) return all;
    const ok = new Set(checked);
    return all.filter((t) => ok.has(t.event));
  }, [all, checked]);
  return (
    <FlatList
      data={tiles}
      key={cols}
      numColumns={cols}
      keyExtractor={(t) => t.key}
      columnWrapperStyle={{ gap: 2 }}
      contentContainerStyle={{ gap: 2, paddingBottom: 100 }}
      ListHeaderComponent={header}
      renderItem={({ item }) => <TileView tile={item} size={size} />}
      onEndReached={feed.loadMore}
      onEndReachedThreshold={1.5}
      // 読み込み中の印から「写真がまだありません」に替わるときは、ふわっと入れ替える
      ListEmptyComponent={
        <Enter playKey={feed.eose ? "empty" : null} kind="fade">
          {feed.eose ? <EmptyState title={t("写真がまだありません")} body={t("フォローの人が写真を上げると、ここに並びます")} /> : <View className="p-[16px]"><Loading /></View>}
        </Enter>
      }
    />
  );
}
