// グループチャット（Marmot）のアイコン。暗号化して置いたアイコンは、読んでこの端末で復号してから出す（ないときは盾の印）
import { Image } from "expo-image";
import { memo, useEffect, useState } from "react";
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { cachedPlainMedia, loadPlainMedia } from "@/lib/dmMedia";
import { isMediaUrl } from "@/lib/mediaUrl";
import { loadMarmotImage } from "@/nostr/marmot/engine";
import type { MarmotGroup } from "@/nostr/marmot/state";

const MIME = "image/jpeg";

export const GroupAvatar = memo(function GroupAvatar({ group, size = 46 }: { group: Pick<MarmotGroup, "id" | "image"> | undefined; size?: number }) {
  const image = group?.image;
  const key = image?.kind === "blossom" ? `gi-${group!.id.slice(0, 32)}-${image.key}` : null;
  const [uri, setUri] = useState<string | null>(() => (image?.kind === "url" && isMediaUrl(image.url) ? image.url : key ? cachedPlainMedia(key, MIME) : null));
  const [shown, setShown] = useState<string | null>(key ?? (image?.kind === "url" ? image.url : null));
  const now = key ?? (image?.kind === "url" ? image.url : null);
  if (shown !== now) {
    // アイコンが替わったら、前のものを出さない
    setShown(now);
    setUri(image?.kind === "url" && isMediaUrl(image.url) ? image.url : key ? cachedPlainMedia(key, MIME) : null);
  }

  useEffect(() => {
    if (!key || uri || !group) return;
    let alive = true;
    loadPlainMedia(key, MIME, async () => {
      const got = await loadMarmotImage(group.id);
      if (!got) throw new Error("no image");
      return got.bytes;
    })
      .then((u) => alive && setUri(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, uri, group]);

  const radius = Math.round(size * 0.35);
  return (
    <View className="items-center justify-center overflow-hidden bg-soft" style={{ width: size, height: size, borderRadius: radius }}>
      {uri ? <Image source={uri} style={{ width: size, height: size }} contentFit="cover" accessibilityIgnoresInvertColors /> : <Icon name="shield" size={Math.round(size * 0.45)} tone="accent" />}
    </View>
  );
});
