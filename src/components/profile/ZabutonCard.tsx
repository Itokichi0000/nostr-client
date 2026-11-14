// プロフィールの「もらった座布団」：その人の投稿に付いた座布団（:noroshi_zabuton:）を数えて、積み上げた絵で出す。
// 絵は 10 枚で頭打ち（それより多いときは数だけが増える）。1 枚もないときは出さない
import { memo } from "react";
import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { formatNumber } from "@/lib/format";
import { useZabutonCount } from "@/nostr/zabutonCount";
import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "../Txt";
import { CardBox } from "./CardParts";
import { t } from "@/i18n";

/** 座布団の色（絵の色。アクセントの色を変えても変えない） */
const ZABUTON = "#7d3fc4";
const ZABUTON_SIDE = "#4a1f80";
const TASSEL = "#f2b84b";
const INK = "#1b1020";
/** 絵に積むのは 10 枚まで */
const MAX_STACK = 10;

const W = 76;
const STEP = 8;
const TOP_H = 18;
const SIDE = 5;

/** 積み上げた座布団（下から 1 枚ずつ描く。いちばん上が手前） */
export const ZabutonStack = memo(function ZabutonStack({ n }: { n: number }) {
  const k = Math.max(1, Math.min(MAX_STACK, n));
  const h = TOP_H + SIDE + STEP * (k - 1) + (n >= MAX_STACK ? 14 : 4);
  const cx = W / 2;
  const pieces = [];
  for (let i = 0; i < k; i++) {
    // 下の座布団ほど下に。少しずつ左右にずらして、手で積んだように
    const y = h - SIDE - TOP_H - i * STEP;
    const dx = ((i * 7) % 5) - 2;
    const l = 4 + dx;
    const r = W - 4 + dx;
    const m = cx + dx;
    const top = `M${m} ${y} L${r} ${y + TOP_H / 2} L${m} ${y + TOP_H} L${l} ${y + TOP_H / 2} Z`;
    const side = `M${l} ${y + TOP_H / 2} L${l} ${y + TOP_H / 2 + SIDE} L${m} ${y + TOP_H + SIDE} L${r} ${y + TOP_H / 2 + SIDE} L${r} ${y + TOP_H / 2} L${m} ${y + TOP_H} Z`;
    pieces.push(
      <Path key={`s${i}`} d={side} fill={ZABUTON_SIDE} stroke={INK} strokeWidth={1.6} strokeLinejoin="round" />,
      <Path key={`t${i}`} d={top} fill={ZABUTON} stroke={INK} strokeWidth={1.6} strokeLinejoin="round" />,
      <Circle key={`l${i}`} cx={l} cy={y + TOP_H / 2} r={2.2} fill={TASSEL} />,
      <Circle key={`r${i}`} cx={r} cy={y + TOP_H / 2} r={2.2} fill={TASSEL} />,
    );
  }
  // 10 枚を超えたら、てっぺんに金の星
  const topY = h - SIDE - TOP_H - (k - 1) * STEP;
  return (
    <Svg width={W} height={h} viewBox={`0 0 ${W} ${h}`} pointerEvents="none">
      {pieces}
      {n >= MAX_STACK ? (
        <Path
          d={`M${cx} ${topY - 12} L${cx + 3} ${topY - 5} L${cx + 10} ${topY - 5} L${cx + 4} ${topY - 1} L${cx + 6} ${topY + 6} L${cx} ${topY + 2} L${cx - 6} ${topY + 6} L${cx - 4} ${topY - 1} L${cx - 10} ${topY - 5} L${cx - 3} ${topY - 5} Z`}
          fill={TASSEL}
          stroke={INK}
          strokeWidth={1.4}
          strokeLinejoin="round"
        />
      ) : null}
    </Svg>
  );
});

/** 名刺の下のカード：もらった座布団 */
export function ZabutonCard({ pubkey }: { pubkey: string }) {
  const count = useZabutonCount(pubkey);
  const { light } = useTheme();
  if (!count || count.n === 0) return null;
  return (
    <CardBox title={t("もらった座布団")} icon="layers" iconColor={ZABUTON} label={t("もらった座布団 {n} 枚", { n: count.n })}>
      <View className="flex-row items-end gap-[14px]">
        <ZabutonStack n={count.n} />
        <View className="flex-1 gap-[2px] pb-[2px]">
          <Txt round className="text-[22px]" style={{ color: light ? ZABUTON : "#b993f2" }}>
            {t("{n} 枚", { n: formatNumber(count.n) })}
          </Txt>
          <Txt tone="sub" className="text-[11.5px] leading-[16px]">
            {t("うまいことを言った投稿に「座布団一枚！」をもらった数（最近の反応 {n} 件から）", { n: formatNumber(count.scanned) })}
          </Txt>
        </View>
      </View>
    </CardBox>
  );
}
