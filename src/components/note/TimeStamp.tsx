// 投稿の時刻（「3分」「2時間」）。押すと正確な日時（2026.10.31 18:02）に変わり、もう一度押すと戻る。
// 一覧の行は使い回されるので、呼ぶ側で key に時刻を渡して作り直す（ほかの投稿に「開いた」状態を持ち越さない）。
// （Amethyst も、時刻を押すと相対と絶対が入れ替わる：TimeAgo.kt の ToggleableTimeAgoText）
import { useState } from "react";
import type { StyleProp, TextStyle } from "react-native";

import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { fullTime, relativeTime } from "@/lib/format";
import { Txt, type Tone } from "../Txt";

export function TimeStamp({ at, className, style, tone = "sub" }: { at?: number; className?: string; style?: StyleProp<TextStyle>; tone?: Tone }) {
  const now = useNow();
  const [full, setFull] = useState(false);
  if (!at) return null;
  return (
    <Txt
      tone={tone}
      className={className}
      style={style}
      numberOfLines={1}
      accessibilityRole="button"
      accessibilityLabel={fullTime(at)}
      accessibilityHint={full ? "押すと「何分前」の形に戻します" : "押すと正確な日時を出します"}
      suppressHighlighting
      onPress={() => {
        feedback.tap();
        setFull((f) => !f);
      }}
    >
      {full ? fullTime(at) : relativeTime(at, now)}
    </Txt>
  );
}
