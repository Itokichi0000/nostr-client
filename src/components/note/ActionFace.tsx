// 投稿の下のボタン（返信・リポスト・リアクション・Zap・⋯）の見た目。形は着せ替えで決まる（theme/postLook.ts）：
// ポップ（太い線の札。済んだら色で塗って、右下へずらした影）と、もちもち（下に厚みのあるぷっくりしたボタン）。
// 押す・長押しの動きは NoteRow.tsx の Action が受け持ち、ここは見た目だけを描く（設定画面の見本にもそのまま使う）
import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";

import { ACTION_COLORS, type ActionKind, type ActionStyleId } from "@/theme/postLook";
import type { Skin } from "@/theme/skins";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { mixColor, type Theme } from "@/theme/themes";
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

/** ポップの済んだときの塗り（操作ごと） */
export function popFill(kind: ActionKind, skin: Skin): string {
  if (kind === "reply") return skin.hi.reply;
  if (kind === "repost") return skin.hi.repost;
  if (kind === "zap") return skin.hi.zap;
  if (kind === "react") return skin.hi.like;
  return skin.hi.tag;
}

/** リアクション済みのボタンに出す「＋」の色（済んだときの地の上で見える色） */
export function plusInk(look: ActionStyleId, _theme: Theme, skin: Skin): string {
  return look === "pop" ? skin.hi.hiText : "#fff";
}

/** ボタンの並びの入れもの（詰めて間を均等に。ポップはずらした影の分だけ右と下をあける） */
const ROW_DEFAULT: ViewStyle = { maxWidth: 420, justifyContent: "space-between", gap: 4 };
const ROW_POP: ViewStyle = { maxWidth: 420, justifyContent: "space-between", gap: 4, paddingRight: 3, paddingBottom: 2 };
/** 飾りなし：同じ幅のボタンを均等に並べる（どの投稿でもアイコンの位置がそろう。左のアイコンは本文の頭にそろえる） */
const ROW_FLAT: ViewStyle = { maxWidth: 440, justifyContent: "space-between", marginLeft: -8, marginRight: -4 };
export function actionRowStyle(look: ActionStyleId): ViewStyle {
  return look === "pop" ? ROW_POP : look === "flat" ? ROW_FLAT : ROW_DEFAULT;
}

/** 飾りなしのボタンの幅（数が 4 桁でも収まる。⋯ は狭く） */
const FLAT_W = 62;
const FLAT_MORE_W = 36;

export function ActionFace({ look, kind, icon, glyph, count, active = false, lit = false, bump = false }: Props) {
  const { colors, light } = useTheme();
  const { skin, chipLine } = useSkin();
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
          gap: 5,
          paddingLeft: kind === "more" ? 0 : 8,
        }}
      >
        <View style={{ width: 30, height: 30, marginLeft: -6, marginRight: -6, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: lit ? mixColor(colors.panel, kind === "more" ? colors.fg : color, 0.12) : undefined }}>
          <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={18} color={lit && kind !== "more" ? color : tint} weight={strong ? 2.4 : 2} />}</Pop>
        </View>
        {count ? <Count text={count} color={strong ? color : colors.sub} /> : null}
      </View>
    );
  }

  if (look === "pop") {
    // ポップ：太い線の札。済んだら操作の色で塗り、右下へずらした影。押している・乗せているあいだは淡く色を付ける
    const fill = strong ? popFill(kind, skin) : lit ? mixColor(colors.panel, popFill(kind, skin), 0.45) : colors.panel;
    const fg = strong ? skin.hi.hiText : colors.fg;
    return (
      <View
        style={{
          height: 34,
          minWidth: kind === "more" ? 36 : 40,
          paddingHorizontal: count ? 10 : 8,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          borderRadius: Math.min(12, skin.radius * 0.6),
          borderWidth: chipLine,
          borderColor: skin.ink,
          backgroundColor: fill,
          boxShadow: strong ? `2px 2px 0 ${skin.ink}` : undefined,
        }}
      >
        <Pop kind={kind} on={bump}>{glyph ?? <Icon name={icon} size={16} color={fg} weight={2.5} />}</Pop>
        {count ? <Count text={count} color={fg} /> : null}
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
      style={{ minWidth: kind === "more" ? 38 : 42, paddingHorizontal: count ? 11 : 9, backgroundColor: face, borderBottomWidth: 3.5, borderBottomColor: ledge }}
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

function Count({ text, color }: { text: string; color: string }) {
  return (
    <RollingCount value={text}>
      <Txt className="text-[13px] font-bold" style={{ color }} numberOfLines={1}>
        {text}
      </Txt>
    </RollingCount>
  );
}
