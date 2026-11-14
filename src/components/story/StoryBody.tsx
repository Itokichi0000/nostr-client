// けむり（ストーリー）の中身：写真とひとこと、文字だけのもの（地の色・文字の大きさ）、紹介している投稿のカード。
// 見る画面（story/[pubkey].tsx）・作る画面の見本（story-new.tsx）・記録（story-archive.tsx）で同じものを使う。
// 押す場所（前・次）はこの下に置くので、カードのほかは押されない（pointerEvents）
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";

import { Avatar } from "@/components/Avatar";
import { QuoteCard } from "@/components/note/NoteContent";
import { Txt } from "@/components/Txt";
import { displayName, readable } from "@/lib/format";
import { useSvgId } from "@/lib/svgId";
import { bytesToDataUri, fetchDecrypted } from "@/lib/upload";
import { useNote } from "@/nostr/eventCache";
import type { Story } from "@/nostr/stories";
import { useTheme } from "@/theme/ThemeProvider";
import { storyBg, STORY_TEXT_SIZES } from "@/theme/storyLook";
import { t } from "@/i18n";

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
  if (story.from) return <ResharedStory story={story} uri={uri} compact={compact} onReady={onReady} />;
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
            accessibilityLabel={story.text ? t("写真：{text}", { text: story.text }) : t("写真")}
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
            {t("投稿の紹介")}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}

/**
 * 載せたものが、本当にその人の Kemuri か。元（q タグ）を取り寄せて署名を確かめ、書いた人と中身（写真の URL・文）が
 * 合うときだけ true。noroshi-from の人と中身は載せた人が書くので、そのまま信じると、他人の名前とアイコンで
 * 作り話を出せた。元を読み込み中は undefined、見つからない・合わないときは false
 */
function useReshareOrigin(story: Story): boolean | undefined {
  const original = useNote(story.quote);
  if (!story.quote || !story.from) return false;
  if (original === undefined) return undefined;
  if (!original || original.pubkey !== story.from.pubkey) return false;
  if (story.image) return imageUrlOf(original) === story.image.url;
  return original.content.slice(0, 500) === (story.from.text ?? "");
}

const imageUrlOf = (e: NDKEvent) => e.tags.find((t) => t[0] === "imeta")?.find((v) => v.startsWith("url "))?.slice(4);

/**
 * ほかの人の Kemuri を載せたもの（Instagram の「ストーリーズに追加」と同じ見せ方）：
 * 夜の地の真ん中に、元の Kemuri を少し傾けたカードで置き、左上に元の人のアイコンと名前。載せた人のひとことは下に
 */
function ResharedStory({ story, uri, compact, onReady }: { story: Story; uri: string | null; compact: boolean; onReady?: () => void }) {
  const from = story.from!;
  const origin = useReshareOrigin(story);
  const profile = useProfileValue(origin ? from.pubkey : undefined);
  // 元を確かめられたときだけ、元の人の名前とアイコンを出す
  const name = origin ? displayName(profile, from.pubkey) : origin === undefined ? t("確かめています…") : t("元を確かめられない Kemuri");
  const look = storyBg(story.bg);
  const size = STORY_TEXT_SIZES.find((s) => s.id === (story.size ?? "m")) ?? STORY_TEXT_SIZES[1];
  const scale = compact ? 0.45 : 0.72;
  return (
    <View
      className="flex-1 items-center justify-center overflow-hidden"
      pointerEvents="none"
      accessibilityLabel={t("{what} を載せたもの", { what: origin ? t("{name} の Kemuri", { name }) : t("元を確かめられない Kemuri") }) + (story.text ? t("：{text}", { text: story.text }) : "")}
    >
      <StoryBackdrop bg="night" />
      <View
        style={{
          width: `${Math.round(scale * 100)}%`,
          aspectRatio: 9 / 16,
          maxHeight: compact ? "92%" : "80%",
          borderRadius: compact ? 10 : 22,
          overflow: "hidden",
          borderWidth: compact ? 1.5 : 3,
          borderColor: "#fff",
          transform: [{ rotate: "-3deg" }],
          backgroundColor: "#000",
        }}
      >
        {story.image ? (
          <Image source={uri ? { uri } : undefined} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={compact ? 0 : 160} onLoad={onReady} onError={onReady} accessibilityLabel={t("載せた Kemuri の写真")} />
        ) : (
          <View className="flex-1 items-center justify-center" style={{ paddingHorizontal: compact ? 6 : 18 }}>
            <StoryBackdrop bg={story.bg} />
            {from.text ? (
              <Txt round className="text-center" numberOfLines={compact ? 4 : 10} style={{ color: look.ink, fontSize: Math.round(size.font * (compact ? 0.4 : 0.72)), lineHeight: Math.round(size.line * (compact ? 0.4 : 0.72)) }}>
                {from.text}
              </Txt>
            ) : null}
          </View>
        )}
        {/* 元の人：Instagram と同じく、カードの左上に小さく */}
        <View
          className="absolute left-[8px] top-[8px] flex-row items-center gap-[5px] rounded-full pr-[8px]"
          style={{ backgroundColor: "rgba(0,0,0,0.45)", padding: compact ? 2 : 3 }}
        >
          {origin ? <Avatar pubkey={from.pubkey} size={compact ? 14 : 22} /> : null}
          <Txt className={`${compact ? "text-[8px]" : "text-[12px]"} font-bold`} style={{ color: "#fff", maxWidth: compact ? 60 : 160 }} numberOfLines={1}>
            {name}
          </Txt>
        </View>
      </View>
      {story.text && !compact ? (
        <View className="absolute bottom-[24px] left-[16px] right-[16px] rounded-[16px] px-[14px] py-[10px]" style={{ backgroundColor: "rgba(0,0,0,0.45)" }}>
          <Txt className="text-[15px] leading-[22px]" style={{ color: "#fff" }}>
            {story.text}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}
