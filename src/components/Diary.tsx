// のろし日記：この 1 年に狼煙を上げた日を、夕焼けの色のマス目で。濃いほどたくさん投稿した日
import { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { useNow } from "@/lib/clock";
import { formatNumber } from "@/lib/format";
import { dayKey, useDiary } from "@/nostr/diary";
import { useTheme } from "@/theme/ThemeProvider";
import { Loading } from "./Cursor";
import { Icon } from "./icons/Icon";
import { Txt } from "./Txt";

const CELL = 13;
const GAP = 3;
const WEEKS = 53;
const DAY = 86400;
const WEEKDAYS = ["日", "", "火", "", "木", "", "土"];

type Cell = { key: string; at: number; count: number; future: boolean };

/** いちばん新しい週が右端。左上がおよそ weeks 週前の日曜日 */
export function buildGrid(counts: Map<string, number>, now: number, weeks = WEEKS): Cell[][] {
  const today = new Date(now * 1000);
  today.setHours(12, 0, 0, 0);
  const todaySec = Math.floor(today.getTime() / 1000);
  const start = todaySec - (today.getDay() + (weeks - 1) * 7) * DAY;
  const out: Cell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: Cell[] = [];
    for (let d = 0; d < 7; d++) {
      const at = start + (w * 7 + d) * DAY;
      const key = dayKey(at);
      col.push({ key, at, count: counts.get(key) ?? 0, future: at > todaySec + DAY / 2 });
    }
    out.push(col);
  }
  return out;
}

/** 続けて投稿した日数（今日か昨日から数える）と、いちばん長かった記録 */
function streaks(counts: Map<string, number>, now: number) {
  let best = 0;
  let run = 0;
  for (let i = 364; i >= 0; i--) {
    if ((counts.get(dayKey(now - i * DAY)) ?? 0) > 0) best = Math.max(best, ++run);
    else run = 0;
  }
  let current = 0;
  // 今日まだ投稿していなくても、昨日まで続いていれば記録は途切れていない
  for (let i = (counts.get(dayKey(now)) ?? 0) > 0 ? 0 : 1; i < 365; i++) {
    if ((counts.get(dayKey(now - i * DAY)) ?? 0) > 0) current++;
    else break;
  }
  return { best, current };
}

const label = (key: string) => {
  const [, m, d] = key.split("-");
  return `${Number(m)}月${Number(d)}日`;
};

function Stat({ value, unit, caption }: { value: string; unit: string; caption: string }) {
  return (
    <View className="flex-1 items-center gap-[2px] rounded-[16px] rounded-bl-[6px] bg-chip py-[10px]">
      <Txt round className="text-[20px] font-extrabold" tone="accent">
        {value}
        <Txt tone="sub" className="text-[11px] font-bold">
          {` ${unit}`}
        </Txt>
      </Txt>
      <Txt tone="sub" className="text-[11px]">
        {caption}
      </Txt>
    </View>
  );
}

export function Diary({ pubkey }: { pubkey: string }) {
  const { colors } = useTheme();
  const now = useNow();
  const { counts, total, loading } = useDiary(pubkey);
  const weeks = useMemo(() => buildGrid(counts, now), [counts, now]);
  const { best, current } = useMemo(() => streaks(counts, now), [counts, now]);
  const days = useMemo(() => [...counts.values()].filter((n) => n > 0).length, [counts]);
  const top = useMemo(() => [...counts.entries()].sort((a, b) => b[1] - a[1])[0], [counts]);
  const [picked, setPicked] = useState<Cell | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const todayKey = dayKey(now);

  // 濃さの段階：その人のいちばん多い日を基準に 4 段
  const max = top?.[1] ?? 1;
  const shade = (n: number) => {
    if (n === 0) return colors.chip;
    const r = n / max;
    if (r <= 0.25) return `${colors.accent}55`;
    if (r <= 0.5) return `${colors.accent}99`;
    if (r <= 0.75) return colors.accent;
    return colors.deep;
  };

  // 月の名前を、その月が始まる週の上に出す
  const months = weeks.map((col, i) => {
    const first = col.find((c) => c.key.endsWith("-01"));
    return first && i < WEEKS - 1 ? `${Number(first.key.split("-")[1])}月` : "";
  });

  return (
    <View className="gap-[12px] px-[14px] py-[14px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="flame" size={15} tone="accent" />
        <Txt round className="text-[14px] font-bold">
          のろし日記
        </Txt>
        <Txt tone="sub" className="text-[11.5px]">
          この 1 年に狼煙を上げた日
        </Txt>
        <View className="flex-1" />
        {loading ? <Loading label="数えています" className="text-[11px]" /> : null}
      </View>

      <View className="flex-row">
        <View style={{ paddingTop: 16, gap: GAP, marginRight: 4 }}>
          {WEEKDAYS.map((d, i) => (
            <Txt key={i} tone="sub" style={{ height: CELL, fontSize: 10.5, lineHeight: CELL }}>
              {d}
            </Txt>
          ))}
        </View>
        <ScrollView
          scrollsToTop={false}
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        >
          <View>
            <View className="flex-row" style={{ gap: GAP, height: 16 }}>
              {months.map((m, i) => (
                <View key={i} style={{ width: CELL }}>
                  {m ? (
                    <Txt tone="sub" numberOfLines={1} style={{ fontSize: 10.5, width: 32 }}>
                      {m}
                    </Txt>
                  ) : null}
                </View>
              ))}
            </View>
            <View className="flex-row" style={{ gap: GAP }}>
              {weeks.map((col, w) => (
                <View key={w} style={{ gap: GAP }}>
                  {col.map((c) => (
                    <Pressable
                      key={c.key}
                      disabled={c.future}
                      accessibilityRole="button"
                      accessibilityLabel={`${label(c.key)}、${c.count} 件`}
                      accessibilityState={{ selected: picked?.key === c.key }}
                      // マスは小さいので、押せる範囲を少し広げる（隣と重ならない程度に）
                      hitSlop={3}
                      onPress={() => setPicked((p) => (p?.key === c.key ? null : c))}
                      style={{
                        width: CELL,
                        height: CELL,
                        borderRadius: 4,
                        backgroundColor: c.future ? "transparent" : shade(c.count),
                        borderWidth: c.key === todayKey || picked?.key === c.key ? 1.5 : 0,
                        borderColor: picked?.key === c.key ? colors.fg : colors.accent,
                      }}
                    />
                  ))}
                </View>
              ))}
            </View>
          </View>
        </ScrollView>
      </View>

      <View className="flex-row items-center gap-[4px]">
        <Txt tone="sub" className="flex-1 text-[11.5px]" numberOfLines={1}>
          {picked ? `${label(picked.key)}：${picked.count > 0 ? `${picked.count} 本ののろし` : "おやすみ"}` : "マスを押すと、その日の数が出ます"}
        </Txt>
        <Txt tone="sub" className="text-[10px]">
          少
        </Txt>
        {[0, 0.2, 0.45, 0.7, 1].map((r) => (
          <View key={r} style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: shade(Math.ceil(r * max)) }} />
        ))}
        <Txt tone="sub" className="text-[10px]">
          多
        </Txt>
      </View>

      <View className="flex-row gap-[8px]">
        <Stat value={formatNumber(days)} unit="日" caption="狼煙を上げた日" />
        <Stat value={formatNumber(current)} unit="日" caption={`連続（最長 ${best} 日）`} />
        <Stat value={formatNumber(total)} unit="本" caption="この 1 年" />
      </View>
      {top && top[1] > 0 ? (
        <Txt tone="sub" className="text-[12px]">
          いちばん燃えた日：{label(top[0])}（{top[1]} 本）
        </Txt>
      ) : null}
    </View>
  );
}
