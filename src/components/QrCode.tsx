import qrcodeGenerator from "qrcode-generator";
import { useMemo } from "react";
import { View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { useSvgId } from "@/lib/svgId";
import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "./Txt";
import { t } from "@/i18n";

/** 角の 3 つの目（7×7）か */
function inFinder(r: number, c: number, count: number) {
  const corner = (r0: number, c0: number) => r >= r0 && r < r0 + 7 && c >= c0 && c < c0 + 7;
  return corner(0, 0) || corner(0, count - 7) || corner(count - 7, 0);
}

/**
 * QR コード（qrcode-generator で作り、react-native-svg で描く）。
 * 読み取りやすいよう、どのテーマでも「明るい地に暗い点」にする。
 * colors を渡すと Instagram の QR のように、丸い点・角の丸い目をグラデーションで描き、真ん中（hole）をあける（誤り訂正を H にして読めるようにする）
 */
export function QrCode({ value, size, colors, hole = false }: { value: string; size: number; colors?: string[]; hole?: boolean }) {
  const theme = useTheme();
  const gid = useSvgId("qr");
  const light = colors ? "#ffffff" : theme.light ? theme.colors.panel : theme.colors.fg;
  const dark = theme.light ? theme.colors.fg : theme.colors.panel;
  const pretty = !!colors;
  const made = useMemo(() => {
    const qr = qrcodeGenerator(0, pretty ? "H" : "M");
    // 長すぎる文字列（2,300 文字ほどから。他人の投稿・サーバーが返した請求書など）は QR にできず、make が投げる。
    // 描いている途中で投げるとアプリ全体がエラーの画面になるので、受け止めて文で知らせる
    try {
      qr.addData(value);
      qr.make();
    } catch {
      return null;
    }
    const count = qr.getModuleCount();
    // 真ん中にアイコンを置くときは、点を描かない四角（全体の 2 割ほど）
    const span = hole ? Math.floor(count * 0.22) | 1 : 0;
    const holeFrom = Math.floor((count - span) / 2);
    const holeTo = holeFrom + span;
    let path = "";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (!qr.isDark(r, c)) continue;
        if (pretty) {
          if (inFinder(r, c, count)) continue;
          if (hole && r >= holeFrom && r < holeTo && c >= holeFrom && c < holeTo) continue;
          // 丸い点（半径 0.42 の円を 2 つの弧で）
          const cx = c + 4.5;
          const cy = r + 4.5;
          path += `M${cx - 0.42} ${cy}a0.42 0.42 0 1 0 0.84 0a0.42 0.42 0 1 0 -0.84 0z`;
        } else path += `M${c + 4} ${r + 4}h1v1h-1z`;
      }
    }
    // 周りに 4 マスの余白（クワイエットゾーン）をとる
    return { d: path, n: count + 8, count };
  }, [value, pretty, hole]);
  if (!made)
    return (
      <View
        accessibilityLabel={t("QR にできない長さです")}
        style={{ width: size, height: size, alignItems: "center", justifyContent: "center", padding: 12, backgroundColor: light }}
      >
        <Txt className="text-center text-[13px] font-bold" style={{ color: dark }}>
          {t("QR にできない長さです")}
        </Txt>
      </View>
    );
  const { d, n, count } = made;
  if (!pretty)
    return (
      <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
        <Rect x={0} y={0} width={n} height={n} fill={light} />
        <Path d={d} fill={dark} />
      </Svg>
    );
  const fill = `url(#${gid})`;
  // 角の目：外の枠（角を丸く）と、中の四角
  const eyes = [
    [4, 4],
    [4 + count - 7, 4],
    [4, 4 + count - 7],
  ].map(([x, y]) => ({ x, y }));
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
      <Defs>
        <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          {colors.map((c, i) => (
            <Stop key={`${c}-${i}`} offset={colors.length > 1 ? i / (colors.length - 1) : 0} stopColor={c} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={n} height={n} fill={light} />
      <Path d={d} fill={fill} />
      {eyes.map((e, i) => (
        <Path
          key={i}
          fillRule="evenodd"
          fill={fill}
          // 外 7×7（角の丸み 2）から内 5×5（丸み 1.3）を抜いた枠と、真ん中の 3×3（丸み 0.9）
          d={`M${e.x + 2} ${e.y}h3a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2h-3a2 2 0 0 1 -2 -2v-3a2 2 0 0 1 2 -2z M${e.x + 2.3} ${e.y + 1}h2.4a1.3 1.3 0 0 1 1.3 1.3v2.4a1.3 1.3 0 0 1 -1.3 1.3h-2.4a1.3 1.3 0 0 1 -1.3 -1.3v-2.4a1.3 1.3 0 0 1 1.3 -1.3z M${e.x + 2.9} ${e.y + 2}h1.2a0.9 0.9 0 0 1 0.9 0.9v1.2a0.9 0.9 0 0 1 -0.9 0.9h-1.2a0.9 0.9 0 0 1 -0.9 -0.9v-1.2a0.9 0.9 0 0 1 0.9 -0.9z`}
        />
      ))}
    </Svg>
  );
}
