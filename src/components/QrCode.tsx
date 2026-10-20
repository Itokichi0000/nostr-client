import qrcodeGenerator from "qrcode-generator";
import { useMemo } from "react";
import Svg, { Path, Rect } from "react-native-svg";

import { useTheme } from "@/theme/ThemeProvider";

/**
 * QR コード（qrcode-generator で作り、react-native-svg で描く）。
 * 読み取りやすいよう、どのテーマでも「明るい地に暗い点」にする
 */
export function QrCode({ value, size }: { value: string; size: number }) {
  const theme = useTheme();
  const light = theme.light ? theme.colors.papier : theme.colors.creme;
  const dark = theme.light ? theme.colors.creme : theme.colors.papier;
  const { d, n } = useMemo(() => {
    const qr = qrcodeGenerator(0, "M");
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let path = "";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
    }
    // 周りに 4 マスの余白（クワイエットゾーン）をとる
    return { d: path, n: count + 8 };
  }, [value]);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
      <Rect x={0} y={0} width={n} height={n} fill={light} />
      <Path d={d} fill={dark} />
    </Svg>
  );
}
