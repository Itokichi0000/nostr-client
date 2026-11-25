// 一覧の投稿の枠。設定の「投稿の並べ方」で決まる：おもち（mochi）と、飾りなし（flat。区切り線のリスト）。
// おもちは、その人の色の厚みのあるぷっくりカード。行（NoteRow）を押すと、カードごとむにっと沈む（FramePress）。
// 長押しのあいだは、どの枠もゆっくり沈み続け、メニューが開くとぽんと戻る（iPhone の長押しメニューの「のぞき見」。usePeek）
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Platform, View, type ViewStyle } from "react-native";

import { isInFlight, useInFlight } from "@/nostr/postsInFlight";

import { personColor, type PostFrameId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor } from "@/theme/themes";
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
function MochiCard({ pubkey, dim, children }: { pubkey: string; dim: boolean; children: ReactNode }) {
  const { colors, light } = useTheme();
  const { rim, ledge } = mochiColors(pubkey, colors.panel, light);
  return (
    <View style={[{ marginHorizontal: SIDE, marginVertical: GAP }, dimStyle(dim)]}>
      <Peek round>
        <View
          testID="post-frame-mochi"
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
  // 自分がいま上げた投稿（まだ届いていない）は、開いた直後でも必ずふわっと入れる（押した → 一覧の先頭に浮かぶ、をつなげる）
  const fresh = firstArrival || isInFlight(id) || (now - APP_START > SETTLE_MS && createdAt !== undefined && now / 1000 - createdAt < FRESH_SEC);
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
  // 自分の投稿で、まだリレーに届いていないあいだは淡く（届いたら濃く。いいね・リポストの Pending と同じ見分け）
  const dim = useInFlight(enterKey);
  return (
    <Enter playKey={playKey} delay={playKey ? seen.delay : 0}>
      <Frame frame={frame} pubkey={pubkey} dim={dim}>
        {children}
      </Frame>
    </Enter>
  );
}

function Frame({ frame, pubkey, dim, children }: { frame: PostFrameId; pubkey: string; dim: boolean; children: ReactNode }) {
  if (frame === "flat") return <FlatRow dim={dim}>{children}</FlatRow>;
  return <MochiCard pubkey={pubkey} dim={dim}>{children}</MochiCard>;
}

/**
 * 送っているあいだの淡さ。Web は CSS の transition（淡くなるのは速く、濃くなるのはゆっくり）。iPhone・Android は値だけ
 * （行ごとに Animated の部品を置かない。10-63 章）。淡くないときは何も付けない（ふつうの行の style を変えない）
 */
const DIM = 0.55;
function dimStyle(dim: boolean): ViewStyle | null {
  if (Platform.OS !== "web") return dim ? { opacity: DIM } : null;
  return { opacity: dim ? DIM : 1, transitionProperty: "opacity", transitionDuration: dim ? "120ms" : "420ms" } as ViewStyle;
}

/**
 * 飾りなし（区切り線のリスト。X・Bluesky と同じ形）：地はパネルの色、下に細い線。カードのあいだはあけない。
 * 押したとき・長押しのときの沈む動きは、ほかの枠と同じ（Peek）
 */
function FlatRow({ dim, children }: { dim: boolean; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View testID="post-frame-flat" style={[{ backgroundColor: colors.panel, borderBottomWidth: 1, borderBottomColor: colors.line }, dimStyle(dim)]}>
      <Peek round={false}>{children}</Peek>
    </View>
  );
}
