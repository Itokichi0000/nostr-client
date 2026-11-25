// ハイライトのまとまりの丸い表紙（プロフィールの列・作る画面・記録の「ハイライトに入れる」で使う）。
// 表紙の絵（image タグ）があればそれ、なければ 1 つ目の写真・動画の表紙、それもなければ 1 つ目の地の色に名前の頭文字
import { Image } from "expo-image";
import { View } from "react-native";

import { StoryBackdrop } from "@/components/story/StoryBody";
import { Txt } from "@/components/Txt";
import { isMediaUrl } from "@/lib/mediaUrl";
import { useNote } from "@/nostr/eventCache";
import { coverOf, highlightStory } from "@/nostr/storyHighlights";
import { useTheme } from "@/theme/ThemeProvider";

/** 表紙の丸（外の細い輪つき）。size は輪の外の大きさ */
export function HighlightCover({ owner, image, firstId, title, size }: { owner: string; image?: string; firstId?: string; title: string; size: number }) {
  const { colors } = useTheme();
  // 表紙の絵がないときだけ、1 つ目を読む
  const first = useNote(image ? undefined : firstId);
  const story = image ? null : highlightStory(first, owner);
  const pic = image ?? (story ? coverOf(story) : undefined);
  const inner = size - 8;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: colors.line, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: inner, height: inner, borderRadius: inner / 2, overflow: "hidden", backgroundColor: colors.chip, alignItems: "center", justifyContent: "center" }}>
        {pic && isMediaUrl(pic) ? (
          <Image source={pic} style={{ width: inner, height: inner }} contentFit="cover" enforceEarlyResizing cachePolicy="disk" transition={0} />
        ) : (
          <>
            {story ? <StoryBackdrop bg={story.bg} /> : null}
            <Txt maxFontSizeMultiplier={1} className="font-bold" style={{ fontSize: Math.round(inner * 0.36), color: story ? "#fff" : colors.sub }}>
              {[...title][0] ?? ""}
            </Txt>
          </>
        )}
      </View>
    </View>
  );
}
