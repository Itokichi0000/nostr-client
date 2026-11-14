// 一覧の投稿の枠（設定 → 見た目 の「投稿の枠」）。線で区切るほかは、角の丸いカードに入れ、
// 人ごとに決まる色（personColor）で縁・地・マスキングテープを付ける。
// おもち（mochi）は、その人の色の厚みのあるぷっくりカード。行（NoteRow）を押すと、カードごとむにっと沈む（FramePress）。
// 長押しのあいだは、どの枠もゆっくり沈み続け、メニューが開くとぽんと戻る（iPhone の長押しメニューの「のぞき見」。usePeek）
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";

import { displayName } from "@/lib/format";
import { comicInk, scopedTheme } from "@/theme/designThemes";
import { FONT_MONO } from "@/theme/fonts";
import { isDesignId, personColor, type DesignId, type PostFrameId } from "@/theme/postLook";
import { PaletteScope, useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha, type Theme } from "@/theme/themes";
import { Enter } from "../Enter";
import { SquishView, usePeek } from "../pressFx";
import { Txt } from "../Txt";
import { t } from "@/i18n";

/** カードのあいだ・左右の余白 */
const GAP = 6;
const SIDE = 10;

/** おもちのカードの角の丸み（行の押した色・のろし中の地も同じ丸みにする） */
export const MOCHI_RADIUS = 24;

/**
 * 枠の中の行に、押した・離した・長押しが決まったを伝える（カードごと沈ませる）。round はおもちのカード（角が丸い）。
 * radius は、行の押した色・のろし中の地を合わせる角の丸み（おもちのほかの、角の丸いデザインの枠）
 */
type FramePressValue = { onPressIn: () => void; onPressOut: () => void; onLongPress: () => void; round: boolean; radius: number };
const FramePress = createContext<FramePressValue | null>(null);
export const useFramePress = () => useContext(FramePress);

/** いまの枠（中の並べ方が、枠に合わせて形を変えるときに使う。Sats-OS の題の帯・RPG の名前の札） */
const FrameKind = createContext<PostFrameId | null>(null);
export const useFrameKind = () => useContext(FrameKind);
/** 枠の中の、もう 1 段内側の投稿（リポストの中身）。題の帯・名前の札を枠に合わせない */
export function FrameKindReset({ children }: { children: ReactNode }) {
  return <FrameKind.Provider value={null}>{children}</FrameKind.Provider>;
}

/**
 * おもちのカードの色（その人の色を、カードの地に混ぜた不透明な色。半透明にすると重ねて塗る手間が増える）。
 * ふちは淡く、下の厚みは少し濃く
 */
export function mochiColors(pubkey: string, panel: string, light: boolean) {
  const color = personColor(pubkey);
  return {
    rim: mixColor(panel, color, light ? 0.3 : 0.34),
    ledge: mixColor(panel, color, light ? 0.62 : 0.55),
  };
}

/** おもち：厚みのあるぷっくりカード。影（ぼかし）は付けない（一覧の行ごとに影を描くと重い）。下のふちを太くして厚みに見せる */
function MochiCard({ pubkey, children }: { pubkey: string; children: ReactNode }) {
  const { colors, light } = useTheme();
  const { rim, ledge } = mochiColors(pubkey, colors.panel, light);
  return (
    <View style={{ marginHorizontal: SIDE, marginVertical: GAP }}>
      <Peek round>
        <View
          style={{
            borderRadius: MOCHI_RADIUS,
            backgroundColor: colors.panel,
            borderWidth: 2,
            borderColor: rim,
            borderBottomWidth: 5,
            borderBottomColor: ledge,
          }}
        >
          {children}
        </View>
      </Peek>
    </View>
  );
}

/**
 * 押すと沈み、長押しのあいだはゆっくり沈み続け、メニューが開くとぽんと戻る入れもの。中の行（NoteRow）が FramePress で動かす。
 * 動きは React Native の Animated（Web は CSS）なので、押すまで何もしない（一覧の行ごとに置いてよい。10-63 章）
 */
function Peek({ round, radius = 0, children }: { round: boolean; radius?: number; children: ReactNode }) {
  const peek = usePeek();
  const press = useMemo(
    () => ({ onPressIn: peek.onPressIn, onPressOut: peek.onPressOut, onLongPress: peek.onLongPress, round, radius }),
    [peek.onPressIn, peek.onPressOut, peek.onLongPress, round, radius],
  );
  return (
    <SquishView style={peek.style}>
      <FramePress.Provider value={press}>{children}</FramePress.Provider>
    </SquishView>
  );
}

/** アプリを開いてすぐ（はじめの読み込み）の投稿は、ふわっと出さない（一度にたくさん動かさない） */
const APP_START = Date.now();
const SETTLE_MS = 4000;
/** 新しいとみなす投稿（書かれてから） */
const FRESH_SEC = 180;
/** はじめて画面に出した投稿（id → そのときの判断と、動きはじめるまでの遅れ）。同じ投稿が使い回しで出し直されても、2 回目は動かさない */
const firstShown = new Map<string, { at: number; fresh: boolean; delay: number }>();
const MAX_SHOWN = 3000;
/** 同じ描き直しの中・動いている途中で聞かれても同じ答えを返す長さ（浮かぶ動きと順に出す遅れが収まる長さ） */
const HOLD_MS = 1500;

/**
 * この投稿を、ふわっと浮かび上がらせて出すか：開いてしばらくたってから、はじめて画面に出す、書かれたばかりの投稿だけ
 * （新着が届いた・↑ N 件で入れた・フィードを替えた）。さかのぼって読んだ古い投稿は動かさない。
 * delay（順に出す遅れ）も、はじめて決めたときのものを使い続ける（新着が上に足されて行の番号が変わっても、動きの途中でずらさない）
 */
function freshPost(id: string, createdAt: number | undefined, firstArrival = false, delay = 0): { fresh: boolean; delay: number } {
  const now = Date.now();
  const hit = firstShown.get(id);
  // 同じ描き直しの中で 2 回聞かれても同じ答え（HOLD_MS のあいだ）。それより後に出し直したときは動かさない
  if (hit) return { fresh: hit.fresh && now - hit.at < HOLD_MS, delay: hit.delay };
  const fresh = firstArrival || (now - APP_START > SETTLE_MS && createdAt !== undefined && now / 1000 - createdAt < FRESH_SEC);
  firstShown.set(id, { at: now, fresh, delay: fresh ? delay : 0 });
  if (firstShown.size > MAX_SHOWN) firstShown.delete(firstShown.keys().next().value!);
  return { fresh, delay: fresh ? delay : 0 };
}

export function PostFrame({
  frame,
  pubkey,
  enterKey,
  enterAt,
  enterInitial = false,
  enterDelay = 0,
  children,
}: {
  frame: PostFrameId;
  pubkey: string;
  /** 一覧の投稿の id。新しく届いた投稿なら、ふわっと浮かび上がって出る（見本では渡さない） */
  enterKey?: string;
  /** その投稿の時刻（created_at） */
  enterAt?: number;
  /** 初回ロード時の先頭数件だけ演出（スクロールで現れた行には付けない） */
  enterInitial?: boolean;
  /** いくつか一緒に出るとき（はじめの読み込み・↑ N 件）、上から順に少しずつ遅らせる（motionTokens の staggerDelay） */
  enterDelay?: number;
  children: ReactNode;
}) {
  // 一覧の行は使い回されるので、投稿が替わったときに決め直す
  const decide = () => ({ key: enterKey, ...(enterKey ? freshPost(enterKey, enterAt, enterInitial, enterDelay) : { fresh: false, delay: 0 }) });
  const [seen, setSeen] = useState(decide);
  if (seen.key !== enterKey) setSeen(decide());
  const playKey = seen.fresh && enterKey ? enterKey : null;
  return (
    <Enter playKey={playKey} delay={playKey ? seen.delay : 0}>
      <Frame frame={frame} pubkey={pubkey}>
        {children}
      </Frame>
    </Enter>
  );
}

function Frame({ frame, pubkey, children }: { frame: PostFrameId; pubkey: string; children: ReactNode }) {
  const theme = useTheme();
  const { colors, light } = theme;
  if (frame === "line") return <Peek round={false}>{children}</Peek>;
  if (frame === "mochi") return <MochiCard pubkey={pubkey}>{children}</MochiCard>;
  if (isDesignId(frame))
    return (
      <FrameKind.Provider value={frame}>
        <DesignFrame frame={frame} pubkey={pubkey} theme={theme}>
          {children}
        </DesignFrame>
      </FrameKind.Provider>
    );
  const color = personColor(pubkey);
  const card = {
    borderRadius: 18,
    backgroundColor: colors.panel,
    // 影は付けない（一覧の行ごとに影を描くと、スクロールが重くなる。特に iPhone）。細い線で囲む
    borderWidth: 1,
    borderColor: light ? "#e6e0ee" : colors.line,
  } as const;
  return (
    <Peek round={false}>
    <View style={{ marginHorizontal: SIDE, marginVertical: GAP, paddingTop: frame === "tape" ? 4 : 0 }}>
      <View
        style={[
          card,
          frame === "color" ? { borderLeftWidth: 5, borderLeftColor: color, borderWidth: 1.5, borderColor: withAlpha(color, light ? 0.3 : 0.4) } : null,
          frame === "tint" ? { borderWidth: 1.5, borderColor: withAlpha(color, light ? 0.35 : 0.45) } : null,
          { overflow: "hidden" },
        ]}
      >
        {frame === "tint" ? <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: withAlpha(color, light ? 0.1 : 0.14) }} /> : null}
        {children}
      </View>
      {frame === "tape" ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: -2,
            left: 26,
            width: 58,
            height: 16,
            borderRadius: 2,
            backgroundColor: withAlpha(color, light ? 0.55 : 0.6),
            transform: [{ rotate: "-5deg" }],
            borderLeftWidth: 2,
            borderRightWidth: 2,
            borderStyle: "dashed",
            borderColor: withAlpha("#ffffff", 0.6),
          }}
        />
      ) : null}
    </View>
    </Peek>
  );
}

// ─── くせのあるデザインの枠（2026-11-02） ───────────────
// 影はぼかさない（ずらした板を下に置く）。一覧の行ごとに置くので、部品は少なく、ずっと動くものは置かない（10-42・10-63 章）

/** Sats-OS の題の帯：左に「● note」、真ん中に書いた人の名前（ファイルの名前のように）、右に −＋×（飾り） */
function WindowTitle({ pubkey }: { pubkey: string }) {
  const { colors } = useTheme();
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <View
      style={{ height: 26, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, borderBottomWidth: 2.5, borderBottomColor: colors.accent, backgroundColor: colors.soft }}
    >
      <Txt maxFontSizeMultiplier={1.2} style={{ fontFamily: FONT_MONO, fontSize: 11, fontWeight: "700", color: colors.deep }}>
        ● note
      </Txt>
      <Txt
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
        accessibilityRole="link"
        accessibilityLabel={t("{name} のプロフィール", { name })}
        onPress={() => router.push(`/user/${pubkey}`)}
        style={{ flex: 1, textAlign: "center", fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: "700" }}
      >
        {name}
      </Txt>
      <Txt tone="sub" maxFontSizeMultiplier={1.2} style={{ fontFamily: FONT_MONO, fontSize: 12, letterSpacing: 2 }} accessibilityElementsHidden importantForAccessibility="no">{/* i18n-ignore（窓の飾り） */}
        −＋×
      </Txt>
    </View>
  );
}

/** ターミナルの上の帯：3 つの丸と題 */
const TERMINAL_DOTS = ["#ff5f57", "#febc2e", "#28c840"];
function TerminalBar() {
  const { colors } = useTheme();
  return (
    <View
      style={{ height: 22, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, backgroundColor: colors.chip, borderBottomWidth: 1, borderBottomColor: colors.line }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {TERMINAL_DOTS.map((dot) => (
        <View key={dot} style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: dot }} />
      ))}
      <Txt tone="sub" maxFontSizeMultiplier={1.2} style={{ flex: 1, textAlign: "center", fontFamily: FONT_MONO, fontSize: 10.5, marginRight: 39 }}>
        ~/nostr — zsh
      </Txt>
    </View>
  );
}

function DesignFrame({ frame, pubkey, theme, children }: { frame: DesignId; pubkey: string; theme: Theme; children: ReactNode }) {
  const { colors, light } = theme;
  const scoped = scopedTheme(frame, theme);
  const c = scoped?.colors ?? colors;
  const testID = `post-frame-${frame}`;

  if (frame === "window") {
    // Sats-OS：橙の太い枠・題の帯・右下へずらした濃い影（角は丸めない）
    return (
      <Peek round={false}>
        <View testID={testID} style={{ marginLeft: SIDE, marginRight: SIDE + 5, marginTop: GAP + 1, marginBottom: GAP + 6 }}>
          <View pointerEvents="none" style={{ position: "absolute", left: 6, top: 6, right: -5, bottom: -5, backgroundColor: colors.deep }} />
          <View style={{ borderWidth: 2.5, borderColor: colors.accent, backgroundColor: colors.panel }}>
            <WindowTitle pubkey={pubkey} />
            {children}
          </View>
        </View>
      </Peek>
    );
  }
  if (frame === "comic") {
    // コミック：太い線のコマと、ずらした影（明るい地は黒、暗い地はアクセントの色）
    const ink = comicInk(light);
    return (
      <Peek round={false} radius={11}>
        <View testID={testID} style={{ marginLeft: SIDE, marginRight: SIDE + 4, marginTop: GAP, marginBottom: GAP + 4 }}>
          <View pointerEvents="none" style={{ position: "absolute", left: 5, top: 5, right: -4, bottom: -4, borderRadius: 14, backgroundColor: light ? ink : colors.accent }} />
          <View style={{ borderRadius: 14, borderWidth: 2.5, borderColor: ink, backgroundColor: colors.panel, overflow: "hidden" }}>{children}</View>
        </View>
      </Peek>
    );
  }
  if (!scoped) return <Peek round={false}>{children}</Peek>;
  if (frame === "terminal") {
    return (
      <Peek round={false}>
        <View testID={testID} style={{ marginHorizontal: SIDE, marginVertical: GAP }}>
          <PaletteScope theme={scoped} style={{ borderRadius: 10, backgroundColor: c.panel, borderWidth: 1.5, borderColor: c.line, overflow: "hidden" }}>
            <TerminalBar />
            {children}
          </PaletteScope>
        </View>
      </Peek>
    );
  }
  if (frame === "news") {
    // 新聞：生成りの紙の上下に罫線（上は太い線と細い線の二重）。角は丸めない
    return (
      <Peek round={false}>
        <View testID={testID} style={{ marginHorizontal: SIDE, marginVertical: GAP }}>
          <PaletteScope theme={scoped} style={{ backgroundColor: c.panel, borderTopWidth: 3, borderTopColor: c.fg, borderBottomWidth: 1, borderBottomColor: c.fg }}>
            <View style={{ height: 1, marginTop: 2, backgroundColor: c.fg }} />
            {children}
          </PaletteScope>
        </View>
      </Peek>
    );
  }
  if (frame === "washi") {
    // 和紙と墨：和紙の地と、左の墨の線（紙のすじの模様は付けない：行ごとにグラデーションの模様を描くと重くなりやすく、iPhone では repeating-linear-gradient を描けないこともある）
    return (
      <Peek round={false} radius={6}>
        <View testID={testID} style={{ marginHorizontal: SIDE, marginVertical: GAP }}>
          <PaletteScope theme={scoped} style={{ borderRadius: 6, backgroundColor: c.panel, borderWidth: 1, borderColor: c.line, overflow: "hidden" }}>
            <View
              pointerEvents="none"
              style={{ position: "absolute", left: 0, top: 12, bottom: 12, width: 4, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: withAlpha(c.fg, 0.8) }}
            />
            {children}
          </PaletteScope>
        </View>
      </Peek>
    );
  }
  if (frame === "neon") {
    // ネオン：外はピンク、内は水色の二重の線（光のぼかしは付けない。線を重ねて光って見せる）
    return (
      <Peek round={false} radius={11}>
        <View testID={testID} style={{ marginHorizontal: SIDE, marginVertical: GAP }}>
          <PaletteScope theme={scoped} style={{ borderRadius: 16, borderWidth: 2, borderColor: c.hot, padding: 2, backgroundColor: c.page }}>
            <View style={{ borderRadius: 12, borderWidth: 1, borderColor: c.accent, backgroundColor: c.panel, overflow: "hidden" }}>{children}</View>
          </PaletteScope>
        </View>
      </Peek>
    );
  }
  // RPG：青いメッセージの窓に白い二重の縁。名前の札（並べ方の RPG）が上の縁に重なるので、上をあける
  return (
    <Peek round={false} radius={5}>
      <View testID={testID} style={{ marginHorizontal: SIDE, marginTop: GAP + 12, marginBottom: GAP + 2 }}>
        <PaletteScope
          theme={scoped}
          style={{ borderRadius: 9, borderWidth: 3, borderColor: "#f4f6ff", backgroundColor: c.panel, experimental_backgroundImage: RPG_GLOSS }}
        >
          <View style={{ margin: 2, borderRadius: 5, borderWidth: 1.5, borderColor: "#8494ee" }}>{children}</View>
        </PaletteScope>
      </View>
    </Peek>
  );
}

/** RPG の窓の上のつや（上だけ少し明るい青） */
const RPG_GLOSS = "linear-gradient(180deg, #2c40c6 0%, #18238a 60%)";
