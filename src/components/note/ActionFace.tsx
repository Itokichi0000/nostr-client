// 投稿の下のボタン（返信・リポスト・リアクション・Zap・⋯）の見た目。設定の「投稿のボタン」で決まる（theme/postLook.ts）：
// もちもち（下に厚みのあるぷっくりしたボタン）と、飾りなし（flat。アイコンと数だけ）。
// 押す・長押しの動きは NoteRow.tsx の Action が受け持ち、ここは見た目だけを描く（設定画面の見本にもそのまま使う）
import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { ACTION_COLORS, type ActionKind, type ActionStyleId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor } from "@/theme/themes";
import { Icon, type IconName } from "../icons/Icon";
import { Kick, useRiseCount, type KickKind } from "../Flair";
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
  /** 押したけれど、まだ済んでいない（リレーが受け取る前・払っている最中）。淡く出す（motion.tsx の Pending と同じ） */
  pending?: boolean;
  /** 1 回きりの小さな動き（首を振る・ぷるぷる）。fire が増えたときだけ動く（Flair.tsx の Kick） */
  kick?: { fire: number; kind: KickKind };
};

/** ボタンの並びの入れもの（詰めて間を均等に） */
const ROW_DEFAULT: ViewStyle = { maxWidth: 420, justifyContent: "space-between", gap: 4 };
/** 飾りなし：同じ幅のボタンを均等に並べる（どの投稿でもアイコンの位置がそろう。左のアイコンは本文の頭にそろえる） */
const ROW_FLAT: ViewStyle = { maxWidth: 440, justifyContent: "space-between", marginLeft: -8, marginRight: -9 };
export function actionRowStyle(look: ActionStyleId): ViewStyle {
  return look === "flat" ? ROW_FLAT : ROW_DEFAULT;
}

/** 飾りなしのボタンの幅（数が 4 桁でも収まる。⋯ は狭く） */
const FLAT_W = 62;
const FLAT_MORE_W = 36;
/** 飾りなし：ボタンの高さ・アイコンの左の余白・押したときの丸の大きさ（丸はアイコンの左右に 6 ずつはみ出す） */
const FLAT_H = 34;
const FLAT_PAD = 8;
const GLOW = 30;
const GLOW_OUT = 6;

// 一覧の行に 5 つずつ並ぶので、入れものは少なくする（10-63・10-84 章）：
// 淡くする（Pending）・首を振る（Kick）は、ボタンの面そのものに付ける。押したときの丸は押している・乗せているあいだだけ置く
const FLAT_FACE: ViewStyle = { width: FLAT_W, height: FLAT_H, flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: 4, paddingLeft: FLAT_PAD };
const FLAT_MORE_FACE: ViewStyle = { width: FLAT_MORE_W, height: FLAT_H, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingLeft: 0 };
/** アイコンの置き場（前の丸と同じ 30 四方。左右に 6 ずつはみ出して、並びの中では 18 の幅） */
const FLAT_ICON: ViewStyle = { width: GLOW, height: GLOW, marginLeft: -GLOW_OUT, marginRight: -GLOW_OUT, alignItems: "center", justifyContent: "center" };
/** 押したときの丸の位置（アイコンの置き場と同じところ） */
const glowLeft = (more: boolean) => (more ? (FLAT_MORE_W - (GLOW - 2 * GLOW_OUT)) / 2 - GLOW_OUT : FLAT_PAD - GLOW_OUT);
const GLOW_TOP = (FLAT_H - GLOW) / 2;
const MOCHI_FACE: ViewStyle = { height: 35, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, borderRadius: 9999 };

/** 淡くする（Pending と同じ値。Web はすっと変わる） */
const dimStyle = (on: boolean) => ({ opacity: on ? 0.45 : 1, transitionProperty: "opacity", transitionDuration: on ? "120ms" : "260ms" }) as ViewStyle;

export function ActionFace({ look, kind, icon, glyph, count, active = false, lit = false, bump = false, pending = false, kick }: Props) {
  const { colors, light } = useTheme();
  const color = kind === "more" ? colors.sub : ACTION_COLORS[kind];
  const strong = active && kind !== "more";
  const more = kind === "more";

  if (look === "flat") {
    // 飾りなし（X・Bluesky と同じ形）：枠を付けず、アイコンと数だけ。済んだものだけ操作の色。押している・乗せているあいだは淡い丸
    const tint = strong ? color : colors.sub;
    return (
      <Face kick={kick} style={[more ? FLAT_MORE_FACE : FLAT_FACE, dimStyle(pending)]}>
        {lit ? (
          <View
            pointerEvents="none"
            style={{ position: "absolute", left: glowLeft(more), top: GLOW_TOP, width: GLOW, height: GLOW, borderRadius: GLOW / 2, backgroundColor: mixColor(colors.panel, more ? colors.fg : color, 0.12) }}
          />
        ) : null}
        <Pop kind={kind} on={bump} style={FLAT_ICON}>
          {glyph ?? <Icon name={icon} size={18} color={lit && !more ? color : tint} weight={strong ? 2.4 : 2} />}
        </Pop>
        {count ? <Count text={count} color={strong ? color : colors.sub} weight={strong ? "font-bold" : "font-medium"} /> : null}
      </Face>
    );
  }

  // もちもち：下に厚み（濃いふち）のある、ぷっくりしたボタン。色は不透明に混ぜる（半透明を重ねない）
  const fg = strong ? "#fff" : color;
  const face = strong ? color : more ? colors.chip : mixColor(colors.panel, color, (light ? 0.13 : 0.2) + (lit ? 0.08 : 0));
  const ledge = strong
    ? mixColor(color, "#000000", 0.22)
    : more
      ? mixColor(colors.chip, colors.fg, light ? 0.1 : 0.16)
      : mixColor(colors.panel, color, light ? 0.36 : 0.42);
  return (
    <Face
      kick={kick}
      style={[
        MOCHI_FACE,
        { minWidth: more ? 38 : 42, paddingHorizontal: count ? 10 : 9, backgroundColor: face, borderBottomWidth: 3.5, borderBottomColor: ledge },
        dimStyle(pending),
      ]}
    >
      <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={17} color={fg} weight={2.4} />}</Pop>
      {count ? <Count text={count} color={fg} /> : null}
    </Face>
  );
}

/** ボタンの面。首を振る動きのあるボタン（リポスト・リアクション・Zap）は、面そのものを Kick にする（入れものを重ねない） */
function Face({ kick, style, children }: { kick?: { fire: number; kind: KickKind }; style: StyleProp<ViewStyle>; children: ReactNode }) {
  if (kick)
    return (
      <Kick fire={kick.fire} kind={kick.kind} swap style={style}>
        {children}
      </Kick>
    );
  return <View style={style}>{children}</View>;
}

/**
 * 済んだ瞬間の動き：リポストはくるっと 1 回まわる（X のリポストと同じ）。ほかはぽんと弾む。
 * どちらも動くあいだだけ動きの部品を置く（10-63 章）
 */
function Pop({ kind, on, style, children }: { kind: ActionKind; on: boolean; style?: ViewStyle; children: ReactNode }) {
  const spins = useRiseCount(on && kind === "repost");
  if (kind === "repost")
    return (
      <Kick fire={spins} kind="spin" swap style={style}>
        {children}
      </Kick>
    );
  return (
    <Bump on={on} style={style}>
      {children}
    </Bump>
  );
}

/** 数。飾りなしは細め（済んだものだけ太字。灰色のアイコンより字が強くならないように）。桁の幅をそろえる。
 * 決まった大きさのボタン（幅 62・高さ 34〜35）の中なので、文字を大きくする設定でも大きくしない（となりのボタンに重なる） */
function Count({ text, color, weight = "font-bold" }: { text: string; color: string; weight?: "font-bold" | "font-medium" }) {
  return (
    <RollingCount value={text}>
      <Txt className={`text-[13px] ${weight}`} style={{ color, fontVariant: ["tabular-nums"], flexShrink: 0 }} numberOfLines={1} maxFontSizeMultiplier={1}>
        {text}
      </Txt>
    </RollingCount>
  );
}
