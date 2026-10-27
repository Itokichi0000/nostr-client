// 一覧の投稿の枠（設定 → 見た目 の「投稿の枠」）。線で区切るほかは、角の丸いカードに入れ、
// 人ごとに決まる色（personColor）で縁・地・マスキングテープを付ける
import type { ReactNode } from "react";
import { View } from "react-native";

import { personColor, type PostFrameId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";

/** カードのあいだ・左右の余白 */
const GAP = 6;
const SIDE = 10;

export function PostFrame({ frame, pubkey, children }: { frame: PostFrameId; pubkey: string; children: ReactNode }) {
  const { colors, light } = useTheme();
  if (frame === "line") return <>{children}</>;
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
