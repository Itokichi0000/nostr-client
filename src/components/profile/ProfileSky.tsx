// その人の丘とけむり（のろし台）。バナー画像があればそれを、なければ時刻の空と丘を描く
import { Image } from "expo-image";
import { useMemo } from "react";
import { Pressable } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { useNow } from "@/lib/clock";
import { imageFade, markImageShown } from "@/lib/imageFade";
import { skyAt } from "@/lib/sky";
import { useSvgId } from "@/lib/svgId";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

/** その人の丘とけむり（のろし台）。バナー画像がなければ空と丘を描き、今週の投稿が多いほどけむりが高い */
export function ProfileSky({
  banner,
  weekly,
  onPress,
  ground,
  height = 140,
}: {
  banner?: string;
  weekly: number;
  onPress: () => void;
  /** 丘の手前の地の色（なければ panel） */
  ground?: string;
  /** 高さ（形ごとに、幅から決める） */
  height?: number;
}) {
  const H = height;
  const { colors } = useTheme();
  const now = useNow();
  const sky = useMemo(() => skyAt(new Date(now * 1000)), [now]);
  const puffs = Math.min(8, Math.ceil(weekly / 3));
  const gid = useSvgId("psky");
  return (
    <Pressable
      accessibilityRole={banner ? "imagebutton" : undefined}
      accessibilityLabel={banner ? t("バナー画像を拡大") : t("今週 {n} 件の投稿", { n: weekly })}
      disabled={!banner}
      onPress={onPress}
      style={{ height: H }}
      className="overflow-hidden bg-chip"
    >
      {banner ? (
        <Image source={banner} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={imageFade(banner)} onLoad={() => markImageShown(banner)} />
      ) : (
        <Svg width="100%" height={H} viewBox="0 0 390 150" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              {sky.stops.map((c, i) => (
                <Stop key={c} offset={i / (sky.stops.length - 1)} stopColor={c} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={390} height={150} fill={`url(#${gid})`} />
          {Array.from({ length: puffs }, (_, i) => (
            <Circle key={i} cx={262 + Math.sin(i * 1.3) * 6} cy={100 - i * 12} r={4 + i * 1.4} fill="#f6efff" opacity={0.85 - i * 0.08} />
          ))}
          <Path d="M0 128 Q120 96 262 108 Q330 114 390 98 V150 H0Z" fill={sky.mid} />
          <Path d="M262 98 C269 106 269 113 262 117 C255 113 255 106 262 98Z" fill="#ff8a3d" />
          <Path d="M262 107 C265 110 265 113 262 116 C259 113 259 110 262 107Z" fill="#ffd166" />
          <Path d="M0 142 Q160 130 390 144 V150 H0Z" fill={ground ?? colors.panel} />
        </Svg>
      )}
    </Pressable>
  );
}

