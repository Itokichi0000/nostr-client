// 遊び機能「壁紙」（wallpaper・初期オフ）：ホームのタイムラインの地（NoteList のうしろ）に、選んだ模様をうすく敷く。
// 着せ替え（useSkin）はそのまま。投稿のカード・行の地は今までどおりなので、文字の読みやすさは変わらない（模様はとてもうすい）。
// 模様は SVG の Pattern・グラデーション（react-native-svg。絵の部品は足していない）。押せない・動かない。
// 選ぶのは設定 →「遊び機能」→「壁紙」の下（components/settings/play/wallpaper.tsx。値は lib/play/opts.ts の wallpaper.pattern）
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Path, Pattern, Rect, Stop } from "react-native-svg";

import { usePlay } from "@/lib/play/flags";
import { usePlayOpt } from "@/lib/play/opts";
import { useSvgId } from "@/lib/svgId";
import { useTheme } from "@/theme/ThemeProvider";

export type WallpaperId = "dots" | "grid" | "sky" | "smoke" | "stripes";

/** 模様の一覧（名前は出すところで t() を通す。英語の訳は src/i18n/en/playScene2.ts） */
export const WALLPAPERS: { id: WallpaperId; label: string }[] = [
  { id: "dots", label: "ドット" }, // i18n-ignore
  { id: "grid", label: "方眼" }, // i18n-ignore
  { id: "stripes", label: "しま" }, // i18n-ignore
  { id: "sky", label: "空" }, // i18n-ignore
  { id: "smoke", label: "けむり" }, // i18n-ignore
];

const isWallpaper = (v: string): v is WallpaperId => WALLPAPERS.some((w) => w.id === v);

export function useWallpaperChoice(): WallpaperId {
  const v = usePlayOpt<string>("wallpaper", "pattern", "dots");
  return isWallpaper(v) ? v : "dots";
}

/** NoteList のいちばん下に置く（オフなら何も描かない） */
export function Wallpaper() {
  const on = usePlay("wallpaper");
  return on ? <Face /> : null;
}

function Face() {
  const id = useWallpaperChoice();
  return (
    <View testID={`wallpaper-${id}`} pointerEvents="none" style={StyleSheet.absoluteFill}>
      <WallpaperArt id={id} />
    </View>
  );
}

/** 模様そのもの（設定の見本でも使う） */
export function WallpaperArt({ id }: { id: WallpaperId }) {
  const { colors, light } = useTheme();
  const pid = useSvgId("wall");
  // 暗いテーマでは、少しだけ濃く（暗い地では同じ濃さでも見えにくい）
  const ink = light ? 0.07 : 0.09;
  return (
    <Svg width="100%" height="100%">
      <Defs>
        {id === "dots" ? (
          <Pattern id={pid} width={18} height={18} patternUnits="userSpaceOnUse">
            <Circle cx={9} cy={9} r={1.6} fill={colors.fg} fillOpacity={ink * 1.4} />
          </Pattern>
        ) : id === "grid" ? (
          <Pattern id={pid} width={22} height={22} patternUnits="userSpaceOnUse">
            <Path d="M22 0H0V22" fill="none" stroke={colors.fg} strokeOpacity={ink} strokeWidth={1} />
          </Pattern>
        ) : id === "stripes" ? (
          <Pattern id={pid} width={16} height={16} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <Rect width={6} height={16} fill={colors.accent} fillOpacity={ink * 0.8} />
          </Pattern>
        ) : id === "smoke" ? (
          <Pattern id={pid} width={180} height={180} patternUnits="userSpaceOnUse">
            <Circle cx={40} cy={50} r={26} fill={colors.sub} fillOpacity={ink * 0.7} />
            <Circle cx={62} cy={34} r={18} fill={colors.sub} fillOpacity={ink * 0.6} />
            <Circle cx={130} cy={130} r={30} fill={colors.sub} fillOpacity={ink * 0.6} />
            <Circle cx={152} cy={112} r={16} fill={colors.sub} fillOpacity={ink * 0.5} />
            <Circle cx={118} cy={46} r={8} fill={colors.sub} fillOpacity={ink * 0.5} />
          </Pattern>
        ) : (
          <LinearGradient id={pid} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.accent} stopOpacity={light ? 0.14 : 0.18} />
            <Stop offset="0.55" stopColor={colors.accent} stopOpacity={0.04} />
            <Stop offset="1" stopColor={colors.accent} stopOpacity={0} />
          </LinearGradient>
        )}
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${pid})`} />
    </Svg>
  );
}
