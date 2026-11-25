// Instagram モード（modeInstagram）：写真のある投稿だけを 3 列のタイルで。押すとスレッド。
// 写真の取り出しはホームの「写真」のフィードと同じ（home/PhotoGrid.tsx の imagesOf。閲覧注意・Kemuri は出さない）
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { memo, useMemo } from "react";
import { FlatList, Pressable, useWindowDimensions, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { imagesOf } from "@/components/home/PhotoGrid";
import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { t } from "@/i18n";
import { imageFade, markImageShown } from "@/lib/imageFade";
import { STORY_TAG } from "@/nostr/stories";
import { registerViewMode, type ViewModeProps } from "../registry";
import { useLiveFeed } from "../modes2Feed";
import { openThread, useModeNotes } from "../modeFeed";

const pickPhoto = (e: NDKEvent) =>
  (e.kind === NDKKind.Text || e.kind === 20) && !e.tags.some((tag) => tag[0] === "t" && tag[1] === STORY_TAG) && imagesOf(e).length > 0;

type Tile = { event: NDKEvent; url: string; more: number };

const TileView = memo(function TileView({ tile, size }: { tile: Tile; size: number }) {
  return (
    <Pressable
      testID="mode-instagram-tile"
      accessibilityRole="link"
      accessibilityLabel={tile.more > 0 ? t("写真（ほか {n} 枚）。押すと投稿へ", { n: tile.more }) : t("写真。押すと投稿へ")}
      onPress={() => openThread(tile.event.id)}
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

function InstagramMode({ feed }: ViewModeProps) {
  // 開いているあいだも新着を入れる（タイムラインは外れるときに feed を止めるので、そのままだと新着が溜まるだけだった）
  useLiveFeed(feed);
  const { width } = useWindowDimensions();
  const cols = width >= 900 ? 4 : 3;
  const size = Math.floor((Math.min(width, 600) - (cols - 1) * 2) / cols);
  const { shown, more } = useModeNotes(feed, { pick: pickPhoto, step: 36 });
  const tiles = useMemo<Tile[]>(
    () =>
      shown.map((e) => {
        const imgs = imagesOf(e);
        return { event: e, url: imgs[0], more: imgs.length - 1 };
      }),
    [shown],
  );
  return (
    <FlatList
      testID="mode-instagram"
      data={tiles}
      key={cols}
      numColumns={cols}
      keyExtractor={(tile) => tile.event.id}
      columnWrapperStyle={{ gap: 2 }}
      contentContainerStyle={{ gap: 2, paddingBottom: 100 }}
      renderItem={({ item }) => <TileView tile={item} size={size} />}
      onEndReached={more}
      onEndReachedThreshold={1.5}
      ListEmptyComponent={
        feed.eose ? <EmptyState title={t("写真がまだありません")} body={t("フォローの人が写真を上げると、ここに並びます")} /> : <View className="p-[16px]"><Loading /></View>
      }
    />
  );
}

registerViewMode({ id: "instagram", label: "Instagram モード", icon: "grid", play: "modeInstagram", Component: InstagramMode }); // i18n-ignore
