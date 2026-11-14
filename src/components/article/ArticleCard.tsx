// 長い記事（NIP-23）のカード：見出しの画像・題・まとめ・書いた人。押すと記事を読む画面
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { displayName, relativeTime } from "@/lib/format";
import { articleExcerpt } from "@/lib/markdown";
import { IMAGE_FADE_MS } from "@/lib/imageFade";
import { useNow } from "@/lib/clock";
import { parseArticle } from "@/nostr/articles";
import { t } from "@/i18n";

function Author({ pubkey, at }: { pubkey: string; at: number }) {
  const profile = useProfileValue(pubkey);
  const now = useNow();
  return (
    <View className="flex-row items-center gap-[6px]">
      <Avatar pubkey={pubkey} size={20} />
      <Txt tone="accent" className="shrink text-[12.5px] font-bold" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      <Txt tone="sub" className="text-[11.5px]">
        · {relativeTime(at, now)}
      </Txt>
    </View>
  );
}

/** 記事のカード。showAuthor：一覧では書いた人を出す（タイムラインの行は、行の上に名前があるので出さない） */
export const ArticleCard = memo(function ArticleCard({ event, showAuthor = true, compact = false }: { event: NDKEvent; showAuthor?: boolean; compact?: boolean }) {
  const a = parseArticle(event);
  if (!a) return null;
  const title = a.title || t("（題なし）");
  const summary = a.summary || articleExcerpt(event.content, 120);
  const open = () => router.push(`/article/${a.naddr}`);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("{kind}：{title}", { kind: a.draft ? t("記事の下書き") : t("記事"), title })}
      accessibilityHint={t("押すと記事を読みます")}
      onPress={open}
      className="overflow-hidden rounded-[16px] border border-line bg-panel"
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
    >
      {a.image && !compact ? <Image source={{ uri: a.image }} style={{ width: "100%", aspectRatio: 2.2 }} contentFit="cover" transition={IMAGE_FADE_MS} /> : null}
      <View className="gap-[5px] px-[12px] py-[10px]">
        <View className="flex-row items-center gap-[6px]">
          <Icon name="article" size={13} tone="accent" />
          <Txt tone="accent" className="text-[11.5px] font-bold">
            {a.draft ? t("記事の下書き") : t("記事")}
          </Txt>
          {a.hashtags.slice(0, 3).map((t) => (
            <Txt key={t} tone="sub" className="text-[11.5px]" numberOfLines={1}>
              #{t}
            </Txt>
          ))}
        </View>
        <Txt className="text-[16px] font-bold leading-[23px]" numberOfLines={2}>
          {title}
        </Txt>
        {summary ? (
          <Txt tone="sub" className="text-[12.5px] leading-[19px]" numberOfLines={compact ? 2 : 3}>
            {summary}
          </Txt>
        ) : null}
        {showAuthor ? <Author pubkey={event.pubkey} at={a.publishedAt} /> : null}
      </View>
    </Pressable>
  );
});
