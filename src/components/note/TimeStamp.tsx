// 投稿の時刻（「3分」「2時間」）。押すと正確な日時（2026.10.31 18:02）に変わり、もう一度押すと戻る。
// 一覧の行は使い回されるので、呼ぶ側で key に時刻を渡して作り直す（ほかの投稿に「開いた」状態を持ち越さない）。
// （Amethyst も、時刻を押すと相対と絶対が入れ替わる：TimeAgo.kt の ToggleableTimeAgoText）
import { useState } from "react";
import type { StyleProp, TextStyle } from "react-native";

import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { fullTime, relativeTime } from "@/lib/format";
import { useBlockStamp } from "../scene/blockStamp";
import { Txt, type Tone } from "../Txt";
import { t } from "@/i18n";

export function TimeStamp({ at, className, style, tone = "sub" }: { at?: number; className?: string; style?: StyleProp<TextStyle>; tone?: Tone }) {
  const now = useNow();
  const [full, setFull] = useState(false);
  // 遊び機能「ブロック高の時刻表示」：オンのあいだは「3分」の代わりに、書かれたころのブロック高（わからなければ、ふつうの時刻）。
  // 押すと正確な日時が出るのは同じ。読み上げの名前には、いつも日時を入れる
  const block = useBlockStamp(at);
  if (!at) return null;
  return (
    <Txt
      tone={tone}
      className={className}
      style={style}
      numberOfLines={1}
      accessibilityRole="button"
      accessibilityLabel={block ? t("{time}（ブロック {block}）", { time: fullTime(at), block }) : fullTime(at)}
      accessibilityHint={full ? t("押すと「何分前」の形に戻します") : t("押すと正確な日時を出します")}
      suppressHighlighting
      onPress={() => {
        feedback.tap();
        setFull((f) => !f);
      }}
    >
      {full ? fullTime(at) : (block ?? relativeTime(at, now))}
    </Txt>
  );
}

/**
 * 押せない相対時刻（「3分」「2時間」）。1 分ごとに描き直すのはこの文字だけ
 * （一覧の行で useNow を使うと、見えている行が 1 分ごとに全部描き直される）
 */
export function RelativeTime({
  at,
  className,
  style,
  tone = "sub",
  prefix = "",
  accessibilityLabel,
}: {
  at?: number;
  className?: string;
  style?: StyleProp<TextStyle>;
  tone?: Tone;
  /** 前に付ける文字（「 · 」など） */
  prefix?: string;
  accessibilityLabel?: string;
}) {
  const now = useNow();
  if (!at) return null;
  return (
    <Txt tone={tone} className={className} style={style} accessibilityLabel={accessibilityLabel}>
      {prefix}
      {relativeTime(at, now)}
    </Txt>
  );
}
