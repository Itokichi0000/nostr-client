// 横に送れる並び（フィードの切り替え・通知の種類など）の右端をぼかして、続きがあることを見せる
import type { ReactNode } from "react";
import { View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useSvgId } from "@/lib/svgId";
import { useTheme } from "@/theme/ThemeProvider";

export function FadeEdge({ children, width = 28, color }: { children: ReactNode; width?: number; color?: string }) {
  const { colors } = useTheme();
  const c = color ?? colors.panel;
  const gid = useSvgId("fade-edge");
  return (
    <View>
      {children}
      <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, right: 0, width }}>
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
              <Stop offset={0} stopColor={c} stopOpacity={0} />
              <Stop offset={1} stopColor={c} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width="100%" height="100%" fill={`url(#${gid})`} />
        </Svg>
      </View>
    </View>
  );
}
