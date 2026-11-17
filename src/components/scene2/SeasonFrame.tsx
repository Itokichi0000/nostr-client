// 遊び機能「季節フレーム」（seasonFrame・初期オフ）：アイコンのふちに、季節の小さな飾りを 3 つ添える（動かない SVG）。
// 春（3〜5 月）は花、夏（6〜8 月）は波、秋（9〜11 月）は葉、冬（12〜2 月）は雪。季節は端末の月で決める（lib/play/scene2Math.ts）。
// 付けるのは、設定で選んだ人（自分だけ・みんな）。小さなアイコン（28 より小さい）には付けない（つぶれて見分けられない）。
// 和の季節の行事（10-90 章で外したもの）とは別のもの：日付の行事は扱わず、ひかえめな飾りだけ
import { Platform, View } from "react-native";
import Svg, { Circle, G, Line, Path } from "react-native-svg";

import { playFeature, resolvePlay } from "@/lib/play/features";
import { usePlayFlags } from "@/lib/play/flags";
import { usePlayOpts } from "@/lib/play/opts";
import { seasonOfMonth, type Season } from "@/lib/play/scene2Math";
import { useAccount } from "@/nostr/account";

/** 飾りを付ける、いちばん小さいアイコンの大きさ */
const MIN_SIZE = 28;

const FEATURE = playFeature("seasonFrame");

/**
 * この人のアイコンに付ける季節（付けないなら null）。アイコンは何百と並ぶので、見張る置き場は 3 つだけ、それぞれ選んだ 1 つの値だけを読む
 * （オフのあいだ、ほかの遊び機能を切り替えても、アイコンは描き直さない）
 */
export function useSeasonFrame(pubkey: string, size: number): Season | null {
  const on = usePlayFlags((s) => resolvePlay(FEATURE, s.on.seasonFrame, s.fxOff, Platform.OS));
  const all = usePlayOpts((s) => on && Object.hasOwn(s.opts, "seasonFrame") && s.opts.seasonFrame.who === "all");
  const isMe = useAccount((s) => on && s.pubkey === pubkey);
  if (!on || size < MIN_SIZE) return null;
  if (!all && !isMe) return null;
  return seasonOfMonth(new Date().getMonth());
}

/** 飾りを置く角度（0 は右、時計まわり）。右下に 2 つ、左上に 1 つ */
const SPOTS = [28, 62, 214];

const at = (deg: number, r = 50) => {
  const a = (deg * Math.PI) / 180;
  return { x: 50 + r * Math.cos(a), y: 50 + r * Math.sin(a) };
};

function Flower({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <G transform={`translate(${x} ${y}) scale(${s})`}>
      {[0, 72, 144, 216, 288].map((d) => {
        const a = (d * Math.PI) / 180;
        return <Circle key={d} cx={6 * Math.cos(a)} cy={6 * Math.sin(a)} r={5.5} fill="#ff9cc2" stroke="#ffffff" strokeWidth={1} />;
      })}
      <Circle r={3.6} fill="#ffd84d" />
    </G>
  );
}

function Wave({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <G transform={`translate(${x} ${y}) scale(${s})`}>
      <Circle r={9} fill="#ffffff" />
      <Path d="M-7 1 q3.5 -6 7 0 t7 0" stroke="#2f9bff" strokeWidth={3} fill="none" strokeLinecap="round" />
      <Path d="M-5 5.5 q2.5 -3.5 5 0 t5 0" stroke="#7cc8ff" strokeWidth={2} fill="none" strokeLinecap="round" />
    </G>
  );
}

function Leaf({ x, y, s, rot, color }: { x: number; y: number; s: number; rot: number; color: string }) {
  return (
    <G transform={`translate(${x} ${y}) rotate(${rot}) scale(${s})`}>
      <Path d="M0 -10 C7 -6 7 6 0 10 C-7 6 -7 -6 0 -10 Z" fill={color} stroke="#ffffff" strokeWidth={1} />
      <Line x1={0} y1={-8} x2={0} y2={9} stroke="#8a3a12" strokeWidth={1.2} />
    </G>
  );
}

function Snow({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <G transform={`translate(${x} ${y}) scale(${s})`}>
      <Circle r={9.5} fill="#ffffff" />
      {[0, 60, 120].map((d) => {
        const a = (d * Math.PI) / 180;
        return <Line key={d} x1={-7.5 * Math.cos(a)} y1={-7.5 * Math.sin(a)} x2={7.5 * Math.cos(a)} y2={7.5 * Math.sin(a)} stroke="#5fb4ee" strokeWidth={2} strokeLinecap="round" />;
      })}
    </G>
  );
}

/** アイコンの上に重ねる飾り（アイコンと同じ大きさの箱の中に置く。押せない） */
export function SeasonDeco({ season, size }: { season: Season; size: number }) {
  const pad = size * 0.14;
  const spots = SPOTS.map((d) => at(d));
  return (
    <View pointerEvents="none" testID={`season-frame-${season}`} style={{ position: "absolute", left: -pad, top: -pad, width: size + pad * 2, height: size + pad * 2 }}>
      <Svg width="100%" height="100%" viewBox="-14 -14 128 128">
        {season === "spring"
          ? spots.map((p, i) => <Flower key={i} x={p.x} y={p.y} s={i === 2 ? 0.8 : 1} />)
          : season === "summer"
            ? spots.map((p, i) => <Wave key={i} x={p.x} y={p.y} s={i === 2 ? 0.8 : 1} />)
            : season === "autumn"
              ? spots.map((p, i) => <Leaf key={i} x={p.x} y={p.y} s={i === 2 ? 0.85 : 1} rot={[35, -20, 140][i]} color={["#ff8a2a", "#e0561c", "#f2b134"][i]} />)
              : spots.map((p, i) => <Snow key={i} x={p.x} y={p.y} s={i === 2 ? 0.8 : 1} />)}
      </Svg>
    </View>
  );
}
