import Svg, { Rect } from "react-native-svg";

import { useTheme } from "@/theme/ThemeProvider";

// 仮のドット絵（付録A の見本と同じもの）。【要確認】個人サイトの bitty スプライトに差し替える
const BODY: [number, number, number, number][] = [
  [3, 0, 6, 1],
  [2, 1, 8, 1],
  [1, 2, 10, 4],
  [2, 6, 8, 1],
  [3, 7, 6, 1],
  [3, 8, 1, 1],
  [8, 8, 1, 1],
  [2, 9, 2, 1],
  [8, 9, 2, 1],
];
const FACE: [number, number, number, number][] = [
  [3, 2, 1, 2],
  [8, 2, 1, 2],
  [5, 5, 2, 1],
];

/** ウィンドウのフチに座る bitty */
export function Bitty({ size = 36 }: { size?: number }) {
  const { colors } = useTheme();
  return (
    <Svg width={size} height={(size * 10) / 12} viewBox="0 0 12 10">
      {BODY.map(([x, y, w, h], i) => (
        <Rect key={`b${i}`} x={x} y={y} width={w} height={h} fill={colors.encre} />
      ))}
      {FACE.map(([x, y, w, h], i) => (
        <Rect key={`f${i}`} x={x} y={y} width={w} height={h} fill={colors.papier} />
      ))}
    </Svg>
  );
}
