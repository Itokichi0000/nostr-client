// 投稿の下に並ぶ、押されたスタンプ（リアクション）。並べ方は 設定 → 投稿の見た目（prefs.reactionStyle）
//   square    … 絵文字と数の四角いボタン（前の形、Misskey 風）
//   bubble    … 丸いあめ玉の上にスタンプ、数は右上のバッジ
//   faces     … スタンプの横に、押した人のアイコンを重ねる
//   summary   … 多い 3 つを重ねて合計だけ。押すと全部が開く
//   bigStamps … のろしスタンプ・文字スタンプは大きなタイル、ふつうの絵文字は小さな札
//   mochi     … 下に厚みのある、ぷっくりした札に、スタンプと数
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, View, type TextStyle, type ViewStyle } from "react-native";

import { displayName } from "@/lib/format";
import { justReacted } from "@/lib/reactionFx";
import { ZABUTON_CONTENT } from "@/lib/zabuton";
import { stampByShortcode } from "@/nostr/stamps";
import { COMIC_DARK, COMIC_YELLOW, comicInk, neonOf, SHU } from "@/theme/designThemes";
import { FONT_MINCHO_BOLD, FONT_MONO } from "@/theme/fonts";
import { isDesignId, type DesignId, type ReactionStyleId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha, type Theme } from "@/theme/themes";
import { Avatar } from "../Avatar";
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

const a11yOf = (it: ReactionItem) => {
  if (!it.mine) return t("{label} {n}件。押すと同じ絵文字で反応", { label: it.label, n: it.n });
  const action = it.label === ZABUTON_CONTENT ? t("座布団没収") : t("取り消し");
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
  const { shown, drop } = useLeaving(props.items, chipKey, props.look !== "summary" && settledFor(props.eventId));
  if (shown.length === 0) return null;
  const p: LayoutProps = { ...props, shown, drop };
  if (isDesignId(props.look)) return <DesignChips {...p} look={props.look} />;
  switch (props.look) {
    case "mochi":
      return <Mochis {...p} />;
    case "bubble":
      return <Bubbles {...p} />;
    case "faces":
      return <Faces {...p} />;
    case "summary":
      return <Summary {...p} />;
    case "bigStamps":
      return <BigStamps {...p} />;
    default:
      return <Squares {...p} />;
  }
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
          </View>
        </Squish>
        </ChipSlot>
        );
      })}
    </View>
  );
}

/** 前の形：絵文字と数の四角いボタン。自分が押したものはアクセントの色の枠 */
function Squares({ shown, eventId, onPress, drop }: LayoutProps) {
  return (
    <View className="flex-row flex-wrap gap-[5px]">
      {shown.map((sh) => {
        const it = sh.item;
        return (
          <ChipSlot key={sh.key} sh={sh} eventId={eventId} drop={drop}>
            <Squish accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={3} to={MOTION.pressIcon}>
              <View className={`min-h-[40px] flex-row items-center gap-[5px] rounded-[8px] border-[1.5px] px-[6px] ${it.mine ? "border-accent bg-soft" : "border-line bg-panel"}`}>
                <Glyph it={it} eventId={eventId} size={isImageLabel(it.label) ? 30 : 22} />
                <Txt tone={it.mine ? "accent" : "sub"} className="text-[13px] font-bold">
                  {it.n}
                </Txt>
              </View>
            </Squish>
          </ChipSlot>
        );
      })}
    </View>
  );
}

/** ぷっくり泡：丸いあめ玉の上にスタンプ、数は右上のバッジ */
function Bubbles({ shown, eventId, onPress, drop }: LayoutProps) {
  const { colors, light } = useTheme();
  return (
    <View className="flex-row flex-wrap" style={{ gap: 9, paddingTop: 5, paddingRight: 4 }}>
      {shown.map((sh) => {
        const it = sh.item;
        return (
        <ChipSlot key={sh.key} sh={sh} eventId={eventId} drop={drop}>
        <Squish accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={3} to={MOTION.pressIcon}>
          <View
            className="items-center justify-center rounded-full"
            style={{
              width: 44,
              height: 44,
              backgroundColor: it.mine ? colors.soft : colors.chip,
              // 下側だけ濃くして、ぷっくりした玉に見せる
              borderBottomWidth: 3,
              borderBottomColor: it.mine ? colors.accent : light ? "#e3dcec" : colors.line,
              borderWidth: it.mine ? 2 : 0,
              borderColor: colors.accent,
            }}
          >
            <Glyph it={it} eventId={eventId} size={isImageLabel(it.label) ? 28 : 22} />
          </View>
          <View
            className="absolute items-center justify-center rounded-full px-[5px]"
            style={{ right: -4, top: -4, minWidth: 20, height: 20, backgroundColor: it.mine ? colors.accent : colors.fg, borderWidth: 2, borderColor: colors.panel }}
          >
            <Txt className="text-[10.5px] font-bold" maxFontSizeMultiplier={1} style={{ color: colors.panel }}>
              {it.n}
            </Txt>
          </View>
        </Squish>
        </ChipSlot>
        );
      })}
    </View>
  );
}

/** アイコンを少し重ねて並べる */
export function FaceStack({ pubkeys, size }: { pubkeys: string[]; size: number }) {
  return (
    <View className="flex-row">
      {pubkeys.map((p, i) => (
        <View key={p} style={{ marginLeft: i === 0 ? 0 : -Math.round(size * 0.35), zIndex: pubkeys.length - i }}>
          <Avatar pubkey={p} size={size} border="panel" />
        </View>
      ))}
    </View>
  );
}

/** 押した人の顔：スタンプ・押した人のアイコン（3 人まで）・数 */
function Faces({ shown, eventId, onPress, drop }: LayoutProps) {
  return (
    <View className="flex-row flex-wrap gap-[6px]">
      {shown.map((sh) => {
        const it = sh.item;
        return (
        <ChipSlot key={sh.key} sh={sh} eventId={eventId} drop={drop}>
        <Squish accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={3} to={MOTION.pressIcon}>
          <View className={`h-[36px] flex-row items-center gap-[6px] rounded-full pl-[6px] pr-[10px] ${it.mine ? "border-[1.5px] border-accent bg-soft" : "bg-chip"}`}>
            <Glyph it={it} eventId={eventId} size={isImageLabel(it.label) ? 24 : 19} />
            {it.by.length > 0 ? <FaceStack pubkeys={it.by.slice(0, 3)} size={22} /> : null}
            <Txt tone={it.mine ? "accent" : "sub"} className="text-[12.5px] font-bold">
              {it.n}
            </Txt>
          </View>
        </Squish>
        </ChipSlot>
        );
      })}
    </View>
  );
}

function PersonName({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return <>{displayName(profile, pubkey)}</>;
}

/** まとめて 1 行：多い 3 つを重ねて合計の数と、押した人の名前。押すと全部が開く */
function Summary({ items, eventId, total, me, onPress }: LayoutProps) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  if (open) {
    return (
      <View className="flex-row flex-wrap items-center gap-x-[12px] gap-y-[6px] rounded-[14px] border-[1.5px] border-dashed border-line px-[10px] py-[6px]">
        {items.map((it) => (
          <Squish key={it.label} accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={4} to={MOTION.pressIcon}>
            <View className="flex-row items-center gap-[3px]">
              <Glyph it={it} eventId={eventId} size={isImageLabel(it.label) ? 22 : 17} />
              <Txt tone={it.mine ? "accent" : "sub"} className="text-[12px] font-bold">
                {it.n}
              </Txt>
            </View>
          </Squish>
        ))}
        <Pressable accessibilityRole="button" accessibilityLabel={t("リアクションをたたむ")} onPress={() => setOpen(false)} hitSlop={6} className="ml-auto">
          <Txt tone="sub" className="text-[12px] font-bold">
            {t("たたむ")}
          </Txt>
        </Pressable>
      </View>
    );
  }
  const top = items.slice(0, 3);
  // 名前は押した人から 2 人まで（自分は名前に出さない）
  const names: string[] = [];
  for (const it of items) for (const p of it.by) if (names.length < 2 && !names.includes(p) && p !== me) names.push(p);
  const mine = items.some((it) => it.mine);
  return (
    <Squish accessibilityRole="button" accessibilityLabel={t("リアクション {n}件。押すと全部を見る", { n: total })} onPress={() => setOpen(true)} hitSlop={3} className="max-w-full self-start">
      <View className={`max-w-full flex-row items-center gap-[8px] rounded-full py-[4px] pl-[5px] pr-[12px] ${mine ? "bg-soft" : "bg-chip"}`}>
      <View className="flex-row">
        {top.map((it, i) => (
          <View
            key={it.label}
            className="h-[28px] w-[28px] items-center justify-center rounded-full"
            style={{ marginLeft: i === 0 ? 0 : -8, backgroundColor: colors.panel, borderWidth: 2, borderColor: mine ? colors.soft : colors.chip, zIndex: 3 - i }}
          >
            <ReactionGlyph label={glyphLabel(it.label)} url={it.url} size={isImageLabel(it.label) ? 17 : 14} />
          </View>
        ))}
      </View>
      <Txt tone={mine ? "accent" : "fg"} className="text-[13px] font-bold">
        {total}
      </Txt>
      {names.length > 0 ? (
        <Txt tone="sub" className="shrink text-[11.5px] font-bold" numberOfLines={1}>
          {names.map((p, i) => (
            <Txt key={p} inherit>
              {i > 0 ? t("・") : ""}
              <PersonName pubkey={p} />
            </Txt>
          ))}
          {total > names.length ? t(" ほか") : ""}
        </Txt>
      ) : null}
      </View>
    </Squish>
  );
}

/** スタンプは大きく：画像のスタンプは大きなタイル、ふつうの絵文字は小さな札 */
function BigStamps({ shown, eventId, onPress, drop }: LayoutProps) {
  const big = shown.filter((sh) => isImageLabel(sh.key));
  const small = shown.filter((sh) => !isImageLabel(sh.key));
  return (
    <View className="gap-[6px]">
      {big.length > 0 ? (
        <View className="flex-row flex-wrap gap-[8px]">
          {big.map((sh) => {
            const it = sh.item;
            return (
              <ChipSlot key={sh.key} sh={sh} eventId={eventId} drop={drop}>
                <Squish accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={3} to={MOTION.pressIcon}>
                  <View className={`w-[70px] items-center rounded-[16px] border-[1.5px] pb-[3px] pt-[6px] ${it.mine ? "border-accent bg-soft" : "border-line bg-chip"}`}>
                    <Glyph it={it} eventId={eventId} size={44} />
                    <Txt tone={it.mine ? "accent" : "sub"} className="text-[12px] font-bold">
                      {it.n}
                    </Txt>
                  </View>
                </Squish>
              </ChipSlot>
            );
          })}
        </View>
      ) : null}
      {small.length > 0 ? (
        <View className="flex-row flex-wrap gap-[6px]">
          {small.map((sh) => {
            const it = sh.item;
            return (
              <ChipSlot key={sh.key} sh={sh} eventId={eventId} drop={drop}>
                <Squish accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={3} to={MOTION.pressIcon}>
                  <View className={`h-[30px] flex-row items-center gap-[4px] rounded-full px-[9px] ${it.mine ? "border-[1.5px] border-accent bg-soft" : "bg-chip"}`}>
                    <Glyph it={it} eventId={eventId} size={15} />
                    <Txt tone={it.mine ? "accent" : "sub"} className="text-[12px] font-bold">
                      {it.n}
                    </Txt>
                  </View>
                </Squish>
              </ChipSlot>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

// ─── くせのあるデザインの札（2026-11-02）。形は札の見た目だけが違い、押す動き・弾む動きはおもち札と同じ ───

const MONO_BOLD: TextStyle = { fontFamily: FONT_MONO, fontWeight: "700" };
const MINCHO_BOLD: TextStyle = { fontFamily: FONT_MINCHO_BOLD, fontWeight: "700" };

/** デザインごとの札の形と数の字（自分が押したものかで変わる） */
function designChip(look: DesignId, mine: boolean, theme: Theme): { box: ViewStyle; text: TextStyle; gap: number; times?: boolean } {
  const { colors, light } = theme;
  switch (look) {
    case "window":
      return {
        gap: 6,
        box: { height: 34, paddingHorizontal: 8, gap: 5, borderWidth: 2, borderColor: mine ? colors.accent : colors.line, backgroundColor: mine ? colors.soft : "transparent" },
        text: { ...MONO_BOLD, fontSize: 12.5, color: mine ? colors.accent : colors.fg },
      };
    case "terminal":
      return {
        gap: 6,
        times: true,
        box: { height: 30, paddingHorizontal: 7, gap: 4, borderRadius: 3, backgroundColor: mine ? colors.accent : colors.chip },
        text: { ...MONO_BOLD, fontSize: 12.5, color: mine ? colors.panel : colors.fg },
      };
    case "news":
      return {
        gap: 5,
        box: { height: 30, paddingHorizontal: 7, gap: 4, borderWidth: mine ? 2 : 1, borderColor: mine ? colors.hot : colors.fg },
        text: { ...MINCHO_BOLD, fontSize: 12.5, color: mine ? colors.hot : colors.fg },
      };
    case "washi": {
      const shu = light ? SHU.light : SHU.dark;
      return {
        gap: 6,
        box: { height: 32, paddingHorizontal: 8, gap: 5, borderRadius: 4, borderWidth: 1.5, borderColor: mine ? shu : withAlpha(colors.fg, 0.45), backgroundColor: mine ? withAlpha(shu, 0.1) : "transparent" },
        text: { ...MINCHO_BOLD, fontSize: 12.5, color: mine ? shu : colors.fg },
      };
    }
    case "neon": {
      const n = mine ? neonOf("react", light) : neonOf("reply", light);
      return {
        gap: 7,
        box: { height: 32, paddingHorizontal: 9, gap: 4, borderRadius: 16, borderWidth: 1.5, borderColor: n, backgroundColor: withAlpha(n, mine ? 0.2 : 0.06) },
        text: { fontSize: 12.5, fontWeight: "700", color: mine ? n : colors.fg },
      };
    }
    case "rpg":
      return {
        gap: 6,
        box: { height: 32, paddingHorizontal: 8, gap: 5, borderRadius: 4, borderWidth: 2, borderColor: mine ? colors.accent : colors.fg, backgroundColor: colors.chip },
        text: { ...MONO_BOLD, fontSize: 12.5, color: mine ? colors.accent : colors.fg },
      };
    default: {
      const ink = comicInk(light);
      return {
        gap: 7,
        box: {
          height: 36,
          paddingLeft: 8,
          paddingRight: 11,
          gap: 5,
          borderRadius: 18,
          borderWidth: 2,
          borderRightWidth: 3,
          borderBottomWidth: 3.5,
          borderColor: ink,
          backgroundColor: mine ? COMIC_YELLOW : colors.panel,
        },
        text: { fontSize: 13.5, fontWeight: "900", color: mine ? COMIC_DARK : colors.fg },
      };
    }
  }
}

function DesignChips({ shown, eventId, onPress, look, drop }: LayoutProps & { look: DesignId }) {
  const theme = useTheme();
  const gap = designChip(look, false, theme).gap;
  return (
    <View className="flex-row flex-wrap" style={{ gap }}>
      {shown.map((sh) => {
        const it = sh.item;
        const chip = designChip(look, it.mine, theme);
        return (
          <ChipSlot key={sh.key} sh={sh} eventId={eventId} drop={drop}>
            <Squish accessibilityRole="button" accessibilityLabel={a11yOf(it)} onPress={() => onPress(it.label)} hitSlop={3} to={MOTION.pressIcon}>
              <View className="flex-row items-center" style={chip.box}>
                <Glyph it={it} eventId={eventId} size={isImageLabel(it.label) ? 24 : 19} />
                <Txt maxFontSizeMultiplier={1.2} style={chip.text}>
                  {chip.times ? `×${it.n}` : it.n}
                </Txt>
              </View>
            </Squish>
          </ChipSlot>
        );
      })}
    </View>
  );
}
