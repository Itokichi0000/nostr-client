// 一覧の投稿の枠（設定 → 見た目 の「投稿の枠」）。線で区切るほかは、角の丸いカードに入れ、
// 人ごとに決まる色（personColor）で縁・地・マスキングテープを付ける。
// おもち（mochi）は、その人の色の厚みのあるぷっくりカード。行（NoteRow）を押すと、カードごとむにっと沈む（FramePress）
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { View } from "react-native";

import { personColor, type PostFrameId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha } from "@/theme/themes";
import { SquishView, useSquish } from "../pressFx";

/** カードのあいだ・左右の余白 */
const GAP = 6;
const SIDE = 10;

/** おもちのカードの角の丸み（行の押した色・のろし中の地も同じ丸みにする） */
export const MOCHI_RADIUS = 24;

/** 枠の中の行に、押した・離したを伝える（おもちのカードごと沈ませる） */
type FramePressValue = { onPressIn: () => void; onPressOut: () => void };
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
  const squish = useSquish(0.975);
  const { rim, ledge } = mochiColors(pubkey, colors.panel, light);
  const press = useMemo(() => ({ onPressIn: squish.onPressIn, onPressOut: squish.onPressOut }), [squish.onPressIn, squish.onPressOut]);
  return (
    <View style={{ marginHorizontal: SIDE, marginVertical: GAP }}>
      <SquishView style={squish.style}>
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
          <FramePress.Provider value={press}>{children}</FramePress.Provider>
        </View>
      </SquishView>
    </View>
  );
}

export function PostFrame({ frame, pubkey, children }: { frame: PostFrameId; pubkey: string; children: ReactNode }) {
  const { colors, light } = useTheme();
  if (frame === "line") return <>{children}</>;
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
  );
}
