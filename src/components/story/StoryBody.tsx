// けむり（ストーリー）の中身：写真とひとこと、文字だけのもの（地の色・文字の大きさ）、紹介している投稿のカード。
// 見る画面（story/[pubkey].tsx）・作る画面の見本（story-new.tsx）・記録（story-archive.tsx）で同じものを使う。
// 押す場所（前・次）はこの下に置くので、カードのほかは押されない（pointerEvents）
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { QuoteCard } from "@/components/note/NoteContent";
import { Txt } from "@/components/Txt";
import { readable } from "@/lib/format";
import { useSvgId } from "@/lib/svgId";
import { bytesToDataUri, fetchDecrypted } from "@/lib/upload";
import type { Story } from "@/nostr/stories";
import { useTheme } from "@/theme/ThemeProvider";
import { storyBg, STORY_TEXT_SIZES } from "@/theme/storyLook";

/** 親しい友達だけのけむりの写真は暗号化してあるので、取ってきて端末の中で開く */
export function useStoryImage(image: Story["image"]): string | null {
  const [st, setSt] = useState<{ url?: string; uri: string | null }>({ uri: null });
  useEffect(() => {
    if (!image?.key || !image.nonce) return;
    let alive = true;
    fetchDecrypted({ url: image.url, key: image.key, nonce: image.nonce, hash: image.hash })
      .then((bytes) => alive && setSt({ url: image.url, uri: bytesToDataUri(bytes, image.mime) }))
      .catch(() => alive && setSt({ url: image.url, uri: null }));
    return () => {
      alive = false;
    };
  }, [image]);
  if (!image) return null;
  if (!image.key) return image.url;
  return st.url === image.url ? st.uri : null;
}

/** 文字だけのけむりの地（グラデーション）。accent はアクセントの色 */
export function StoryBackdrop({ bg }: { bg?: string }) {
  const { colors } = useTheme();
  const gid = useSvgId("storybg");
  const look = storyBg(bg);
  const paint = look.colors.length > 0 ? look.colors : [colors.accent, colors.deep];
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            {paint.map((c, i) => (
              <Stop key={`${c}-${i}`} offset={paint.length > 1 ? i / (paint.length - 1) : 0} stopColor={c} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gid})`} />
      </Svg>
    </View>
  );
}

/**
 * compact：記録の小さなマス（文字を小さく、カードを出さない）。
 * onReady：見せられるようになったら呼ぶ（写真は読み終わったとき・読めなかったとき、文字だけのものはすぐ）。
 * 見る画面はこれを待ってから時間を進める（読み込み中に次へ送ってしまわないように。Instagram と同じ）
 */
export function StoryBody({ story, compact = false, onReady }: { story: Story; compact?: boolean; onReady?: () => void }) {
  const uri = useStoryImage(story.image);
  const hasImage = !!story.image;
  useEffect(() => {
    if (!hasImage) onReady?.();
    // 文字だけのものは、出したらすぐ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story.id, hasImage]);
  if (story.image)
    return (
      <View className="flex-1 justify-center" pointerEvents="box-none" style={{ backgroundColor: "#000" }}>
        <View pointerEvents="none" style={{ width: "100%", height: "100%" }}>
          <Image
            source={uri ? { uri } : undefined}
            style={{ width: "100%", height: "100%" }}
            contentFit={compact ? "cover" : "contain"}
            // 読み込みが済んだら、ふわっと出す（ぱっと切り替わらないように）
            transition={compact ? 0 : 160}
            onLoad={onReady}
            onError={onReady}
            accessibilityLabel={story.text ? `写真：${story.text}` : "写真"}
          />
        </View>
        {story.text && !compact ? (
          <View pointerEvents="none" className="absolute bottom-[24px] left-[16px] right-[16px] rounded-[16px] px-[14px] py-[10px]" style={{ backgroundColor: "rgba(0,0,0,0.45)" }}>
            {/* 投稿の本文は長いことがあるので 4 行まで（全部は「投稿を開く」で） */}
            <Txt className="text-[15px] leading-[22px]" style={{ color: "#fff" }} numberOfLines={story.note ? 4 : undefined}>
              {story.note ? readable(story.text) : story.text}
            </Txt>
          </View>
        ) : null}
      </View>
    );
  const look = storyBg(story.bg);
  const size = STORY_TEXT_SIZES.find((s) => s.id === (story.size ?? "m")) ?? STORY_TEXT_SIZES[1];
  const font = compact ? Math.round(size.font * 0.5) : size.font;
  const line = compact ? Math.round(size.line * 0.5) : size.line;
  return (
    <View className="flex-1 items-center justify-center overflow-hidden" pointerEvents="box-none" style={{ paddingHorizontal: compact ? 8 : 28, gap: 18 }}>
      <StoryBackdrop bg={story.bg} />
      {story.text ? (
        <View pointerEvents="none">
          <Txt round className="text-center" numberOfLines={compact ? 5 : undefined} style={{ color: look.ink, fontSize: font, lineHeight: line }}>
            {story.text}
          </Txt>
        </View>
      ) : null}
      {story.quote && !compact ? (
        <View className="w-full" style={{ maxWidth: 440, maxHeight: "70%" }}>
          <QuoteCard id={story.quote} depth={0} />
        </View>
      ) : story.quote ? (
        <View pointerEvents="none">
          <Txt className="text-[11px] font-bold" style={{ color: look.ink }}>
            投稿の紹介
          </Txt>
        </View>
      ) : null}
    </View>
  );
}
