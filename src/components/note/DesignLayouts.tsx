// くせのあるデザインの並べ方（設定 → 投稿の見た目 の「並べ方」：Sats-OS・ターミナル・新聞・和紙・ネオン・RPG・コミック）。
// NoteRow.tsx の ListBody が、本文（content）と操作（stats）を作って渡す。ここは名前・アイコン・時刻の置き方と、本文の書体・入れものだけ。
// 一覧の行ごとに置くので、ずっと動くもの・ぼかした影・重い絵は置かない（10-42・10-63 章）。決まった色は theme/designThemes.ts
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type TextStyle } from "react-native";

import { displayName } from "@/lib/format";
import { useNip05 } from "@/nostr/nip05";
import { COMIC_DARK, COMIC_YELLOW, comicInk, neonPerson, SHU } from "@/theme/designThemes";
import { FONT_MINCHO, FONT_MINCHO_BOLD, FONT_MONO } from "@/theme/fonts";
import type { DesignId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { Avatar } from "../Avatar";
import type { Token } from "@/theme/themes";
import { HoverCardAnchor } from "../hover/HoverCard";
import { BodyFont, Txt } from "../Txt";
import { useHot } from "./hot";
import { useFrameKind } from "./PostFrame";
import { TimeStamp } from "./TimeStamp";
import { t } from "@/i18n";

type Props = { look: DesignId; event: NDKEvent; content: ReactNode; stats: ReactNode };

/** のろし中の印を自分で描く並べ方（NoteRow の「のろし中」の札を出さない）：新聞は号外、RPG は「！」 */
export const OWN_HOT: readonly DesignId[] = ["news", "rpg"];

/** NoteRow の「のろし中」の札を、本文の左の端にそろえる幅（アイコンの列の幅） */
export const DESIGN_HOT_INDENT: Record<DesignId, number> = { window: 52, terminal: 14, news: 0, washi: 58, neon: 59, rpg: 0, comic: 55 };

const MONO: TextStyle = { fontFamily: FONT_MONO };
const MINCHO: TextStyle = { fontFamily: FONT_MINCHO };
const MINCHO_BOLD: TextStyle = { fontFamily: FONT_MINCHO_BOLD, fontWeight: "700" };

/** スレッドの主役の名前の書体（デザインのときだけ） */
export function designNameFont(layout: string | null): TextStyle | undefined {
  if (layout === "window" || layout === "terminal" || layout === "rpg") return MONO;
  if (layout === "news" || layout === "washi") return MINCHO_BOLD;
  return undefined;
}
/** スレッドの主役の本文の書体（デザインのときだけ） */
export function designBodyFont(layout: string | null): string | null {
  if (layout === "terminal") return FONT_MONO;
  if (layout === "news" || layout === "washi") return FONT_MINCHO;
  return null;
}

export function DesignBody({ look, event, content, stats }: Props) {
  switch (look) {
    case "window":
      return <WindowBody event={event} content={content} stats={stats} />;
    case "terminal":
      return <TerminalBody event={event} content={content} stats={stats} />;
    case "news":
      return <NewsBody event={event} content={content} stats={stats} />;
    case "washi":
      return <WashiBody event={event} content={content} stats={stats} />;
    case "neon":
      return <NeonBody event={event} content={content} stats={stats} />;
    case "rpg":
      return <RpgBody event={event} content={content} stats={stats} />;
    default:
      return <ComicBody event={event} content={content} stats={stats} />;
  }
}

type BodyProps = Omit<Props, "look">;

/** 名前と、確かめられた NIP-05（確かめていないものは出さない。10-32 章） */
function useWho(pubkey: string) {
  const profile = useProfileValue(pubkey);
  const nip05 = typeof profile?.nip05 === "string" ? profile.nip05.trim() : "";
  const ok = useNip05(pubkey, nip05 || undefined);
  return { name: displayName(profile, pubkey), handle: nip05 && ok === true ? nip05.replace(/^_@/, "") : null };
}

/** 名前（押すとプロフィール） */
function NameLink({ pubkey, name, style, round, className = "" }: { pubkey: string; name: string; style?: StyleProp<TextStyle>; round?: boolean; className?: string }) {
  return (
    <HoverCardAnchor pubkey={pubkey} style={{ flexShrink: 1, minWidth: 0 }}>
      <Txt round={round} className={`shrink ${className}`} numberOfLines={1} onPress={() => router.push(`/user/${pubkey}`)} accessibilityRole="link" style={style}>
        {name}
      </Txt>
    </HoverCardAnchor>
  );
}

/** アイコン（押すとプロフィール）。radius で四角く、border でまわりに線 */
function Face({ pubkey, name, size, radius, border }: { pubkey: string; name: string; size: number; radius?: number; border?: Token }) {
  return (
    <HoverCardAnchor pubkey={pubkey}>
      <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name })} onPress={() => router.push(`/user/${pubkey}`)} hitSlop={4}>
        <Avatar pubkey={pubkey} size={size} radius={radius} border={border} />
      </Pressable>
    </HoverCardAnchor>
  );
}

/** Sats-OS：四角いアイコン（橙の線）、等幅の名前（橙）と時刻。ウィンドウの枠の中では、名前は上の題の帯に出す */
function WindowBody({ event, content, stats }: BodyProps) {
  const { colors } = useTheme();
  const inWindow = useFrameKind() === "window";
  const { name, handle } = useWho(event.pubkey);
  return (
    <View className="flex-row" style={{ gap: 10 }}>
      <Face pubkey={event.pubkey} name={name} size={42} radius={0} border="accent" />
      <View className="flex-1" style={{ minWidth: 0, gap: 4 }}>
        <View className="flex-row items-center" style={{ gap: 6, minHeight: 18 }}>
          {inWindow ? null : <NameLink pubkey={event.pubkey} name={name} style={[MONO, { fontWeight: "700", fontSize: 14, color: colors.accent }]} />}
          {handle ? (
            <Txt tone="sub" className="shrink" numberOfLines={1} style={[MONO, { fontSize: 11.5 }]}>
              {handle}
            </Txt>
          ) : null}
          <TimeStamp key={event.created_at} at={event.created_at} className="ml-auto shrink-0 pl-[6px]" style={[MONO, { fontSize: 11.5 }]} />
        </View>
        {content}
        {stats}
      </View>
    </View>
  );
}

/** ターミナル：「$ 名前」のプロンプトの行の下に、等幅の本文 */
function TerminalBody({ event, content, stats }: BodyProps) {
  const { colors, light } = useTheme();
  const { name, handle } = useWho(event.pubkey);
  return (
    <View style={{ gap: 4 }}>
      <View className="flex-row items-center" style={{ gap: 6 }}>
        <Txt maxFontSizeMultiplier={1.3} style={[MONO, { fontWeight: "700", fontSize: 14, color: colors.accent }]}>
          $
        </Txt>
        <Face pubkey={event.pubkey} name={name} size={20} radius={4} />
        <NameLink pubkey={event.pubkey} name={name} style={[MONO, { fontWeight: "700", fontSize: 14, color: neonPerson(event.pubkey, light) }]} />
        {handle ? (
          <Txt tone="sub" className="shrink" numberOfLines={1} style={[MONO, { fontSize: 11.5 }]}>
            @{handle}
          </Txt>
        ) : null}
        <TimeStamp key={event.created_at} at={event.created_at} className="ml-auto shrink-0 pl-[6px]" style={[MONO, { fontSize: 11.5 }]} />
      </View>
      <BodyFont.Provider value={FONT_MONO}>
        <View style={{ paddingLeft: 14, gap: 4, minWidth: 0 }}>
          {content}
          {stats}
        </View>
      </BodyFont.Provider>
    </View>
  );
}

/** 新聞：名前を明朝の見出しに、その下に時刻（「発」）。本文は明朝。のろし中は赤い「号外」 */
function NewsBody({ event, content, stats }: BodyProps) {
  const { colors } = useTheme();
  const { name, handle } = useWho(event.pubkey);
  const hot = useHot(event);
  return (
    <View style={{ gap: 7 }}>
      <View className="flex-row items-center" style={{ gap: 10 }}>
        <Face pubkey={event.pubkey} name={name} size={40} radius={2} />
        <View className="flex-1" style={{ minWidth: 0 }}>
          <NameLink pubkey={event.pubkey} name={name} style={[MINCHO_BOLD, { fontSize: 18.5, lineHeight: 25 }]} />
          <View className="flex-row items-center" style={{ gap: 4 }}>
            <TimeStamp key={event.created_at} at={event.created_at} className="shrink-0" style={[MINCHO, { fontSize: 11.5 }]} />
            <Txt tone="sub" className="shrink" numberOfLines={1} style={[MINCHO, { fontSize: 11.5 }]}>
              {handle ? t("発・{handle}", { handle }) : t("発")}
            </Txt>
          </View>
        </View>
        {hot ? (
          <View
            accessibilityLabel={t("号外（のろし中）")}
            style={{ backgroundColor: colors.hot, paddingHorizontal: 7, paddingVertical: 2, transform: [{ rotate: "-6deg" }], borderWidth: 1.5, borderColor: colors.panel }}
          >
            <Txt maxFontSizeMultiplier={1.2} style={[MINCHO_BOLD, { fontSize: 15, color: "#ffffff", letterSpacing: 2 }]}>
              {t("号外")}
            </Txt>
          </View>
        ) : null}
      </View>
      <View style={{ height: 1, backgroundColor: colors.line }} />
      <BodyFont.Provider value={FONT_MINCHO}>
        <View style={{ gap: 4, minWidth: 0 }}>{content}</View>
      </BodyFont.Provider>
      {stats}
    </View>
  );
}

/** 判子：名前の 1 文字目を、朱の四角に白く */
function Hanko({ name, color }: { name: string; color: string }) {
  const first = Array.from(name.trim())[0] ?? "・"; // i18n-ignore（判子の飾り）
  return (
    <View
      accessible={false}
      style={{ width: 30, height: 30, borderRadius: 5, backgroundColor: color, alignItems: "center", justifyContent: "center", transform: [{ rotate: "-8deg" }] }}
    >
      <View pointerEvents="none" style={{ position: "absolute", left: 2.5, top: 2.5, right: 2.5, bottom: 2.5, borderRadius: 3, borderWidth: 1, borderColor: "rgba(255,255,255,0.55)" }} />
      <Txt maxFontSizeMultiplier={1} style={[MINCHO_BOLD, { fontSize: 16, lineHeight: 20, color: "#ffffff" }]}>
        {first}
      </Txt>
    </View>
  );
}

/** 和紙と墨：明朝の名前に筆の線、右上に名前の判子。本文は明朝 */
function WashiBody({ event, content, stats }: BodyProps) {
  const { colors, light } = useTheme();
  const { name } = useWho(event.pubkey);
  return (
    <View className="flex-row" style={{ gap: 11 }}>
      <View style={{ borderRadius: 999, borderWidth: 1.5, borderColor: withAlpha(colors.fg, 0.75), padding: 2, alignSelf: "flex-start" }}>
        <Face pubkey={event.pubkey} name={name} size={40} />
      </View>
      <View className="flex-1" style={{ minWidth: 0, gap: 4 }}>
        <View className="flex-row items-center" style={{ gap: 8 }}>
          <View className="shrink" style={{ minWidth: 0, paddingBottom: 4 }}>
            <NameLink pubkey={event.pubkey} name={name} style={[MINCHO_BOLD, { fontSize: 16 }]} />
            {/* 筆の線（名前の下にかすれた墨） */}
            <View
              pointerEvents="none"
              style={{ position: "absolute", left: 0, bottom: 0, width: "75%", maxWidth: 96, height: 3.5, borderTopRightRadius: 3, borderBottomRightRadius: 1, borderTopLeftRadius: 1, borderBottomLeftRadius: 3, backgroundColor: withAlpha(colors.fg, 0.82), transform: [{ rotate: "-1.5deg" }] }}
            />
          </View>
          <TimeStamp key={event.created_at} at={event.created_at} className="shrink-0" style={[MINCHO, { fontSize: 12 }]} />
          <View className="ml-auto">
            <Hanko name={name} color={light ? SHU.light : SHU.dark} />
          </View>
        </View>
        <BodyFont.Provider value={FONT_MINCHO}>
          <View style={{ gap: 4, minWidth: 0 }}>{content}</View>
        </BodyFont.Provider>
        {stats}
      </View>
    </View>
  );
}

/** ネオン：人ごとのネオンの色の輪のアイコン、丸い太字の名前（同じ色）、「// 3分」 */
function NeonBody({ event, content, stats }: BodyProps) {
  const { light } = useTheme();
  const { name, handle } = useWho(event.pubkey);
  const glow = neonPerson(event.pubkey, light);
  return (
    <View className="flex-row" style={{ gap: 11 }}>
      <View style={{ borderRadius: 999, borderWidth: 2, borderColor: glow, padding: 2, alignSelf: "flex-start" }}>
        <Face pubkey={event.pubkey} name={name} size={40} />
      </View>
      <View className="flex-1" style={{ minWidth: 0, gap: 4 }}>
        <View className="flex-row items-center" style={{ gap: 6 }}>
          <NameLink pubkey={event.pubkey} name={name} round style={{ fontSize: 15.5, color: glow }} />
          {handle ? (
            <Txt tone="sub" className="shrink" numberOfLines={1} style={{ fontSize: 12 }}>
              {handle}
            </Txt>
          ) : null}
          <View className="ml-auto shrink-0 flex-row items-center pl-[6px]" style={{ gap: 3 }}>
            <Txt tone="sub" style={[MONO, { fontSize: 11.5 }]}>
              {"//"}
            </Txt>
            <TimeStamp key={event.created_at} at={event.created_at} style={[MONO, { fontSize: 11.5 }]} />
          </View>
        </View>
        {content}
        {stats}
      </View>
    </View>
  );
}

/**
 * RPG：名前の札（RPG の窓の中では、上の縁に重なる）と、顔の絵の横のせりふ。最後に ▼。のろし中は黄色い「！」。
 * 札を縁に重ねる量：窓の縁（3）＋すき間（2）＋内の線（1.5）＋行の上の余白（13）と、札の高さの半分（13）
 */
const RPG_TAB_LIFT = -32;
function RpgBody({ event, content, stats }: BodyProps) {
  const { colors } = useTheme();
  const inRpg = useFrameKind() === "rpg";
  const { name } = useWho(event.pubkey);
  const hot = useHot(event);
  return (
    <View style={{ gap: 8 }}>
      <View className="flex-row items-center" style={[{ gap: 6 }, inRpg ? { marginTop: RPG_TAB_LIFT } : null]}>
        <View
          className="shrink flex-row items-center"
          style={{ gap: 7, minWidth: 0, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 5, borderWidth: 2, borderColor: inRpg ? "#f4f6ff" : colors.fg, backgroundColor: colors.panel }}
        >
          <NameLink pubkey={event.pubkey} name={name} style={[MONO, { fontWeight: "700", fontSize: 13.5 }]} />
          <TimeStamp key={event.created_at} at={event.created_at} className="shrink-0" style={[MONO, { fontSize: 11 }]} />
        </View>
        {hot ? (
          <View accessibilityLabel={t("のろし中")} style={{ backgroundColor: colors.accent, borderRadius: 5, paddingHorizontal: 7, paddingVertical: 2, borderWidth: 2, borderColor: inRpg ? "#f4f6ff" : colors.fg }}>
            <Txt tone="panel" maxFontSizeMultiplier={1.2} style={[MONO, { fontWeight: "700", fontSize: 12 }]}>
              {t("！のろし中")}
            </Txt>
          </View>
        ) : null}
      </View>
      <View className="flex-row" style={{ gap: 10 }}>
        <View style={{ borderRadius: 6, borderWidth: 2, borderColor: inRpg ? "#f4f6ff" : colors.fg, alignSelf: "flex-start", overflow: "hidden" }}>
          <Face pubkey={event.pubkey} name={name} size={44} radius={3} />
        </View>
        <View className="flex-1" style={{ minWidth: 0, gap: 4 }}>
          {content}
          <Txt tone="accent" maxFontSizeMultiplier={1} accessible={false} style={{ alignSelf: "flex-end", fontSize: 11, lineHeight: 13 }}>
            ▼
          </Txt>
        </View>
      </View>
      {stats}
    </View>
  );
}

/** コミック：黄色い名前の札（少し傾けて）と、しっぽのある吹き出しの本文 */
function ComicBody({ event, content, stats }: BodyProps) {
  const { colors, light } = useTheme();
  const { name } = useWho(event.pubkey);
  const ink = comicInk(light);
  return (
    <View className="flex-row" style={{ gap: 10 }}>
      <View style={{ borderRadius: 999, borderWidth: 2.5, borderColor: ink, alignSelf: "flex-start" }}>
        <Face pubkey={event.pubkey} name={name} size={40} />
      </View>
      <View className="flex-1" style={{ minWidth: 0, gap: 7 }}>
        <View className="flex-row items-center" style={{ gap: 6 }}>
          <View
            className="shrink"
            style={{ minWidth: 0, backgroundColor: COMIC_YELLOW, borderWidth: 2, borderColor: ink, borderRadius: 4, paddingHorizontal: 7, paddingVertical: 1, transform: [{ rotate: "-2deg" }] }}
          >
            <NameLink pubkey={event.pubkey} name={name} style={{ color: COMIC_DARK, fontWeight: "900", fontSize: 14 }} />
          </View>
          <TimeStamp key={event.created_at} at={event.created_at} className="ml-auto shrink-0 pl-[6px] text-[11.5px] font-bold" />
        </View>
        <View style={{ borderWidth: 2.5, borderColor: ink, borderRadius: 16, backgroundColor: colors.panel, paddingHorizontal: 12, paddingVertical: 8, gap: 4, minWidth: 0 }}>
          {/* 吹き出しのしっぽ（アイコンのほうへ） */}
          <View
            pointerEvents="none"
            style={{ position: "absolute", left: -8.5, top: 11, width: 13, height: 13, backgroundColor: colors.panel, borderLeftWidth: 2.5, borderBottomWidth: 2.5, borderColor: ink, transform: [{ rotate: "45deg" }] }}
          />
          {content}
        </View>
        {stats}
      </View>
    </View>
  );
}
