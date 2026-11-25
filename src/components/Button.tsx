import { StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import { useSay } from "@/lib/tone";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha } from "@/theme/themes";
import { Kick } from "./Flair";
import { Icon, type IconName } from "./icons/Icon";
import { MOTION, Squish } from "./motion";
import { Txt } from "./Txt";

type Variant =
  /** 炎のオレンジで塗る（主ボタン）。左下の角だけ尖らせた Noroshi の形 */
  | "primary"
  /** 薄い地（普通のボタン、選ばれていないフィルタ） */
  | "outline"
  /** オレンジで塗る（選択中のフィルタ） */
  | "selected"
  /** 薄いオレンジの地＋オレンジの文字（＋ 追加 など） */
  | "accent";

type Props = Omit<PressableProps, "children" | "style"> & {
  label: string;
  /** ラベルの前に出すアイコン */
  icon?: IconName;
  variant?: Variant;
  size?: "sm" | "md" | "lg";
  style?: StyleProp<ViewStyle>;
  /**
   * 増えるたびに、ボタンがぷにっと弾み、アイコンがぽんと跳ねる（フォローが本当に「フォロー中」になったときなど）。
   * 渡さないボタンには、動きの入れものを置かない
   */
  celebrate?: number;
  /** 横の余白とすき間をつめる（1 行にいくつも並べる、幅のせまい段で文字が切れないように） */
  compact?: boolean;
  /** 文字を大きくする設定での上限（見出しの右など、決まった幅の枠に置くとき。渡さなければ本文と同じ） */
  maxFontSizeMultiplier?: number;
};

const HEIGHT = { sm: 30, md: 36, lg: 46 };
const FONT = { sm: "text-[12.5px]", md: "text-[14px]", lg: "text-[15.5px]" };

/** 角の丸いボタン。押すと沈み、離すとばねで弾んで戻る（motion.tsx の Squish） */
export function Button({ label, icon, variant = "outline", size = "md", disabled, style, celebrate, compact, maxFontSizeMultiplier, ...rest }: Props) {
  const { colors, light } = useTheme();
  // アプリの口調（設定）。よく出るボタンの文だけを変える（lib/toneTable.ts）
  const say = useSay();
  const filled = variant === "primary" || variant === "selected";
  const r = HEIGHT[size] / 2;
  // 大きさを渡されたか（中身をその大きさいっぱいに広げるか）
  const flat = StyleSheet.flatten(style) ?? {};
  const sized = flat.height != null || flat.minHeight != null || flat.flex != null || flat.flexGrow != null || flat.alignSelf === "stretch" || celebrate !== undefined;

  const glyph = icon ? <Icon name={icon} size={size === "sm" ? 15 : 18} tone={filled ? "panel" : variant === "accent" ? "accent" : "fg"} weight={2.2} /> : null;
  const button = (
    <Squish
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      to={disabled ? 1 : MOTION.press}
      // 弾む入れもので包むときは、位置・大きさ（style）は入れものに付け、ボタンはその中いっぱいに広げる
      style={[{ opacity: disabled ? 0.45 : 1 }, celebrate === undefined ? style : { flexGrow: 1 }]}
      faceStyle={({ pressed }) => ({
        // 高さは下限だけ（文字を大きくする設定で、文字がはみ出さないように）
        minHeight: HEIGHT[size],
        // Squish は中身に flexGrow: 1 を付ける。iPhone（Yoga）は、高さの決まっていない縦の並びの中でも、それで空いている高さいっぱいまで伸ばし、
        // 空の画面のボタンが画面の下まで縦長になっていた（Web 版では起きない。CLAUDE.md 10-103・10-113 章）。
        // 高さ・広がり（height・flex など）を渡されていないボタンは中身の高さのまま。渡されたボタンは今までどおりその大きさいっぱいに塗る
        ...(sized ? null : { flexGrow: 0 }),
        paddingHorizontal: compact ? 10 : size === "sm" ? 12 : 16,
        // 文字を大きくしたとき、文字が下の厚いふちに付かないよう上下にも少しあける（ふだんの大きさでは高さの下限のほうが大きいので変わらない）
        paddingVertical: size === "sm" ? 4 : 6,
        flexDirection: "row",
        gap: compact ? 4 : 6,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: r,
        borderBottomLeftRadius: variant === "primary" ? 8 : r,
        backgroundColor: filled ? (pressed ? colors.deep : colors.accent) : variant === "accent" ? (pressed ? withAlpha(colors.accent, 0.22) : colors.soft) : pressed ? colors.line : colors.chip,
        // ぷっくり：下に厚み（濃いふち）を付ける（2026-11-01。ぼかした影はやめた。投稿の「もちもち」と同じ形）
        borderBottomWidth: size === "sm" ? 2.5 : 3.5,
        borderBottomColor: filled
          ? mixColor(colors.accent, "#000000", 0.22)
          : variant === "accent"
            ? mixColor(colors.soft, colors.accent, 0.4)
            : mixColor(colors.chip, colors.fg, light ? 0.1 : 0.16),
      })}
      {...rest}
    >
      {glyph && celebrate !== undefined ? (
        <Kick fire={celebrate} kind="bump">
          {glyph}
        </Kick>
      ) : (
        glyph
      )}
      {label ? (
        <Txt tone={filled ? "panel" : variant === "accent" ? "accent" : "fg"} className={`${FONT[size]} font-bold`} numberOfLines={1} maxFontSizeMultiplier={maxFontSizeMultiplier} style={LABEL}>
          {say(label)}
        </Txt>
      ) : null}
    </Squish>
  );
  if (celebrate === undefined) return button;
  return (
    <Kick fire={celebrate} kind="nudge" style={[style, ROW]}>
      {button}
    </Kick>
  );
}

const ROW: ViewStyle = { flexDirection: "row" };
/** 幅が足りないときは、はみ出さずに「…」で切る（横に並ぶ段・決まった幅の枠の中） */
const LABEL = { flexShrink: 1, minWidth: 0 } as const;
