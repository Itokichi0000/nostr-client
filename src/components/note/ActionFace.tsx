// 投稿の下のボタン（返信・リポスト・リアクション・Zap・⋯）の見た目。形は設定で選ぶ（theme/postLook.ts の ACTION_STYLES）。
// 押す・長押しの動きは NoteRow.tsx の Action が受け持ち、ここは見た目だけを描く（設定画面の見本にもそのまま使う）
import type { ReactNode } from "react";
import { View, type TextStyle, type ViewStyle } from "react-native";
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, Stop } from "react-native-svg";

import { useSvgId } from "@/lib/svgId";
import { comicInk, NEON_INK, neonOf, SHU } from "@/theme/designThemes";
import { FONT_MINCHO_BOLD, FONT_MONO } from "@/theme/fonts";
import { ACTION_COLORS, ACTION_PASTELS, type ActionKind, type ActionStyleId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha, type Theme } from "@/theme/themes";
import { Icon, type IconName } from "../icons/Icon";
import { Kick, useRiseCount } from "../Flair";
import { Bump } from "../motion";
import { Txt } from "../Txt";
// 細かい動き：数が変わったら、数の字がふわっと入れ替わる
import { RollingCount } from "./RollingCount";

type Props = {
  look: ActionStyleId;
  kind: ActionKind;
  icon: IconName;
  /** アイコンの代わりに出すもの（自分が送ったリアクションなど） */
  glyph?: ReactNode;
  count?: string;
  /** 自分が済ませた（リポスト済み・Zap 済みなど） */
  active?: boolean;
  /** 押している・マウスを乗せている */
  lit?: boolean;
  /** true になった瞬間に弾む */
  bump?: boolean;
};

/** 済んだとき地を濃い色で塗る形か（その上に出す印は白で描く） */
export const fillsWhenActive = (look: ActionStyleId) => look === "pastel" || look === "puff" || look === "candy" || look === "mochi";

/** リアクション済みのボタンに出す「＋」の色（済んだときの地の上で見える色） */
export function plusInk(look: ActionStyleId, theme: Theme): string {
  const { colors, light } = theme;
  switch (look) {
    case "window":
    case "terminal":
      return colors.panel;
    case "news":
      return colors.hot;
    case "neon":
      return NEON_INK;
    case "rpg":
      return colors.accent;
    case "washi":
    case "comic":
      return "#ffffff";
    default:
      return fillsWhenActive(look) ? "#fff" : light ? ACTION_COLORS.react : withAlpha(ACTION_COLORS.react, 0.95);
  }
}

/** ボタンの並びの入れもの（すっきりは横に広げ、新聞は表のように同じ幅で。ほかは詰めて間を均等に） */
const ROW_SIMPLE: ViewStyle = { maxWidth: 520 };
const ROW_NEWS: ViewStyle = { maxWidth: 440 };
const ROW_TALL: ViewStyle = { maxWidth: 420, justifyContent: "space-between", gap: 4, paddingTop: 6 };
const ROW_DEFAULT: ViewStyle = { maxWidth: 420, justifyContent: "space-between", gap: 4 };
const ROW_SHADOW: ViewStyle = { maxWidth: 420, justifyContent: "space-between", gap: 4, paddingRight: 3 };
export function actionRowStyle(look: ActionStyleId): ViewStyle {
  if (look === "simple") return ROW_SIMPLE;
  if (look === "news") return ROW_NEWS;
  if (look === "candy" || look === "puff") return ROW_TALL;
  // ずらした影の分だけ、右をあける
  if (look === "window" || look === "comic") return ROW_SHADOW;
  return ROW_DEFAULT;
}

/** ステッカーの傾き（ボタンごとに少しずつ違う向きに貼る） */
const TILT: Record<ActionKind, number> = { reply: -3, repost: 2.5, react: -2, zap: 3, more: -2 };

/** キャンディの明るい側と濃い側 */
const CANDY: Record<ActionKind, [string, string]> = {
  reply: ["#8cc4ff", "#3d8ff0"],
  repost: ["#7ee0ad", "#19b16a"],
  react: ["#ff9fb0", "#ff4f6a"],
  zap: ["#ffd27a", "#f7931a"],
  more: ["#e7e1ef", "#b9afc8"],
};

export function ActionFace({ look, kind, icon, glyph, count, active = false, lit = false, bump = false }: Props) {
  const { colors, light } = useTheme();
  const color = kind === "more" ? colors.sub : ACTION_COLORS[kind];
  const strong = active && kind !== "more";

  // ─── くせのあるデザイン（2026-11-02）。どれも Pop（リポストはくるっと回る）を通す ───
  if (look === "window") {
    // Sats-OS：角ばった枠。押す・乗せると橙の枠、済んだら橙に塗ってずらした影
    const fg = strong ? colors.panel : lit ? colors.accent : colors.fg;
    return (
      <View
        style={{
          height: 30,
          minWidth: 34,
          paddingHorizontal: count || glyph ? 7 : 6,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
          borderWidth: 2,
          borderColor: strong || lit ? colors.accent : colors.line,
          backgroundColor: strong ? colors.accent : "transparent",
          boxShadow: strong ? `2.5px 2.5px 0 ${colors.deep}` : undefined,
        }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={15} color={fg} weight={2.4} />}</Pop>
        {count ? <Count text={count} color={fg} size={12} font={MONO_BOLD} /> : null}
      </View>
    );
  }

  if (look === "terminal") {
    // ターミナル：[↩ 3] のかっこの文字。押す・乗せると操作の色、済んだら色を反転
    const c = strong ? colors.panel : lit ? color : kind === "more" ? colors.sub : colors.fg;
    return (
      <View
        style={{
          height: 28,
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
          paddingHorizontal: 2,
          borderRadius: 3,
          backgroundColor: strong ? color : lit ? withAlpha(color, 0.16) : "transparent",
        }}
      >
        <Txt maxFontSizeMultiplier={1.2} style={[MONO_BOLD, { fontSize: 13.5, color: c }]}>
          [
        </Txt>
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={14} color={c} weight={2.3} />}</Pop>
        {count ? <Count text={count} color={c} size={12.5} font={MONO_BOLD} /> : null}
        <Txt maxFontSizeMultiplier={1.2} style={[MONO_BOLD, { fontSize: 13.5, color: c }]}>
          ]
        </Txt>
      </View>
    );
  }

  if (look === "news") {
    // 新聞：細い縦の線で区切った表。済んだら赤いインクと下線
    const c = strong ? colors.hot : lit ? colors.fg : kind === "more" ? colors.sub : colors.fg;
    return (
      <View
        style={{
          height: 30,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
          paddingHorizontal: 6,
          borderLeftWidth: kind === "reply" ? 0 : 1,
          borderLeftColor: colors.line,
          backgroundColor: lit ? colors.chip : "transparent",
        }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={15} color={c} weight={strong ? 2.5 : 2} />}</Pop>
        {count ? <Count text={count} color={c} size={12.5} font={MINCHO_BOLD} /> : null}
        {strong ? <View pointerEvents="none" style={{ position: "absolute", left: 10, right: 10, bottom: 2, height: 2, backgroundColor: colors.hot }} /> : null}
      </View>
    );
  }

  if (look === "washi") {
    // 和紙：墨の丸。済んだら朱の判子のように塗る
    const shu = light ? SHU.light : SHU.dark;
    const ink = strong ? "#ffffff" : colors.fg;
    return (
      <View className="flex-row items-center" style={{ gap: 4 }}>
        <View
          style={{
            height: 32,
            minWidth: 32,
            paddingHorizontal: glyph ? 7 : 0,
            borderRadius: 16,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1.5,
            borderColor: strong ? shu : lit ? colors.fg : withAlpha(colors.fg, 0.5),
            backgroundColor: strong ? shu : lit ? colors.chip : "transparent",
          }}
        >
          <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={15} color={ink} weight={2} />}</Pop>
        </View>
        {count ? <Count text={count} color={strong ? shu : colors.fg} size={12.5} font={MINCHO_BOLD} /> : null}
      </View>
    );
  }

  if (look === "neon") {
    // ネオン：光る線のカプセル（操作ごとの色）。済んだら塗りつぶして暗い字
    const n = kind === "more" ? colors.sub : neonOf(kind, light);
    const fg = strong ? NEON_INK : n;
    return (
      <View
        style={{
          height: 30,
          minWidth: 34,
          paddingHorizontal: count || glyph ? 10 : 8,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
          borderRadius: 15,
          borderWidth: 1.5,
          borderColor: n,
          backgroundColor: strong ? n : lit ? withAlpha(n, 0.18) : "transparent",
        }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={15} color={fg} weight={2.3} />}</Pop>
        {count ? <Count text={count} color={fg} size={12.5} /> : null}
      </View>
    );
  }

  if (look === "rpg") {
    // RPG：コマンドの並び。押す・乗せる・済んだものには ▶ が付き、黄色（アクセント）になる
    const on = strong || lit;
    const c = on ? colors.accent : kind === "more" ? colors.sub : colors.fg;
    return (
      <View style={{ height: 30, flexDirection: "row", alignItems: "center", gap: 3, paddingLeft: 11, paddingRight: 3 }}>
        {on ? (
          <Txt maxFontSizeMultiplier={1} accessible={false} style={[MONO_BOLD, { position: "absolute", left: 0, fontSize: 11, color: colors.accent }]}>
            ▶
          </Txt>
        ) : null}
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={15} color={c} weight={2.4} />}</Pop>
        {count ? <Count text={count} color={c} size={12.5} font={MONO_BOLD} /> : null}
      </View>
    );
  }

  if (look === "comic") {
    // コミック：太い線と、右下を厚くしたずれた影。済んだら操作の色で塗る
    const ink = comicInk(light);
    const fg = strong ? "#ffffff" : colors.fg;
    return (
      <View
        style={{
          height: 33,
          minWidth: 38,
          paddingHorizontal: count || glyph ? 10 : 8,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
          borderRadius: 17,
          borderWidth: 2,
          borderRightWidth: 3.5,
          borderBottomWidth: 4,
          borderColor: ink,
          backgroundColor: strong ? color : lit ? (light ? ACTION_PASTELS[kind] : withAlpha(ACTION_PASTELS[kind], 0.3)) : colors.panel,
        }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={16} color={fg} weight={2.6} />}</Pop>
        {count ? <Count text={count} color={fg} size={13} font={HEAVY} /> : null}
      </View>
    );
  }

  if (look === "mochi") {
    // もちもち：下に厚み（濃いふち）のある、ぷっくりしたボタン。色は不透明に混ぜる（半透明を重ねない）
    const fg = strong ? "#fff" : color;
    const face = strong ? color : kind === "more" ? colors.chip : mixColor(colors.panel, color, (light ? 0.13 : 0.2) + (lit ? 0.08 : 0));
    const ledge = strong
      ? mixColor(color, "#000000", 0.22)
      : kind === "more"
        ? mixColor(colors.chip, colors.fg, light ? 0.1 : 0.16)
        : mixColor(colors.panel, color, light ? 0.36 : 0.42);
    return (
      <View
        className="h-[35px] flex-row items-center justify-center gap-[4px] rounded-full"
        style={{ minWidth: kind === "more" ? 38 : 42, paddingHorizontal: count ? 11 : 9, backgroundColor: face, borderBottomWidth: 3.5, borderBottomColor: ledge }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={17} color={fg} weight={2.4} />}</Pop>
        {count ? <Count text={count} color={fg} size={13} /> : null}
      </View>
    );
  }

  if (look === "pastel") {
    const fg = strong ? "#fff" : color;
    return (
      <View
        className="h-[30px] flex-row items-center justify-center gap-[4px] rounded-full"
        style={{
          minWidth: 34,
          paddingHorizontal: count ? 9 : 8,
          backgroundColor: strong ? color : kind === "more" ? colors.chip : withAlpha(color, (light ? 0.12 : 0.2) + (lit ? 0.1 : 0)),
        }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={16} color={fg} weight={2.2} />}</Pop>
        {count ? <Count text={count} color={fg} /> : null}
      </View>
    );
  }

  if (look === "smiley") {
    const c = strong || lit ? color : colors.sub;
    return (
      <View
        className="h-[32px] flex-row items-center gap-[3px] rounded-full px-[4px]"
        style={{ backgroundColor: lit ? withAlpha(color, 0.12) : "transparent" }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? (kind === "more" ? <Icon name="more" size={20} color={c} /> : <SmileyIcon kind={kind} color={c} active={strong} />)}</Pop>
        {count ? <Count text={count} color={c} /> : null}
      </View>
    );
  }

  if (look === "sticker") {
    const pastel = ACTION_PASTELS[kind];
    return (
      <View
        className="h-[30px] flex-row items-center justify-center gap-[4px] rounded-[10px]"
        style={{
          minWidth: 32,
          paddingHorizontal: count ? 8 : 6,
          borderWidth: 2,
          borderColor: colors.fg,
          backgroundColor: strong || lit ? (light ? pastel : withAlpha(pastel, 0.45)) : colors.panel,
          boxShadow: `2.5px 2.5px 0 ${light ? pastel : withAlpha(pastel, 0.5)}`,
          transform: [{ rotate: `${TILT[kind]}deg` }],
        }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={15} color={colors.fg} weight={2.3} />}</Pop>
        {count ? <Count text={count} color={colors.fg} /> : null}
      </View>
    );
  }

  if (look === "puff") {
    const fg = strong ? "#fff" : color;
    return (
      <View
        className="h-[34px] flex-row items-center justify-center gap-[3px]"
        style={{ minWidth: kind === "more" ? 38 : 46, paddingHorizontal: count ? 13 : 9, paddingTop: 3 }}
      >
        <Svg width="100%" height="100%" viewBox="0 0 58 36" preserveAspectRatio="none" style={{ position: "absolute", left: 0, top: 0 }} pointerEvents="none">
          <Path
            d="M12 33C5 33 2 28.5 3.5 24 1 20 3.8 14.5 9 14.5 9.5 8 15.5 4.5 21 7 24 2.5 33 2 37 7c5.5-2 11.5 2 11.5 7.5 6 .5 8.5 6 6 10 1.5 5-2.5 8.5-8 8.5z"
            fill={strong ? color : kind === "more" ? colors.chip : withAlpha(color, (light ? 0.13 : 0.22) + (lit ? 0.1 : 0))}
          />
        </Svg>
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={16} color={fg} weight={2.2} />}</Pop>
        {count ? <Count text={count} color={fg} /> : null}
        {strong ? (
          <Svg width={16} height={14} viewBox="0 0 16 14" style={{ position: "absolute", top: -9, right: 0 }} pointerEvents="none">
            <Circle cx={4} cy={10} r={3} fill={withAlpha(color, 0.45)} />
            <Circle cx={9} cy={6} r={2.4} fill={withAlpha(color, 0.3)} />
            <Circle cx={13} cy={2.6} r={1.8} fill={withAlpha(color, 0.18)} />
          </Svg>
        ) : null}
      </View>
    );
  }

  if (look === "candy") return <Candy kind={kind} icon={icon} glyph={glyph} count={count} on={strong} lit={lit} bump={bump} />;

  // すっきり（前の形）：線のアイコンだけ。押す・乗せると丸く色が付く
  const c = lit || active ? color : colors.sub;
  return (
    <View className="flex-row items-center">
      <View
        className="h-[32px] min-w-[32px] items-center justify-center rounded-full px-[6px]"
        style={{ marginLeft: -7, backgroundColor: lit ? withAlpha(color, 0.13) : "transparent" }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={18} color={c} weight={active ? 2.3 : 1.9} />}</Pop>
      </View>
      {count ? (
        <RollingCount value={count}>
          <Txt className="text-[12.5px] font-bold" style={{ color: c, marginLeft: -3 }}>
            {count}
          </Txt>
        </RollingCount>
      ) : null}
    </View>
  );
}

/**
 * 済んだ瞬間の動き：リポストはくるっと 1 回まわる（X のリポストと同じ）。ほかはぽんと弾む。
 * どちらも動くあいだだけ動きの部品を置く（10-63 章）
 */
function Pop({ kind, on, children }: { kind: ActionKind; on: boolean; children: ReactNode }) {
  const spins = useRiseCount(on && kind === "repost");
  if (kind === "repost")
    return (
      <Kick fire={spins} kind="spin" swap>
        {children}
      </Kick>
    );
  return <Bump on={on}>{children}</Bump>;
}

/** 数の書体（デザインのボタン）。一覧の行ごとに作らないよう、ここで 1 回だけ作る */
const MONO_BOLD: TextStyle = { fontFamily: FONT_MONO, fontWeight: "700" };
const MINCHO_BOLD: TextStyle = { fontFamily: FONT_MINCHO_BOLD, fontWeight: "700" };
const HEAVY: TextStyle = { fontWeight: "900" };

function Count({ text, color, size, font }: { text: string; color: string; size?: number; font?: TextStyle }) {
  return (
    <RollingCount value={text}>
      <Txt className="text-[12.5px] font-bold" style={[font, size ? { color, fontSize: size } : { color }]} numberOfLines={1}>
        {text}
      </Txt>
    </RollingCount>
  );
}

/** キャンディ：つやのある丸いあめ玉。数は右上のバッジ */
function Candy({ kind, icon, glyph, count, on, lit, bump }: { kind: ActionKind; icon: IconName; glyph?: ReactNode; count?: string; on: boolean; lit: boolean; bump: boolean }) {
  const { colors, light } = useTheme();
  const id = useSvgId("candy");
  const [a, c] = CANDY[kind];
  const top = on ? a : light ? "#ffffff" : withAlpha(a, 0.35);
  const bottom = on ? c : light ? withAlpha(a, lit ? 0.75 : 0.5) : withAlpha(c, lit ? 0.6 : 0.4);
  const fg = on ? "#fff" : kind === "more" ? colors.sub : c;
  return (
    <View style={{ width: 36, height: 36, marginRight: count ? 8 : 0 }}>
      {/* ぼかした影は付けない（ボタンごとに影を描くとスクロールが重い）。つやと下の濃い色で丸みを出す */}
      <View style={{ width: 36, height: 36, borderRadius: 18 }}>
        <Svg width={36} height={36} viewBox="0 0 36 36" style={{ position: "absolute" }} pointerEvents="none">
          <Defs>
            <LinearGradient id={id} x1="0.2" y1="0" x2="0.8" y2="1">
              <Stop offset="0" stopColor={top} />
              <Stop offset="1" stopColor={bottom} />
            </LinearGradient>
          </Defs>
          <Circle cx={18} cy={18} r={18} fill={`url(#${id})`} />
          <Ellipse cx={12} cy={9} rx={5} ry={2.8} fill="#fff" opacity={0.75} transform="rotate(-28 12 9)" />
        </Svg>
        <View className="flex-1 items-center justify-center">
          <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={17} color={fg} weight={2.3} />}</Pop>
        </View>
      </View>
      {count ? (
        <View
          className="absolute h-[18px] items-center justify-center rounded-full border border-line bg-panel px-[5px]"
          style={{ top: -6, left: 24, minWidth: 18 }}
        >
          <RollingCount value={count}>
            <Txt className="text-[11px] font-bold" style={{ color: kind === "more" ? colors.sub : c }} numberOfLines={1}>
              {count}
            </Txt>
          </RollingCount>
        </View>
      ) : null}
    </View>
  );
}

/** にっこり：小さな顔のあるアイコン（返信の吹き出し・まわる矢印・リアクションの顔・稲妻） */
function SmileyIcon({ kind, color, active }: { kind: Exclude<ActionKind, "more">; color: string; active: boolean }) {
  const { colors } = useTheme();
  const fill = active ? (kind === "react" ? color : kind === "zap" ? "#ffd36b" : withAlpha(color, 0.2)) : colors.panel;
  const eye = active && kind === "react" ? "#fff" : active && kind === "zap" ? "#7a4a00" : color;
  const blush = active && kind !== "react" ? <>{BLUSH[kind]}</> : null;
  const sw = 2.1;
  return (
    <Svg width={26} height={26} viewBox="0 0 28 28" pointerEvents="none">
      {kind === "reply" ? (
        <>
          <Path d="M6 5h16a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7.5L9 24v-5H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z" fill={fill} stroke={color} strokeWidth={sw} strokeLinejoin="round" />
          <Circle cx={10.5} cy={11} r={1.4} fill={eye} />
          <Circle cx={17.5} cy={11} r={1.4} fill={eye} />
          <Path d="M12 14q2 1.8 4 0" fill="none" stroke={eye} strokeWidth={1.8} strokeLinecap="round" />
        </>
      ) : kind === "repost" ? (
        <>
          <Circle cx={14} cy={14} r={10} fill={fill} stroke={color} strokeWidth={sw} strokeDasharray="22 4" strokeLinecap="round" />
          <Path d="M22 6.5l1.2 3.6-3.6.6M6 21.5l-1.2-3.6 3.6-.6" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          <Circle cx={11} cy={12.5} r={1.4} fill={eye} />
          <Circle cx={17} cy={12.5} r={1.4} fill={eye} />
          <Path d="M11.8 15.6q2.2 2 4.4 0" fill="none" stroke={eye} strokeWidth={1.8} strokeLinecap="round" />
        </>
      ) : kind === "react" ? (
        <>
          <Circle cx={13} cy={15} r={9.5} fill={fill} stroke={color} strokeWidth={sw} />
          <Circle cx={9.8} cy={13.5} r={1.35} fill={eye} />
          <Circle cx={16.2} cy={13.5} r={1.35} fill={eye} />
          <Path d="M10.4 17.2q2.6 2.4 5.2 0" fill="none" stroke={eye} strokeWidth={1.8} strokeLinecap="round" />
          <Path d="M23 2.5v6M20 5.5h6" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
        </>
      ) : (
        <>
          <Path d="M16 2.5 5.5 15.5h7l-2 10 11-13.5h-7.5z" fill={fill} stroke={color} strokeWidth={sw} strokeLinejoin="round" />
          <Circle cx={12.4} cy={13.3} r={1.2} fill={eye} />
          <Circle cx={16.4} cy={13.3} r={1.2} fill={eye} />
        </>
      )}
      {blush}
    </Svg>
  );
}

const PINK = "#ffb3c1";
const BLUSH: Record<"reply" | "repost" | "zap", ReactNode> = {
  reply: (
    <>
      <Ellipse cx={8.2} cy={14} rx={1.6} ry={1} fill={PINK} />
      <Ellipse cx={19.8} cy={14} rx={1.6} ry={1} fill={PINK} />
    </>
  ),
  repost: (
    <>
      <Ellipse cx={9} cy={16} rx={1.5} ry={0.9} fill={PINK} />
      <Ellipse cx={19} cy={16} rx={1.5} ry={0.9} fill={PINK} />
    </>
  ),
  zap: <Ellipse cx={11} cy={16} rx={1.3} ry={0.8} fill={PINK} />,
};
