// ラジオ体操のハンコカード：日本時間の朝（5〜10 時）に投稿した日に、ハンコが押される。
// 夏休み（7/20〜8/31）は「なつやすみ」のカード、それ以外は「今月」のカード。その期間に朝の投稿が 1 日もなければ出さない。
// 数えるのは、名刺の「のろしの記録」と同じ問い合わせ（useDiary の同じ期間）なので、リレーへの問い合わせは増えない
import { useMemo } from "react";
import { View } from "react-native";

import { Txt } from "@/components/Txt";
import { useNow } from "@/lib/clock";
import { jstDayKey, useDiary } from "@/nostr/diary";
import { withAlpha } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { jstParts } from "../plaza/plazaSeason";
import { CardBox } from "./CardParts";

/** 名刺の「のろしの記録」と同じ（20 週・3 回まで）。同じにしておくと、問い合わせを 1 つにまとめられる（diary.ts の load） */
const DAYS = 20 * 7;
const PAGES = 3;
/** ハンコの朱色（絵の色） */
const SHU = "#d9412b";
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
/** マスの高さ（カードが縦に長くなりすぎないように） */
const CELL = 34;

type Cell = { key: string; day: number; future: boolean; today: boolean } | null;

/** カードの日付（日本時間）。夏休みは 7/20〜8/31、それ以外は今月の 1 日から月末まで */
function cardDays(nowSec: number): { title: string; summer: boolean; cells: Cell[] } {
  const { year, month, day } = jstParts(new Date(nowSec * 1000));
  const summer = (month === 7 && day >= 20) || month === 8;
  const start = summer ? Date.UTC(year, 6, 20) : Date.UTC(year, month - 1, 1);
  const end = summer ? Date.UTC(year, 7, 31) : Date.UTC(year, month, 0);
  const todayKey = jstDayKey(nowSec);
  const cells: Cell[] = [];
  // 曜日の列にそろえる（1 日目の曜日のぶん、前をあける）
  for (let i = 0; i < new Date(start).getUTCDay(); i++) cells.push(null);
  for (let t = start; t <= end; t += 86400_000) {
    const d = new Date(t);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    cells.push({ key, day: d.getUTCDate(), future: key > todayKey, today: key === todayKey });
  }
  while (cells.length % 7) cells.push(null);
  return { title: summer ? "なつやすみ ラジオたいそう" : `${month}月の ラジオたいそう`, summer, cells };
}

/** 朱色のハンコ（少しかたむけて） */
function Hanko() {
  return (
    <View
      style={{
        width: 24,
        height: 24,
        borderRadius: 12,
        borderWidth: 2,
        borderColor: SHU,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: withAlpha(SHU, 0.08),
        transform: [{ rotate: "-14deg" }],
      }}
    >
      <Txt maxFontSizeMultiplier={1} style={{ color: SHU, fontSize: 12, lineHeight: 15, fontWeight: "900" }}>
        出
      </Txt>
    </View>
  );
}

export function RadioTaiso({ pubkey }: { pubkey: string }) {
  const { colors } = useTheme();
  const now = useNow();
  const { mornings, loading } = useDiary(pubkey, DAYS, PAGES);
  const minute = Math.floor(now / 60);
  const card = useMemo(() => cardDays(minute * 60), [minute]);
  const stamped = card.cells.filter((c) => c && mornings.has(c.key)).length;
  if (loading || stamped === 0) return null;
  const rows: Cell[][] = [];
  for (let i = 0; i < card.cells.length; i += 7) rows.push(card.cells.slice(i, i + 7));
  return (
    <CardBox title={card.title} icon="calendar" iconColor={SHU} right={`ハンコ ${stamped} こ`} label={`${card.title}のカード：ハンコ ${stamped} こ`}>
      <View testID="radio-taiso" className="gap-[4px]">
        <View className="flex-row gap-[4px]">
          {WEEK.map((w, i) => (
            <Txt key={w} tone="sub" maxFontSizeMultiplier={1.2} className="flex-1 text-center text-[10.5px] font-bold" style={i === 0 ? { color: SHU } : undefined}>
              {w}
            </Txt>
          ))}
        </View>
        {rows.map((row, r) => (
          <View key={r} className="flex-row gap-[4px]">
            {row.map((c, i) => {
              if (!c) return <View key={i} style={{ flex: 1, height: CELL }} />;
              const on = mornings.has(c.key);
              return (
                <View
                  key={c.key}
                  accessibilityLabel={on ? `${c.day}日：ハンコ` : undefined}
                  style={{
                    flex: 1,
                    height: CELL,
                    borderRadius: 8,
                    borderWidth: c.today ? 2 : 1,
                    borderColor: c.today ? colors.accent : colors.line,
                    backgroundColor: c.future ? "transparent" : colors.chip,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: c.future ? 0.45 : 1,
                  }}
                >
                  <Txt tone="sub" maxFontSizeMultiplier={1} style={{ position: "absolute", left: 4, top: 1, fontSize: 9, lineHeight: 12 }}>
                    {c.day}
                  </Txt>
                  {on ? <Hanko /> : null}
                </View>
              );
            })}
          </View>
        ))}
        <Txt tone="sub" className="pt-[2px] text-[11px] leading-[16px]">
          朝 5〜10 時（日本時間）に投稿した日に、ハンコが押されます{card.summer ? "。夏休みのあいだ（7/20〜8/31）のカードです" : ""}
        </Txt>
      </View>
    </CardBox>
  );
}
