// ハイライトのまとまりの丸い表紙（プロフィールの列・作る画面・見る画面の上で使う）。
// まわりの輪はまとまりの色のグラデーション（src/theme/highlightLook.ts。色がなければ d から決めた色）。
// 中は、表紙の絵（image タグ）があればそれ、なければ 1 つ目の写真・動画の表紙、それもなければ色のグラデーションの地に絵文字か名前の頭文字。
// count を渡すと右下に件数の札、fresh なら右上に「NEW」の札（一覧の行に並ぶので、動きは付けない）
import { Image } from "expo-image";
import { useMemo } from "react";
import { View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { isMediaUrl } from "@/lib/mediaUrl";
import { useSvgId } from "@/lib/svgId";
import { useNote } from "@/nostr/eventCache";
import { coverOf, highlightStory } from "@/nostr/storyHighlights";
import { highlightColor } from "@/theme/highlightLook";
import { useTheme } from "@/theme/ThemeProvider";

const stops = (colors: readonly string[]) => colors.map((c, i) => <Stop key={`${c}-${i}`} offset={colors.length > 1 ? i / (colors.length - 1) : 0} stopColor={c} />);

/** 表紙の丸（外のグラデーションの輪つき）。size は輪の外の大きさ、color は色の id */
export function HighlightCover({
  owner,
  image,
  firstId,
  title,
  size,
  color,
  emoji,
  count,
  fresh,
}: {
  owner: string;
  image?: string;
  firstId?: string;
  title: string;
  size: number;
  color: string;
  emoji?: string;
  count?: number;
  fresh?: boolean;
}) {
  const { colors } = useTheme();
  const look = highlightColor(color);
  const ringId = useSvgId("hlring");
  const fillId = useSvgId("hlfill");
  // 表紙の絵がないときだけ、1 つ目を読む
  const first = useNote(image ? undefined : firstId);
  // 描くたびに読み直さない（他人が書いたタグを毎回 parseStory に通さない）
  const story = useMemo(() => (image ? null : highlightStory(first, owner)), [image, first, owner]);
  const pic = image ?? (story ? coverOf(story) : undefined);
  const stroke = size >= 80 ? 3.5 : 2.5;
  const inner = size - Math.round(stroke * 2 + 5);
  const glyph = emoji ?? [...title][0] ?? "";
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ position: "absolute", top: 0, left: 0 }}>
        <Defs>
          <LinearGradient id={ringId} x1="0" y1="1" x2="1" y2="0">
            {stops(look.colors)}
          </LinearGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2 - stroke / 2} fill="none" strokeWidth={stroke} stroke={`url(#${ringId})`} />
      </Svg>
      <View style={{ width: inner, height: inner, borderRadius: inner / 2, overflow: "hidden", backgroundColor: colors.chip, alignItems: "center", justifyContent: "center" }}>
        {pic && isMediaUrl(pic) ? (
          <Image source={pic} style={{ width: inner, height: inner }} contentFit="cover" enforceEarlyResizing cachePolicy="disk" transition={0} />
        ) : (
          <>
            {/* svg は View で包む（Web で、あとの文字より上に描かれないように。10-94 章） */}
            <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, width: inner, height: inner }}>
              <Svg width={inner} height={inner}>
                <Defs>
                  <LinearGradient id={fillId} x1="0" y1="1" x2="1" y2="0">
                    {stops(look.colors)}
                  </LinearGradient>
                </Defs>
                <Rect x={0} y={0} width={inner} height={inner} fill={`url(#${fillId})`} />
              </Svg>
            </View>
            <Txt
              maxFontSizeMultiplier={1}
              className="font-bold"
              style={{ fontSize: Math.round(inner * (emoji ? 0.46 : 0.38)), lineHeight: Math.round(inner * (emoji ? 0.62 : 0.5)), color: "#fff", textShadowColor: "rgba(0,0,0,0.25)", textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } }}
            >
              {glyph}
            </Txt>
          </>
        )}
      </View>
      {count !== undefined && count > 0 ? (
        <View
          pointerEvents="none"
          testID="highlight-count"
          style={{
            position: "absolute",
            right: -2,
            bottom: -1,
            minWidth: 20,
            height: 20,
            paddingHorizontal: 5,
            borderRadius: 10,
            borderWidth: 2,
            borderColor: colors.page,
            backgroundColor: look.colors[look.colors.length - 1],
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Txt maxFontSizeMultiplier={1} className="font-bold" style={{ fontSize: 10.5, lineHeight: 13, color: "#fff" }}>
            {count > 99 ? "99+" : String(count)}
          </Txt>
        </View>
      ) : null}
      {fresh ? (
        <View pointerEvents="none" testID="highlight-new" className="bg-hot" style={{ position: "absolute", right: -4, top: -2, height: 17, paddingHorizontal: 5, borderRadius: 9, borderWidth: 2, borderColor: colors.page, alignItems: "center", justifyContent: "center" }}>
          <Txt maxFontSizeMultiplier={1} className="font-bold" style={{ fontSize: 9, lineHeight: 11, color: "#fff" }}>
            {t("NEW")}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}
