// 一覧の投稿の枠。形は着せ替えで決まる：ポップ（太い線とずらした影のカード）と、おもち（mochi）。
// おもちは、その人の色の厚みのあるぷっくりカード。行（NoteRow）を押すと、カードごとむにっと沈む（FramePress）。
// 長押しのあいだは、どの枠もゆっくり沈み続け、メニューが開くとぽんと戻る（iPhone の長押しメニューの「のぞき見」。usePeek）
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";

import { personColor, type PostFrameId } from "@/theme/postLook";
import { pick } from "@/theme/skins";
import { PaletteScope, useSkin, useTheme } from "@/theme/ThemeProvider";
import { mixColor } from "@/theme/themes";
import { paperTheme } from "../skin/Pop";
import { Enter } from "../Enter";
import { SquishView, usePeek } from "../pressFx";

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
  if (frame === "flat") return <FlatRow>{children}</FlatRow>;
  if (frame === "pop") return <PopCard pubkey={pubkey}>{children}</PopCard>;
  return <MochiCard pubkey={pubkey}>{children}</MochiCard>;
}

/**
 * 飾りなし（区切り線のリスト。X・Bluesky と同じ形）：地はパネルの色、下に細い線。カードのあいだはあけない。
 * 押したとき・長押しのときの沈む動きは、ほかの枠と同じ（Peek）
 */
function FlatRow({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View testID="post-frame-flat" style={{ backgroundColor: colors.panel, borderBottomWidth: 1, borderBottomColor: colors.line }}>
      <Peek round={false}>{children}</Peek>
    </View>
  );
}

/**
 * ポップ：太い線のカードと、右下へずらした影（ぼかさない。下に板を 1 枚置く）。人ごとの色のカード・影の色（夜のポップはネオン）・
 * 傾きとテープ（ステッカー帳）は着せ替えで決まる。一覧の行ごとに置くので、部品は少なく、ずっと動くものは置かない（10-42・10-63 章）
 */
function PopCard({ pubkey, children }: { pubkey: string; children: ReactNode }) {
  const { colors } = useTheme();
  const { skin, line, personCards } = useSkin();
  const bg = personCards ? skin.cardColors[pick(pubkey, skin.cardColors.length)] : colors.panel;
  const shadow = skin.shadowColors[pick(pubkey, skin.shadowColors.length, 14)];
  const tilt = skin.tilt ? (pick(pubkey, 5, 20) - 2) * 0.55 : 0;
  const d = skin.shadow;
  return (
    <View style={{ marginLeft: SIDE, marginRight: SIDE + d, marginTop: GAP + (skin.tape ? 4 : 0), marginBottom: GAP + d, transform: tilt ? [{ rotate: `${tilt}deg` }] : undefined }}>
      <View pointerEvents="none" style={{ position: "absolute", left: d, top: d, right: -d, bottom: -d, borderRadius: skin.radius, backgroundColor: shadow }} />
      <Peek round={false} radius={Math.max(0, skin.radius - line)}>
        <View testID="post-frame-pop" style={{ borderRadius: skin.radius, borderWidth: line, borderColor: skin.ink, backgroundColor: bg, overflow: "hidden" }}>
          {/* 人ごとの色のカードの上では、文字の色を濃く（夜の着せ替えでも読めるように） */}
          {personCards ? <PaletteScope theme={paperTheme(colors)}>{children}</PaletteScope> : children}
        </View>
      </Peek>
      {skin.tape ? (
        <View
          pointerEvents="none"
          style={{ position: "absolute", top: -8, left: "50%", marginLeft: -32, width: 64, height: 18, backgroundColor: "rgba(255,226,120,0.78)", transform: [{ rotate: "-3deg" }] }}
        />
      ) : null}
    </View>
  );
}

/** 人ごとの色のカード（明るい地）の上の色：文字は濃く、ほかはいまのテーマのまま（同じ色には同じものを返す） */
