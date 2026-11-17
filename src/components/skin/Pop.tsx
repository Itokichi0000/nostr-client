// 着せ替え（theme/skins.ts）の、ポップの仲間の小さな部品：太い線の丸いボタン・札の線。
// 「いつもの」（もちもち）のときは前の見た目（淡い地の丸）で描く
import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";

import { PaletteScope, useSkin, useTheme } from "@/theme/ThemeProvider";
import { mixColor, type Theme } from "@/theme/themes";
import { Icon, type IconName } from "../icons/Icon";
import { Txt } from "../Txt";

/**
 * 明るい色の地（人ごとの色のカード・自分の吹き出し）の上で読めるよう、文字を濃くした色。
 * 夜の着せ替えでも、淡い地の上は濃い文字にする（PaletteScope に渡す）
 */
const paperThemes = new Map<string, Theme>();
export function paperTheme(colors: Theme["colors"]): Theme {
  const key = `${colors.accent}:${colors.fg}`;
  let t = paperThemes.get(key);
  if (!t) {
    t = { id: "light", label: "paper", light: true, colors: { ...colors, fg: "#16131c", sub: "#4f4858", chip: "#ffffff", line: "#e6dfcf", panel: "#ffffff" } };
    paperThemes.set(key, t);
  }
  return t;
}

/** ずらした影の長さ（一覧のカード。投稿のカードより 1 つ短く） */
export function usePopShadow(): number {
  const { skin } = useSkin();
  return Math.max(2, skin.shadow - 1);
}

/**
 * 一覧の 1 行をポップのカードにする形（太い線・ずらした影・角の丸み）。もちもちのときは null。
 * ずらした影の分だけ右と下をあける（marginRight・marginBottom）。fill を渡すとその地の色
 */
export function usePopCard(opts: { fill?: string; radius?: number; inset?: number } = {}): ViewStyle | null {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  const s = usePopShadow();
  if (!pop) return null;
  const side = opts.inset ?? 12;
  return {
    marginLeft: side,
    marginRight: side + s,
    marginTop: 6,
    marginBottom: 6 + s,
    borderRadius: Math.min(skin.radius, opts.radius ?? 18),
    backgroundColor: opts.fill ?? colors.panel,
    borderWidth: chipLine + 0.5,
    borderColor: skin.ink,
    boxShadow: `${s}px ${s}px 0 ${skin.shadowColors[0]}`,
  };
}

/** 未読のカードの地（ポップ）：昼は白に黄をうすく、夜は紫の地にピンクをうすく混ぜる（夜に黄を混ぜると茶色く濁る） */
export function usePopUnreadFill(): string {
  const { colors } = useTheme();
  const { skin, dark } = useSkin();
  return dark ? mixColor(colors.panel, colors.accent, 0.2) : mixColor(colors.panel, skin.hi.tab, 0.32);
}

/** 未読の数の札。ポップは黄の地に太い線、もちもちはアクセントの丸 */
export function CountBadge({ n, muted }: { n: number; muted?: boolean }) {
  const { pop, skin, chipLine } = useSkin();
  const text = n > 99 ? "99+" : `${n}`;
  if (pop)
    return (
      <View
        style={{
          minWidth: 24,
          height: 24,
          paddingHorizontal: 6,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: muted ? skin.hi.tag : skin.hi.tab,
          borderWidth: chipLine,
          borderColor: skin.ink,
          boxShadow: muted ? undefined : `2px 2px 0 ${skin.ink}`,
        }}
      >
        <Txt className="text-[11.5px] font-bold" style={{ color: skin.hi.hiText }} maxFontSizeMultiplier={1.2}>
          {text}
        </Txt>
      </View>
    );
  return (
    <View className={`min-w-[22px] items-center rounded-full px-[6px] py-[2px] ${muted ? "bg-sub" : "bg-accent"}`}>
      <Txt tone="panel" className="text-[11.5px] font-bold" maxFontSizeMultiplier={1.2}>
        {text}
      </Txt>
    </View>
  );
}

/** 小さなお知らせの帯（暗号化の説明・リクエストの説明・あとで知らせるなど）。ポップは淡い黄の地に太い線 */
export function Notice({ icon, children, right, onPress, label, style }: { icon?: IconName; children: ReactNode; right?: ReactNode; onPress?: () => void; label?: string; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  const box: ViewStyle = pop
    ? { borderRadius: 14, backgroundColor: skin.hi.tag, borderWidth: chipLine, borderColor: skin.ink }
    : { borderRadius: 14 };
  const inner = (
    <>
      {icon ? <Icon name={icon} size={15} color={pop ? skin.hi.hiText : undefined} tone={pop ? undefined : "accent"} weight={pop ? 2.5 : 2.2} /> : null}
      {/* ポップは淡い地なので、夜でも濃い文字で（中の Txt の tone をそのまま使えるように） */}
      {pop ? (
        <PaletteScope theme={paperTheme(colors)} style={{ flex: 1, minWidth: 0 }}>
          {children}
        </PaletteScope>
      ) : (
        <View className="flex-1" style={{ minWidth: 0 }}>
          {children}
        </View>
      )}
      {right}
    </>
  );
  const cls = `mx-[16px] mb-[8px] flex-row items-center gap-[8px] px-[12px] py-[9px] ${pop ? "" : "bg-soft"}`;
  if (onPress)
    return (
      // 関数の style に地の色を書かない（10-14 章）。地は決まった style で渡す
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className={cls} style={[box, style]}>
        {inner}
      </Pressable>
    );
  return (
    <View className={cls} style={[box, style]}>
      {inner}
    </View>
  );
}

/** ポップのときの線（札・ボタン）。もちもちのときは何も足さない */
export function usePopEdge(shadow = false): ViewStyle | null {
  const { pop, skin, chipLine } = useSkin();
  if (!pop) return null;
  return { borderWidth: chipLine, borderColor: skin.ink, ...(shadow ? { boxShadow: `2px 2px 0 ${skin.ink}` } : null) };
}

/** 丸いアイコンのボタン（見出しのさがす・設定など）。ポップは白い地に太い線とずらした影 */
export function RoundIconButton({
  icon,
  label,
  onPress,
  size = 32,
  children,
  style,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  size?: number;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.7 : 1,
        },
        pop
          ? { backgroundColor: colors.panel, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}` }
          : { backgroundColor: colors.chip },
        style,
      ]}
    >
      <Icon name={icon} size={Math.round(size * 0.53)} tone="fg" weight={pop ? 2.6 : 2.3} />
      {children}
    </Pressable>
  );
}
