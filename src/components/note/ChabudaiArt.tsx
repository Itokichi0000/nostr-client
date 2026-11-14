// ちゃぶ台返しの絵（ComedyStage.tsx・ComedyStage.web.tsx が動かす）：丸いちゃぶ台・茶わん・湯のみ・おかずの皿と「ガッシャーン！」
import { View } from "react-native";
import Svg, { Ellipse, Path, Rect } from "react-native-svg";

import { Txt } from "../Txt";
import { t } from "@/i18n";

const INK = "#3a2416";

/** ちゃぶ台（横から少し上の角度。脚 2 本） */
export function TableArt({ size = 92 }: { size?: number }) {
  return (
    <Svg width={size} height={size * 0.62} viewBox="0 0 100 62" pointerEvents="none">
      <Rect x={18} y={26} width={9} height={32} rx={3} fill="#7a4520" stroke={INK} strokeWidth={2.5} />
      <Rect x={73} y={26} width={9} height={32} rx={3} fill="#7a4520" stroke={INK} strokeWidth={2.5} />
      <Ellipse cx={50} cy={24} rx={47} ry={13} fill="#8e5428" stroke={INK} strokeWidth={3} />
      <Ellipse cx={50} cy={19} rx={47} ry={13} fill="#c4844a" stroke={INK} strokeWidth={3} />
      <Ellipse cx={50} cy={19} rx={36} ry={8} fill="none" stroke="#dba36a" strokeWidth={2} />
    </Svg>
  );
}

/** 宙を舞う食器（茶わん・湯のみ・おかずの皿） */
export type DishKind = "bowl" | "cup" | "plate";
export function DishArt({ kind, size = 26 }: { kind: DishKind; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 30 30" pointerEvents="none">
      {kind === "bowl" ? (
        <>
          <Ellipse cx={15} cy={10} rx={11} ry={4} fill="#fff7e8" stroke={INK} strokeWidth={2} />
          <Path d="M4 11 Q6 26 15 26 Q24 26 26 11" fill="#ffffff" stroke={INK} strokeWidth={2} />
          <Path d="M7 17 Q15 21 23 17" fill="none" stroke="#3f62c9" strokeWidth={2.4} />
        </>
      ) : kind === "cup" ? (
        <>
          <Path d="M8 6 L22 6 L20 26 L10 26 Z" fill="#7fb36a" stroke={INK} strokeWidth={2} />
          <Path d="M9 12 L21 12" stroke="#dcefd0" strokeWidth={2.4} />
          <Path d="M13 2 q2 2 0 4 M18 1 q2 2 0 4" fill="none" stroke="#9aa7b5" strokeWidth={1.8} strokeLinecap="round" />
        </>
      ) : (
        <>
          <Ellipse cx={15} cy={18} rx={13} ry={5} fill="#ffffff" stroke={INK} strokeWidth={2} />
          <Ellipse cx={11} cy={15} rx={5} ry={3} fill="#e8413c" stroke={INK} strokeWidth={1.6} />
          <Ellipse cx={19} cy={15} rx={4} ry={2.6} fill="#ffcf3a" stroke={INK} strokeWidth={1.6} />
        </>
      )}
    </Svg>
  );
}

/** 「ガッシャーン！」の描き文字 */
export function CrashWord() {
  return (
    <View className="rounded-[10px] border-[2.5px] px-[10px] py-[2px]" style={{ backgroundColor: "#fff4b0", borderColor: "#1b1020", transform: [{ rotate: "-8deg" }] }}>
      <Txt className="text-[18px] font-bold" maxFontSizeMultiplier={1} style={{ color: "#e8263c" }}>
        {t("ガッシャーン！")}
      </Txt>
    </View>
  );
}

/** 食器の飛び方（右上・左上・上へ。どこまで飛ぶかと回る量） */
export const DISHES: { kind: DishKind; x: number; y: number; spin: number }[] = [
  { kind: "bowl", x: -70, y: -46, spin: -300 },
  { kind: "cup", x: 64, y: -58, spin: 260 },
  { kind: "plate", x: 12, y: -78, spin: 400 },
];
