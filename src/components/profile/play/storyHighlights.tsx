// 遊び機能「ハイライト」（storyHighlights・初期オフ）のプロフィールのカード：その人がハイライトに残した Kemuri の写真を、丸い枠で横に並べる。
// 押すと、その写真の投稿を開く。自分のプロフィールでは、押すと「投稿を開く」「ハイライトから外す」を選べる。並びがなければ何も出さない（自分には、記録から入れる案内だけ）。
// 並びの読み込みは nostr/storyHighlights.ts（開いたときに 1 回・10 分おぼえる）。1 枚ずつの写真の投稿は useNote（署名を確かめたものだけ）
import { Image } from "expo-image";
import { router } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { CardBox } from "@/components/profile/CardParts";
import { runAction } from "@/components/note/noteMenu";
import { openSheet } from "@/components/overlay/ActionSheet";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { isMediaUrl } from "@/lib/mediaUrl";
import { useNote } from "@/nostr/eventCache";
import { pictureImages } from "@/nostr/mediaPosts";
import { removeHighlight, useHighlightIds } from "@/nostr/storyHighlights";
import { highlightOrigin } from "@/nostr/storyHighlightTags";
import { useTheme } from "@/theme/ThemeProvider";
import { registerProfileCard, type ProfileCardProps } from "./registry";

const SIZE = 66;

function Tile({ id, owner, isMe }: { id: string; owner: string; isMe: boolean }) {
  const { colors } = useTheme();
  const event = useNote(id);
  // 書いた人が違う・ハイライトの印のないもの・写真のないものは出さない
  if (!event || event.pubkey !== owner || !highlightOrigin(event.tags)) return null;
  const image = pictureImages(event).find((p) => isMediaUrl(p.url));
  if (!image) return null;
  const caption = event.content.trim();
  return (
    <Pressable
      testID="story-highlight"
      accessibilityRole="button"
      accessibilityLabel={caption ? t("ハイライト：{text}", { text: caption.slice(0, 40) }) : t("ハイライト")}
      onPress={() => {
        feedback.tap();
        if (!isMe) {
          router.push(`/thread/${event.id}`);
          return;
        }
        // 自分のハイライトは、開くか外すかを選ぶ
        openSheet({
          title: caption ? caption.slice(0, 40) : t("ハイライト"),
          items: [
            { label: t("投稿を開く"), icon: "external", onPress: () => router.push(`/thread/${event.id}`) },
            {
              label: t("ハイライトから外す"),
              icon: "close",
              tone: "hot",
              onPress: () =>
                Alert.alert(t("ハイライトから外しますか？"), t("プロフィールの並びから外します（写真の投稿は残ります）"), [
                  { text: t("やめる"), style: "cancel" },
                  { text: t("外す"), style: "destructive", onPress: () => runAction(() => removeHighlight(event.id), t("ハイライトから外しました")) },
                ]),
            },
          ],
        });
      }}
      className="items-center gap-[4px]"
      style={{ width: SIZE + 8 }}
    >
      <View style={{ width: SIZE, height: SIZE, borderRadius: SIZE / 2, padding: 3, borderWidth: 2, borderColor: colors.accent }}>
        <Image source={image.url} style={{ width: SIZE - 10, height: SIZE - 10, borderRadius: (SIZE - 10) / 2 }} contentFit="cover" enforceEarlyResizing cachePolicy="disk" />
      </View>
      {caption ? (
        <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
          {caption}
        </Txt>
      ) : null}
    </Pressable>
  );
}

function HighlightsCard({ pubkey, isMe }: ProfileCardProps) {
  const ids = useHighlightIds(pubkey, true);
  if (!ids) return null;
  if (ids.length === 0) {
    if (!isMe) return null;
    return (
      <CardBox title={t("ハイライト")} icon="story">
        <Pressable accessibilityRole="link" onPress={() => router.push("/story-archive")}>
          <Txt tone="sub" className="text-[12.5px] leading-[18px]">
            {t("Kemuri の記録から、写真の Kemuri をハイライトに入れると、ここにずっと並びます（記録を開く）")}
          </Txt>
        </Pressable>
      </CardBox>
    );
  }
  return (
    <CardBox title={t("ハイライト")} icon="story" label={t("ハイライト（{n} 件）", { n: ids.length })}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6 }}>
        {ids.map((id) => (
          <Tile key={id} id={id} owner={pubkey} isMe={isMe} />
        ))}
      </ScrollView>
    </CardBox>
  );
}

registerProfileCard({ id: "storyHighlights", flag: "storyHighlights", order: 20, Card: HighlightsCard });
