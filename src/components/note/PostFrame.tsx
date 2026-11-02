// 一覧の投稿の枠（設定 → 見た目 の「投稿の枠」）。線で区切るほかは、角の丸いカードに入れ、
// 人ごとに決まる色（personColor）で縁・地・マスキングテープを付ける。
// おもち（mochi）は、その人の色の厚みのあるぷっくりカード。行（NoteRow）を押すと、カードごとむにっと沈む（FramePress）。
// 長押しのあいだは、どの枠もゆっくり沈み続け、メニューが開くとぽんと戻る（iPhone の長押しメニューの「のぞき見」。usePeek）
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";

import { personColor, type PostFrameId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha } from "@/theme/themes";
import { Enter } from "../Enter";
import { SquishView, usePeek } from "../pressFx";

/** カードのあいだ・左右の余白 */
const GAP = 6;
const SIDE = 10;

/** おもちのカードの角の丸み（行の押した色・のろし中の地も同じ丸みにする） */
export const MOCHI_RADIUS = 24;

/** 枠の中の行に、押した・離した・長押しが決まったを伝える（カードごと沈ませる）。round はおもちのカード（角が丸い） */
type FramePressValue = { onPressIn: () => void; onPressOut: () => void; onLongPress: () => void; round: boolean };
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
function Peek({ round, children }: { round: boolean; children: ReactNode }) {
  const peek = usePeek();
  const press = useMemo(
    () => ({ onPressIn: peek.onPressIn, onPressOut: peek.onPressOut, onLongPress: peek.onLongPress, round }),
    [peek.onPressIn, peek.onPressOut, peek.onLongPress, round],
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
/** はじめて画面に出した投稿（id → そのときの判断）。同じ投稿が使い回しで出し直されても、2 回目は動かさない */
const firstShown = new Map<string, { at: number; fresh: boolean }>();
const MAX_SHOWN = 3000;

/**
 * この投稿を、ふわっと浮かび上がらせて出すか：開いてしばらくたってから、はじめて画面に出す、書かれたばかりの投稿だけ
 * （新着が届いた・↑ N 件で入れた・フィードを替えた）。さかのぼって読んだ古い投稿は動かさない
 */
function freshPost(id: string, createdAt: number | undefined): boolean {
  const now = Date.now();
  const hit = firstShown.get(id);
  // 同じ描き直しの中で 2 回聞かれても同じ答え（1.2 秒のあいだ）。それより後に出し直したときは動かさない
  if (hit) return hit.fresh && now - hit.at < 1200;
  const fresh = now - APP_START > SETTLE_MS && createdAt !== undefined && now / 1000 - createdAt < FRESH_SEC;
  firstShown.set(id, { at: now, fresh });
  if (firstShown.size > MAX_SHOWN) firstShown.delete(firstShown.keys().next().value!);
  return fresh;
}

export function PostFrame({
  frame,
  pubkey,
  enterKey,
  enterAt,
  children,
}: {
  frame: PostFrameId;
  pubkey: string;
  /** 一覧の投稿の id。新しく届いた投稿なら、ふわっと浮かび上がって出る（見本では渡さない） */
  enterKey?: string;
  /** その投稿の時刻（created_at） */
  enterAt?: number;
  children: ReactNode;
}) {
  // 一覧の行は使い回されるので、投稿が替わったときに決め直す
  const [seen, setSeen] = useState(() => ({ key: enterKey, fresh: enterKey ? freshPost(enterKey, enterAt) : false }));
  if (seen.key !== enterKey) setSeen({ key: enterKey, fresh: enterKey ? freshPost(enterKey, enterAt) : false });
  const playKey = seen.fresh && enterKey ? enterKey : null;
  return (
    <Enter playKey={playKey}>
      <Frame frame={frame} pubkey={pubkey}>
        {children}
      </Frame>
    </Enter>
  );
}

function Frame({ frame, pubkey, children }: { frame: PostFrameId; pubkey: string; children: ReactNode }) {
  const { colors, light } = useTheme();
  if (frame === "line") return <Peek round={false}>{children}</Peek>;
  if (frame === "mochi") return <MochiCard pubkey={pubkey}>{children}</MochiCard>;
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
