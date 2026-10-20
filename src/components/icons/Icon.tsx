import { memo } from "react";
import Svg, { Path } from "react-native-svg";

import type { Token } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { ICON_DEFS, type IconName } from "./data";

export type { IconName };

type Props = {
  name: IconName;
  /** 大きさ（既定 20） */
  size?: number;
  /** 色のトークン（既定 fg） */
  tone?: Token;
  /** 線の太さ（既定 1.9。選択中は太くする） */
  weight?: number;
  /** トークンにない色で描くとき（画像ビューアーの黒い地の上など） */
  color?: string;
};

/** 線のアイコン。文字と同じ色トークンで描く */
export const Icon = memo(function Icon({ name, size = 20, tone = "fg", weight = 1.9, color: raw }: Props) {
  const { colors } = useTheme();
  const def = ICON_DEFS[name];
  const color = raw ?? colors[tone];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" pointerEvents="none">
      <Path
        d={def.d}
        fill={def.fill ? color : "none"}
        stroke={color}
        strokeWidth={def.fill ? 0.8 : weight}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
});
