// 投稿の下に並ぶ、押されたスタンプ（リアクション）。形は着せ替えで決まる（theme/postLook.ts）
//   pop   … 太い線の札。自分のものは塗って、ずらした影
//   mochi … 下に厚みのある、ぷっくりした札に、スタンプと数
//   flat  … 枠のない小さな札（自分のものだけ淡い色と細い線）。いいね（ハート）だけのときは出さない（数はハートのボタンに出る）
import { Image } from "expo-image";
import { useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";

import { justReacted } from "@/lib/reactionFx";
import { stampByShortcode } from "@/nostr/stamps";
import type { ReactionStyleId } from "@/theme/postLook";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { mixColor } from "@/theme/themes";
import { Enter } from "../Enter";
import { Ghost } from "../Ghost";
import { useLeaving, type Shown } from "../leaving";
import { settledFor } from "./rollingDirection";
import { Burst, MOTION, Pending, Squish } from "../motion";
import { Txt } from "../Txt";
import { t } from "@/i18n";

/** リアクションの表示：カスタム絵文字は画像、それ以外は文字。画像がわからないカスタム絵文字は :name: のまま */
export function ReactionGlyph({ label, url: remote, size }: { label: string; url?: string; size: number }) {
  // のろしスタンプはアプリに同梱の絵を使う（画像の URL が付いていなくても、読み込みを待たずに出せる）
  const stamp = stampByShortcode(label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1] ?? "");
  const url = stamp?.uri ?? remote;
  if (url) {
    return (
      <Image
        source={url}
        style={{ width: size + 4, height: size + 4 }}
        contentFit="contain"
        transition={0}
        accessibilityLabel={label}
      />
    );
  }
  // 絵文字は枠の大きさが決まっているので、文字を大きくする設定でも大きくしない（枠からはみ出し、となりに重なっていた）
  return (
    <Txt maxFontSizeMultiplier={1} style={{ fontSize: size, lineHeight: size + 5 }}>
      {label}
    </Txt>
  );
}

/** ♥（content が + のいいね）は絵文字のハートで出す */
export const glyphLabel = (label: string) => (label === "♥" ? "❤️" : label);
const isImageLabel = (label: string) => /^:[a-zA-Z0-9_+-]+:$/.test(label);

export type ReactionItem = {
  label: string;
  n: number;
  url?: string;
  /** 自分も押した */
  mine: boolean;
  /** 自分が押したけれど、まだリレーが受け取っていない（淡く出す） */
  pending?: boolean;
  /** 押した人（自分が押していれば先頭に自分） */
  by: string[];
  /** 連打リアクション（遊び機能 rapidReact）の回数の合計（2 回からあるときだけ） */
  rapid?: number;
};

type Props = {
  look: ReactionStyleId;
  eventId: string;
  items: ReactionItem[];
  /** 全部の数（まとめて 1 行のとき） */
  total: number;
  /** 自分（まとめて 1 行の名前に出さない） */
  me?: string | null;
  onPress: (label: string) => void;
};

const a11yOf = (it: ReactionItem) => (it.rapid ? `${a11yBase(it)}${t("（連打 {n} 回）", { n: it.rapid })}` : a11yBase(it));
const a11yBase = (it: ReactionItem) => {
  if (!it.mine) return t("{label} {n}件。押すと同じ絵文字で反応", { label: it.label, n: it.n });
  const action = t("取り消し");
  return it.pending
    ? t("{label} {n}件、自分も反応済み（リレーに届くのを待っています）。押すと{action}", { label: it.label, n: it.n, action })
    : t("{label} {n}件、自分も反応済み。押すと{action}", { label: it.label, n: it.n, action });
};

/**
 * 押した瞬間に弾む（自分のものだけ）。自分の反応は署名を確かめてから遅れて数えるので、mine が変わっただけでは弾ませない
 * （読み込んだだけで弾み、行ごとに動きの部品が残っていた）
 */
function Glyph({ it, eventId, size }: { it: ReactionItem; eventId: string; size: number }) {
  const { colors } = useTheme();
  return (
    <Burst play={it.mine && justReacted(eventId)} fresh={it.mine && justReacted(eventId)} color={colors.accent}>
      <Pending on={!!it.pending}>
        <ReactionGlyph label={glyphLabel(it.label)} url={it.url} size={size} />
      </Pending>
    </Burst>
  );
}

/**
 * 札が一度でも並んだ投稿（ここに来たあとで増えた札だけを、ぽんっと出す）。数の読み込みが遅いと、はじめの札が行が出て
 * 2 秒より後に並ぶ。それも「新しく付いた」として出すと、タイムラインを開くたびに札がいっせいに弾んでいた（読み込みで動かさない）
 */
const hadChips = new Set<string>();

export function ReactionChips(props: Props) {
  // 札が並んだことを、描き終わってから覚える（はじめに並んだ札は動かさず、そのあと増えた札から動かす）
  const has = props.items.length > 0;
  useEffect(() => {
    if (!has || hadChips.has(props.eventId)) return;
    hadChips.add(props.eventId);
    if (hadChips.size > 600) hadChips.delete(hadChips.values().next().value as string);
  }, [has, props.eventId]);
  // なくなった札（取り消した・届かなかったので戻した）は、ふわっと消えてから外す。行が出てしばらくたってからの変化だけ
  // （読み込みで数が埋まるところ・使い回した行では動かさない）
  // （まとめて 1 行は合計の数だけが変わるので、外したものを残さない）
  const { shown, drop } = useLeaving(props.items, chipKey, settledFor(props.eventId));
  if (shown.length === 0) return null;
  const p: LayoutProps = { ...props, shown, drop };
  return props.look === "pop" ? <Pops {...p} /> : props.look === "flat" ? <Flats {...p} /> : <Mochis {...p} />;
}

const chipKey = (it: ReactionItem) => it.label;

/** 並べ方ごとの部品に渡すもの：いまの札と、消えている途中の札（gone） */
type LayoutProps = Props & { shown: Shown<ReactionItem>[]; drop: (key: string) => void };

/**
 * 新しく付いたスタンプは、ぽんっと弾んで出る。札がもう並んでいた投稿に、行が出てしばらくたってから増えた札だけ
 * （読み込みで並んだ札・はじめての札・使い回した行では動かさない。決めるのは札が出たときの 1 回だけ。動かさない札には入れものを置かない）
 */
function PopIn({ eventId, label, children }: { eventId: string; label: string; children: ReactNode }) {
  const [key] = useState(() => (hadChips.has(eventId) && settledFor(eventId) ? `${eventId}:${label}` : null));
  if (!key) return <>{children}</>;
  return (
    <Enter playKey={key} kind="pop">
      {children}
    </Enter>
  );
}

/**
 * 札 1 つの出入り：新しく付いた札はぽんっと出て（PopIn）、なくなった札は少し縮みながら薄くなって消える（Ghost → Vanish）。
 * 消えるときだけ入れものを置く（並んでいるあいだの札には置かない）
 */
function ChipSlot({ sh, eventId, drop, children }: { sh: Shown<ReactionItem>; eventId: string; drop: (key: string) => void; children: ReactNode }) {
  if (sh.gone) return <Ghost onGone={() => drop(sh.key)}>{children}</Ghost>;
  return (
    <PopIn eventId={eventId} label={sh.key}>
      {children}
    </PopIn>
  );
}

/** おもち札：下に厚み（濃いふち）のある、ぷっくりした札。色は不透明に混ぜる（半透明を重ねない） */
function Mochis({ shown, eventId, onPress, drop }: LayoutProps) {
  const { colors, light } = useTheme();
  const face = colors.chip;
  const ledge = mixColor(colors.chip, colors.fg, light ? 0.1 : 0.16);
  const mineLedge = mixColor(colors.soft, colors.accent, 0.55);
  return (
    <View className="flex-row flex-wrap" style={{ gap: 7 }}>
      {shown.map((sh) => {
        const it = sh.item;
        return (
        <ChipSlot key={sh.key} sh={sh} eventId={eventId} drop={drop}>
        <Squish accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={3} to={MOTION.pressIcon}>
          <View
            className="flex-row items-center rounded-full"
            style={{
              height: 40,
              gap: 6,
              paddingLeft: 9,
              paddingRight: 12,
              backgroundColor: it.mine ? colors.soft : face,
              borderBottomWidth: 3.5,
              borderBottomColor: it.mine ? mineLedge : ledge,
            }}
          >
            <Glyph it={it} eventId={eventId} size={isImageLabel(it.label) ? 26 : 21} />
            <Txt tone={it.mine ? "accent" : "fg"} className="text-[13.5px] font-bold" maxFontSizeMultiplier={1.2}>
              {it.n}
            </Txt>
            {it.rapid ? <RapidMark n={it.rapid} /> : null}
          </View>
        </Squish>
        </ChipSlot>
        );
      })}
    </View>
  );
}

/** ポップの札：太い線の札にスタンプと数。自分のものはいいねの色で塗って、右下へずらした影。ステッカー帳は少し傾けて貼る */
function Pops({ shown, eventId, onPress, drop }: LayoutProps) {
  const { colors } = useTheme();
  const { skin, chipLine } = useSkin();
  return (
    <View className="flex-row flex-wrap" style={{ gap: 7, paddingRight: 2, paddingBottom: 2 }}>
      {shown.map((sh, i) => {
        const it = sh.item;
        const tilt = skin.tilt ? ((i % 3) - 1) * 4 : 0;
        return (
          <ChipSlot key={sh.key} sh={sh} eventId={eventId} drop={drop}>
            <Squish accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={3} to={MOTION.pressIcon}>
              <View
                className="flex-row items-center"
                style={{
                  height: 34,
                  gap: 5,
                  paddingLeft: 8,
                  paddingRight: 11,
                  borderRadius: 17,
                  borderWidth: chipLine,
                  borderColor: skin.ink,
                  backgroundColor: it.mine ? skin.hi.like : colors.panel,
                  boxShadow: it.mine ? `2px 2px 0 ${skin.ink}` : undefined,
                  transform: tilt ? [{ rotate: `${tilt}deg` }] : undefined,
                }}
              >
                <Glyph it={it} eventId={eventId} size={isImageLabel(it.label) ? 22 : 18} />
                <Txt className="text-[13px] font-bold" style={{ color: it.mine ? skin.hi.hiText : colors.fg }} maxFontSizeMultiplier={1.2}>
                  {it.n}
                </Txt>
                {it.rapid ? <RapidMark n={it.rapid} /> : null}
              </View>
            </Squish>
          </ChipSlot>
        );
      })}
    </View>
  );
}

/** 飾りなしの札：高さ 28 の小さな札。地は淡い灰色、自分のものはアクセントの淡い地と細い線 */
function Flats({ shown, eventId, onPress, drop }: LayoutProps) {
  const { colors } = useTheme();
  return (
    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
      {shown.map((sh) => {
        const it = sh.item;
        return (
          <ChipSlot key={sh.key} sh={sh} eventId={eventId} drop={drop}>
            <Squish accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={4} to={MOTION.pressIcon}>
              <View
                className="flex-row items-center"
                style={{
                  height: 28,
                  gap: 4,
                  paddingLeft: 7,
                  paddingRight: 9,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: it.mine ? colors.accent : "transparent",
                  backgroundColor: it.mine ? colors.soft : colors.chip,
                }}
              >
                <Glyph it={it} eventId={eventId} size={isImageLabel(it.label) ? 18 : 15} />
                <Txt tone={it.mine ? "accent" : "sub"} className="text-[12.5px] font-bold" maxFontSizeMultiplier={1.2}>
                  {it.n}
                </Txt>
                {it.rapid ? <RapidMark n={it.rapid} /> : null}
              </View>
            </Squish>
          </ChipSlot>
        );
      })}
    </View>
  );
}

/** 連打リアクションの回数（×N）。札の数のうしろに小さく出す（動かさない） */
function RapidMark({ n }: { n: number }) {
  return (
    <Txt testID="rapid-mark" tone="hot" className="text-[11.5px] font-bold" maxFontSizeMultiplier={1.2}>
      ×{n}
    </Txt>
  );
}
