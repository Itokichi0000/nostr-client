// ゆるキャラ「のろしくん」：丸いけむりの体・小さな目・ほっぺ・頭に小さな炎。
// アプリのアイコンの紫のけむりと、炎のオレンジに合わせた色（絵の色なので、アクセントの色を変えても変えない）
import { memo } from "react";
import Svg, { Circle, Ellipse, G, Line, Path } from "react-native-svg";

import { t } from "@/i18n";

export type MascotMood = "normal" | "smile" | "sleepy" | "surprised" | "dogeza" | "flag";

// 名前は出すところで t(label) する
export const MASCOT_MOODS: { id: MascotMood; label: string }[] = [
  { id: "normal", label: "ふつう" }, // i18n-ignore
  { id: "smile", label: "にこにこ" }, // i18n-ignore
  { id: "sleepy", label: "ねむい" }, // i18n-ignore
  { id: "surprised", label: "おどろき" }, // i18n-ignore
  { id: "dogeza", label: "土下座" }, // i18n-ignore
  { id: "flag", label: "旗をふる" }, // i18n-ignore
];

const BODY = "#cbbcff";
const BODY_HI = "#efe9ff";
const LINE = "#6a51c6";
const INK = "#2e2452";
const CHEEK = "#ff9fbf";
const FLAME_OUT = "#ff8a3d";
const FLAME_IN = "#ffd166";
const FLAME_EDGE = "#e0662a";
const HAND = "#ddd2ff";

type Shape = { kind: "c"; x: number; y: number; r: number } | { kind: "e"; x: number; y: number; rx: number; ry: number };

/** 立っているときの体（けむりのもくもく） */
const UPRIGHT: Shape[] = [
  { kind: "e", x: 50, y: 78, rx: 30, ry: 12 },
  { kind: "c", x: 50, y: 64, r: 24 },
  { kind: "c", x: 31, y: 63, r: 15 },
  { kind: "c", x: 69, y: 63, r: 15 },
  { kind: "c", x: 38, y: 46, r: 15 },
  { kind: "c", x: 62, y: 46, r: 15 },
  { kind: "c", x: 50, y: 39, r: 15 },
];

/** 土下座：低く広がった体 */
const BOWED: Shape[] = [
  { kind: "e", x: 50, y: 85, rx: 34, ry: 9 },
  { kind: "c", x: 50, y: 72, r: 19 },
  { kind: "c", x: 32, y: 77, r: 12 },
  { kind: "c", x: 68, y: 77, r: 12 },
];

function Body({ shapes }: { shapes: Shape[] }) {
  // 先に太い線で全部を描いてから、上を塗る（重なったところの線が消えて、もくもくの外側だけに線が残る）
  return (
    <>
      {shapes.map((s, i) =>
        s.kind === "c" ? (
          <Circle key={`o${i}`} cx={s.x} cy={s.y} r={s.r} fill={LINE} stroke={LINE} strokeWidth={5} />
        ) : (
          <Ellipse key={`o${i}`} cx={s.x} cy={s.y} rx={s.rx} ry={s.ry} fill={LINE} stroke={LINE} strokeWidth={5} />
        ),
      )}
      {shapes.map((s, i) =>
        s.kind === "c" ? <Circle key={`f${i}`} cx={s.x} cy={s.y} r={s.r} fill={BODY} /> : <Ellipse key={`f${i}`} cx={s.x} cy={s.y} rx={s.rx} ry={s.ry} fill={BODY} />,
      )}
    </>
  );
}

/** 頭の小さな炎（下の端がだいたい y=27） */
function Flame({ transform }: { transform?: string }) {
  return (
    <G transform={transform}>
      <Path d="M50 5 C57 13 61 20 58 26 C56 31 44 31 42 26 C39 20 44 13 50 5Z" fill={FLAME_OUT} stroke={FLAME_EDGE} strokeWidth={1.5} />
      <Path d="M50 13 C53 18 55 22 53.5 25.5 C52.5 28 47.5 28 46.5 25.5 C45 22 47 18 50 13Z" fill={FLAME_IN} />
    </G>
  );
}

const Cheeks = ({ y = 67 }: { y?: number }) => (
  <>
    <Ellipse cx={34} cy={y} rx={5} ry={3} fill={CHEEK} opacity={0.85} />
    <Ellipse cx={66} cy={y} rx={5} ry={3} fill={CHEEK} opacity={0.85} />
  </>
);

function Face({ mood }: { mood: MascotMood }) {
  switch (mood) {
    case "smile":
      return (
        <>
          <Path d="M38.5 61 Q42 56.5 45.5 61" stroke={INK} strokeWidth={2.4} fill="none" strokeLinecap="round" />
          <Path d="M54.5 61 Q58 56.5 61.5 61" stroke={INK} strokeWidth={2.4} fill="none" strokeLinecap="round" />
          <Path d="M45 66 Q50 73.5 55 66 Z" fill={INK} />
          <Path d="M47.4 69.6 Q50 72 52.6 69.6 Q50 68.6 47.4 69.6Z" fill="#ff6b8a" />
          <Cheeks />
        </>
      );
    case "sleepy":
      return (
        <>
          <Path d="M38.5 60.5 Q42 63 45.5 60.5" stroke={INK} strokeWidth={2.2} fill="none" strokeLinecap="round" />
          <Path d="M54.5 60.5 Q58 63 61.5 60.5" stroke={INK} strokeWidth={2.2} fill="none" strokeLinecap="round" />
          <Ellipse cx={50} cy={68} rx={1.9} ry={1.5} fill={INK} />
          <Cheeks />
          <Path d="M70 22 h8 l-8 9 h8" stroke={LINE} strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <Path d="M82 10 h5 l-5 6 h5" stroke={LINE} strokeWidth={1.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case "surprised":
      return (
        <>
          <Ellipse cx={42} cy={59.5} rx={3.4} ry={4.4} fill={INK} />
          <Ellipse cx={58} cy={59.5} rx={3.4} ry={4.4} fill={INK} />
          <Circle cx={43.1} cy={58} r={1.1} fill="#fff" />
          <Circle cx={59.1} cy={58} r={1.1} fill="#fff" />
          <Ellipse cx={50} cy={69} rx={3} ry={3.6} fill={INK} />
          <Cheeks />
          <Line x1={80} y1={22} x2={80} y2={31} stroke={FLAME_EDGE} strokeWidth={2.6} strokeLinecap="round" />
          <Circle cx={80} cy={36} r={1.5} fill={FLAME_EDGE} />
          <Line x1={86} y1={26} x2={88} y2={33} stroke={FLAME_EDGE} strokeWidth={2.2} strokeLinecap="round" />
        </>
      );
    default:
      return (
        <>
          <Ellipse cx={42} cy={60} rx={2.6} ry={3.4} fill={INK} />
          <Ellipse cx={58} cy={60} rx={2.6} ry={3.4} fill={INK} />
          <Circle cx={42.8} cy={58.8} r={0.8} fill="#fff" />
          <Circle cx={58.8} cy={58.8} r={0.8} fill="#fff" />
          <Path d="M46 66.5 Q50 70 54 66.5" stroke={INK} strokeWidth={2} fill="none" strokeLinecap="round" />
          <Cheeks />
        </>
      );
  }
}

/** 小さな手（立っているとき、体の左右に） */
const Hands = () => (
  <>
    <Ellipse cx={20} cy={70} rx={5} ry={4} fill={HAND} stroke={LINE} strokeWidth={2} />
    <Ellipse cx={80} cy={70} rx={5} ry={4} fill={HAND} stroke={LINE} strokeWidth={2} />
  </>
);

function Dogeza() {
  return (
    <>
      {/* 床の影 */}
      <Ellipse cx={50} cy={96.5} rx={38} ry={2.6} fill={INK} opacity={0.1} />
      <Body shapes={BOWED} />
      <Ellipse cx={42} cy={63} rx={6} ry={3} fill={BODY_HI} opacity={0.8} />
      {/* 炎は前に傾けて、頭のうえに */}
      <Flame transform="translate(0 30) rotate(-22 50 28)" />
      {/* 深く下げた顔（目をつむって、床の近く） */}
      <Path d="M41 83 Q44 85.5 47 83" stroke={INK} strokeWidth={2} fill="none" strokeLinecap="round" />
      <Path d="M53 83 Q56 85.5 59 83" stroke={INK} strokeWidth={2} fill="none" strokeLinecap="round" />
      <Ellipse cx={35} cy={86} rx={4.5} ry={2.3} fill={CHEEK} opacity={0.85} />
      <Ellipse cx={65} cy={86} rx={4.5} ry={2.3} fill={CHEEK} opacity={0.85} />
      {/* 床についた手（体の前に重ねる） */}
      <Ellipse cx={39} cy={92.5} rx={9} ry={4.2} fill={HAND} stroke={LINE} strokeWidth={2} />
      <Ellipse cx={61} cy={92.5} rx={9} ry={4.2} fill={HAND} stroke={LINE} strokeWidth={2} />
      {/* 汗と、ぺこりの線 */}
      <Path d="M81 50 C84.5 56 85.5 59 81 61.5 C76.5 59 77.5 56 81 50Z" fill="#8fd3ff" stroke="#4a9fd6" strokeWidth={1.2} />
      <Path d="M22 56 l-6 -5 M18 64 l-7 -1 M26 50 l-3 -7" stroke={LINE} strokeWidth={1.8} strokeLinecap="round" />
    </>
  );
}

function Flag() {
  return (
    <>
      <Line x1={81} y1={70} x2={88} y2={14} stroke="#8a5a3c" strokeWidth={2.4} strokeLinecap="round" />
      <Path d="M88 15 Q94 11 99 15 L98 31 Q93 27 87 31 Z" fill="#fffaf2" stroke={LINE} strokeWidth={1.4} strokeLinejoin="round" />
      <Circle cx={93} cy={22.5} r={3.4} fill="#ff5268" />
    </>
  );
}

/** のろしくん。size は四角の一辺。aria の名前は「のろしくん（ねむい）」など */
export const NoroshiKun = memo(function NoroshiKun({ mood = "normal", size = 72 }: { mood?: MascotMood; size?: number }) {
  const label = t(MASCOT_MOODS.find((m) => m.id === mood)?.label ?? "ふつう");
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityRole="image" accessibilityLabel={t("のろしくん（{mood}）", { mood: label })}>
      {mood === "dogeza" ? (
        <Dogeza />
      ) : (
        <>
          {mood === "flag" ? <Flag /> : null}
          <Hands />
          <Body shapes={UPRIGHT} />
          <Ellipse cx={40} cy={41} rx={6} ry={3.6} fill={BODY_HI} opacity={0.85} />
          <Flame transform={mood === "sleepy" ? "translate(50 30) scale(0.7) translate(-50 -30) translate(0 4)" : mood === "surprised" ? "translate(50 28) scale(1 1.25) translate(-50 -28) translate(0 -1)" : undefined} />
          <Face mood={mood} />
        </>
      )}
    </Svg>
  );
});
