// 落書きの線と、下に敷くもの（画像・カード）を SVG に描く部品。描く画面（DrawPad）と再生（DoodleReplay）で同じものを使う。
// 紙に色があるとき、消しゴムの線は紙の色で塗る。透明な紙（画像・カードの上、スタンプ）では、消しゴムの線の形のマスクで
// それより前の線をくり抜く（ink.ts の inkLayers）
import { memo, useMemo } from "react";
import { Platform } from "react-native";
import { Circle, Defs, G, Image as SvgImage, Mask, Path, Rect, Text as SvgText } from "react-native-svg";

import { useSvgId } from "@/lib/svgId";
import { inkLayers, inkPath, type InkNode, type Sheet, type Stroke } from "./ink";
import type { CardItem } from "./noteCard";

/** 描き終えた 1 本の線。線は描き終えたら変わらないので、path は 1 回だけ作る */
export const InkStroke = memo(function InkStroke({ stroke, color }: { stroke: Stroke; color: string }) {
  const d = useMemo(() => inkPath(stroke.pts), [stroke.pts]);
  return <Path d={d} stroke={color} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
});

function Erased({ node, sheet }: { node: Extract<InkNode, { kind: "erased" }>; sheet: Sheet }) {
  const id = useSvgId("doodle-erase");
  return (
    <>
      <Defs>
        <Mask id={id} x={0} y={0} width={sheet.w} height={sheet.h} maskUnits="userSpaceOnUse">
          {/* 白いところは残り、黒い線のところが消える */}
          <Rect x={0} y={0} width={sheet.w} height={sheet.h} fill="#ffffff" />
          {node.erasers.map((s, i) => (
            <InkStroke key={i} stroke={s} color="#000000" />
          ))}
        </Mask>
      </Defs>
      <G mask={`url(#${id})`}>
        <Nodes nodes={node.inner} sheet={sheet} />
      </G>
    </>
  );
}

function Nodes({ nodes, sheet }: { nodes: InkNode[]; sheet: Sheet }) {
  return (
    <>
      {nodes.map((n, i) =>
        n.kind === "draw" ? n.strokes.map((s, j) => <InkStroke key={`${i}-${j}`} stroke={s} color={s.color ?? "#000000"} />) : <Erased key={`e${i}`} node={n} sheet={sheet} />,
      )}
    </>
  );
}

/**
 * 描き終えた線。paper：紙の色（消しゴムの線をこの色で塗る）。null なら透明な紙（消しゴムの線で、前の線をくり抜く）
 */
export const InkLayers = memo(function InkLayers({ strokes, paper, sheet }: { strokes: readonly Stroke[]; paper: string | null; sheet: Sheet }) {
  const nodes = useMemo(() => (paper === null ? inkLayers(strokes) : null), [strokes, paper]);
  if (nodes) return <Nodes nodes={nodes} sheet={sheet} />;
  return (
    <>
      {strokes.map((s, i) => (
        <InkStroke key={i} stroke={s} color={s.color ?? (paper as string)} />
      ))}
    </>
  );
});

/** カードの文字の書体（Web 版は書体を決めないと明朝になる。書き出し（exportDrawing.web.ts）と同じ書体にする） */
export const CARD_FONT = "system-ui, -apple-system, 'Hiragino Sans', 'Noto Sans JP', sans-serif";
const cardFont = Platform.OS === "web" ? CARD_FONT : undefined;

/** 投稿のカード（noteCard.ts の layoutCard が並べたもの） */
export const CardLayer = memo(function CardLayer({ items }: { items: CardItem[] }) {
  return (
    <>
      {items.map((it, i) =>
        it.k === "rect" ? (
          <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.r} ry={it.r} fill={it.fill} stroke={it.stroke} strokeWidth={it.sw} />
        ) : it.k === "circle" ? (
          <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill} />
        ) : (
          <SvgText key={i} x={it.x} y={it.y} fontSize={it.size} fontWeight={it.bold ? "700" : "400"} fontFamily={cardFont} fill={it.fill} textAnchor={it.anchor === "middle" ? "middle" : "start"}>
            {it.text}
          </SvgText>
        ),
      )}
    </>
  );
});

/** 下に敷く画像（紙いっぱいに。縦横比が紙と少し違うときは、はみ出すところを切る） */
export const BaseImageLayer = memo(function BaseImageLayer({ uri, sheet }: { uri: string; sheet: Sheet }) {
  return <SvgImage href={uri} x={0} y={0} width={sheet.w} height={sheet.h} preserveAspectRatio="xMidYMid slice" />;
});
