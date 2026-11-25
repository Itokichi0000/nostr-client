// 投稿の下のボタン（返信・リポスト・リアクション・Zap・⋯）の見た目。設定の「投稿のボタン」で決まる（theme/postLook.ts）：
// もちもち（下に厚みのあるぷっくりしたボタン）と、飾りなし（flat。アイコンと数だけ）。
// 押す・長押しの動きは NoteRow.tsx の Action が受け持ち、ここは見た目だけを描く（設定画面の見本にもそのまま使う）
import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";

import { ACTION_COLORS, type ActionKind, type ActionStyleId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor } from "@/theme/themes";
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

export function ActionFace({ look, kind, icon, glyph, count, active = false, lit = false, bump = false }: Props) {
  const { colors, light } = useTheme();
  const color = kind === "more" ? colors.sub : ACTION_COLORS[kind];
  const strong = active && kind !== "more";

  if (look === "flat") {
    // 飾りなし（X・Bluesky と同じ形）：枠を付けず、アイコンと数だけ。済んだものだけ操作の色。押している・乗せているあいだは淡い丸
    const tint = strong ? color : colors.sub;
    return (
      <View
        style={{
          width: kind === "more" ? FLAT_MORE_W : FLAT_W,
          height: 34,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: kind === "more" ? "center" : "flex-start",
          gap: 4,
          paddingLeft: kind === "more" ? 0 : 8,
        }}
      >
        <View style={{ width: 30, height: 30, marginLeft: -6, marginRight: -6, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: lit ? mixColor(colors.panel, kind === "more" ? colors.fg : color, 0.12) : undefined }}>
          <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={18} color={lit && kind !== "more" ? color : tint} weight={strong ? 2.4 : 2} />}</Pop>
        </View>
        {count ? <Count text={count} color={strong ? color : colors.sub} weight={strong ? "font-bold" : "font-medium"} /> : null}
      </View>
    );
  }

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
      style={{ minWidth: kind === "more" ? 38 : 42, paddingHorizontal: count ? 10 : 9, backgroundColor: face, borderBottomWidth: 3.5, borderBottomColor: ledge }}
    >
      <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={17} color={fg} weight={2.4} />}</Pop>
      {count ? <Count text={count} color={fg} /> : null}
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

/** 数。飾りなしは細め（済んだものだけ太字。灰色のアイコンより字が強くならないように）。桁の幅をそろえる。
 * 決まった大きさのボタン（幅 62・高さ 34〜35）の中なので、文字を大きくする設定でも大きくしない（となりのボタンに重なる） */
function Count({ text, color, weight = "font-bold" }: { text: string; color: string; weight?: "font-bold" | "font-medium" }) {
  return (
    <RollingCount value={text}>
      <Txt className={`text-[13px] ${weight}`} style={{ color, fontVariant: ["tabular-nums"] }} numberOfLines={1} maxFontSizeMultiplier={1}>
        {text}
      </Txt>
    </RollingCount>
  );
}
