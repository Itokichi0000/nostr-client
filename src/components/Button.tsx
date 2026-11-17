import { type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import { useSay } from "@/lib/tone";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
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
};

const HEIGHT = { sm: 30, md: 36, lg: 46 };
const FONT = { sm: "text-[12.5px]", md: "text-[14px]", lg: "text-[15.5px]" };

/** 角の丸いボタン。押すと沈み、離すとばねで弾んで戻る（motion.tsx の Squish） */
export function Button({ label, icon, variant = "outline", size = "md", disabled, style, celebrate, ...rest }: Props) {
  const { colors, light } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  // アプリの口調（設定）。よく出るボタンの文だけを変える（lib/toneTable.ts）
  const say = useSay();
  const filled = variant === "primary" || variant === "selected";
  const r = HEIGHT[size] / 2;

  const glyph = icon ? <Icon name={icon} size={size === "sm" ? 15 : 18} tone={filled ? "panel" : variant === "accent" ? "accent" : "fg"} weight={2.2} /> : null;
  const button = (
    <Squish
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      to={disabled ? 1 : MOTION.press}
      // 弾む入れもので包むときは、位置・大きさ（style）は入れものに付け、ボタンはその中いっぱいに広げる
      style={[{ opacity: disabled ? 0.45 : 1 }, celebrate === undefined ? style : { flexGrow: 1 }]}
      faceStyle={({ pressed }) => pop ? {
        // ポップ：太い線のボタン。主ボタン・選んでいるものは塗って、右下へずらした影（押すと影の分だけ沈む）
        minHeight: HEIGHT[size],
        // 太い線の分だけ、左右の余白はつめる（375 の幅のプロフィールで「メッセージ」が切れないように）
        paddingHorizontal: size === "sm" ? 10 : 12,
        flexDirection: "row",
        gap: 5,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: Math.min(r, 14),
        borderBottomLeftRadius: variant === "primary" ? 5 : Math.min(r, 14),
        borderWidth: chipLine,
        borderColor: skin.ink,
        backgroundColor: filled ? colors.accent : variant === "accent" ? colors.soft : pressed ? colors.chip : colors.panel,
        boxShadow: filled && !pressed ? `2.5px 2.5px 0 ${skin.ink}` : undefined,
        transform: filled && pressed ? [{ translateX: 2 }, { translateY: 2 }] : undefined,
      } : ({
        // 高さは下限だけ（文字を大きくする設定で、文字がはみ出さないように）
        minHeight: HEIGHT[size],
        paddingHorizontal: size === "sm" ? 12 : 16,
        flexDirection: "row",
        gap: 6,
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
        <Txt tone={filled ? "panel" : variant === "accent" ? "accent" : "fg"} className={`${FONT[size]} font-bold`} numberOfLines={1}>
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
