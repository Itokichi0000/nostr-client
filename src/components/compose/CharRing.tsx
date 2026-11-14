// 投稿画面の文字数の輪（X と同じ形）。打つほど輪が満ちていき、連投に分けられる長さ（THREAD_CHUNK）に近づくと
// 温かい色になって残りの文字数を出す。こえた瞬間に輪がぽんと弾んで「コトッ」（feedback.snap）。こえたあとは何つに分かれるか。
// Nostr に文字数の上限はないので、こえても送れる（連投にするかは選べる）
import { useEffect } from "react";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { feedback } from "@/lib/feedback";
import { THREAD_CHUNK } from "@/lib/thread";
import { useTheme } from "@/theme/ThemeProvider";
import { Kick, useRiseCount } from "../Flair";
import { Txt } from "../Txt";
import { t } from "@/i18n";

const SIZE = 28;
const STROKE = 3;
const R = (SIZE - STROKE) / 2;
const LEN = 2 * Math.PI * R;
/** 残りがこれより少なくなったら、温かい色にして残りの数を出す */
const NEAR = 40;

export function CharRing({ chars, parts }: { chars: number; parts: number }) {
  const { colors } = useTheme();
  const over = chars > THREAD_CHUNK;
  const left = THREAD_CHUNK - chars;
  const near = !over && left <= NEAR;
  const pops = useRiseCount(over);
  // こえた瞬間に「コトッ」（境目を越えた）
  useEffect(() => {
    if (pops > 0) feedback.snap();
  }, [pops]);
  const p = Math.min(1, chars / THREAD_CHUNK);
  const color = over ? colors.hot : near ? colors.deep : colors.accent;
  return (
    <Kick fire={pops} kind="bump">
      <View
        testID="char-ring"
        accessibilityRole="text"
        accessibilityLabel={over ? t("{n} 文字。連投にすると {parts} つに分かれます", { n: chars, parts }) : t("{n} 文字。あと {left} 文字で連投に分けられる長さ", { n: chars, left })}
        style={{ width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" }}
      >
        <Svg width={SIZE} height={SIZE} style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }} pointerEvents="none">
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke={colors.line} strokeWidth={STROKE} />
          <Circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={R}
            fill="none"
            stroke={color}
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={`${LEN} ${LEN}`}
            strokeDashoffset={LEN * (1 - p)}
          />
        </Svg>
        {near || over ? (
          <Txt className="text-[10px] font-bold" style={{ color }} maxFontSizeMultiplier={1} numberOfLines={1}>
            {over ? `×${parts}` : left}
          </Txt>
        ) : null}
      </View>
    </Kick>
  );
}
