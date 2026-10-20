import { memo } from "react";
import Svg, { Path } from "react-native-svg";

import type { Token } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { ICON_PATHS, type IconName } from "./data";

export type { IconName };

type Props = {
  name: IconName;
  /** 16 の倍数だと 3 倍の画面でドットがにじまない（既定 16） */
  size?: number;
  /** 色のトークン（既定 creme） */
  tone?: Token;
};

/** ドット絵アイコン。文字と同じ色トークンで塗る */
export const Icon = memo(function Icon({ name, size = 16, tone = "creme" }: Props) {
  const { colors } = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" pointerEvents="none">
      <Path d={ICON_PATHS[name]} fill={colors[tone]} />
    </Svg>
  );
});
