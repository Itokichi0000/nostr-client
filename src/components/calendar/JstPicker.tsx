// 予定の日時を、日本時間で選ぶ（ネイティブの日付の部品は足していない。iPhone・ブラウザ・Mac で同じ形）。
// 日付・時・分を左右のボタンで動かす。よく使う日（今日・明日・今度の土曜）のボタンつき
import { Pressable, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { addDays, fromJst, toJst, type JstTime } from "@/nostr/calendarEdit";

const WEEK = "日月火水木金土";

/** 日本時間の曜日 */
export const weekdayOf = (t: JstTime) => WEEK[new Date(Date.UTC(t.y, t.m - 1, t.d)).getUTCDay()];

/** 「11月3日（月）」（年が違えば年も） */
export function jstDayLabel(t: JstTime, nowYear = new Date().getFullYear()): string {
  return `${t.y === nowYear ? "" : `${t.y}年`}${t.m}月${t.d}日（${weekdayOf(t)}）`;
}

export const jstTimeLabel = (t: JstTime) => `${t.h}:${String(t.min).padStart(2, "0")}`;

function Step({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      className="h-[34px] w-[34px] items-center justify-center rounded-full bg-chip"
    >
      <Icon name={icon} size={16} tone="fg" />
    </Pressable>
  );
}

function Row({ label, value, onMinus, onPlus, what }: { label: string; value: string; onMinus: () => void; onPlus: () => void; what: string }) {
  return (
    <View className="flex-row items-center gap-[10px] rounded-[14px] bg-panel px-[10px] py-[5px]">
      <Txt tone="sub" className="w-[34px] text-[12px] font-bold">
        {label}
      </Txt>
      <Step label={`${what}を前にする`} icon="chevron-left" onPress={onMinus} />
      <Txt round className="flex-1 text-center text-[15px]" numberOfLines={1} accessibilityLabel={`${what}：${value}`}>
        {value}
      </Txt>
      <Step label={`${what}を後にする`} icon="chevron-right" onPress={onPlus} />
    </View>
  );
}

/** 時を 1 時間、分を 15 分ずつ動かす（日をまたいでもよい） */
function shift(t: JstTime, minutes: number): JstTime {
  return toJst(fromJst(t) + minutes * 60);
}

/** 今度の土曜（今日が土曜なら来週） */
function nextSaturday(today: JstTime): JstTime {
  const w = new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay();
  return addDays(today, ((6 - w + 7) % 7) || 7);
}

export function JstPicker({ name, value, onChange, withTime }: { name: string; value: JstTime; onChange: (t: JstTime) => void; withTime: boolean }) {
  const today = toJst(useNow());
  const quick: { label: string; day: JstTime }[] = [
    { label: "今日", day: today },
    { label: "明日", day: addDays(today, 1) },
    { label: "今度の土曜", day: nextSaturday(today) },
  ];
  const setDay = (d: JstTime) => onChange({ ...value, y: d.y, m: d.m, d: d.d });
  return (
    <View className="gap-[6px] rounded-[18px] bg-chip p-[8px]">
      <View className="flex-row flex-wrap gap-[6px] px-[2px] pb-[2px]">
        {quick.map((q) => {
          const on = q.day.y === value.y && q.day.m === value.m && q.day.d === value.d;
          return (
            <Pressable
              key={q.label}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${name}を${q.label}にする`}
              onPress={() => {
                feedback.tap();
                setDay(q.day);
              }}
              className={`rounded-full px-[11px] py-[5px] ${on ? "bg-accent" : "bg-panel"}`}
            >
              <Txt tone={on ? "panel" : "fg"} className="text-[12px] font-bold">
                {q.label}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      <Row label="日付" what={`${name}の日付`} value={jstDayLabel(value)} onMinus={() => setDay(addDays(value, -1))} onPlus={() => setDay(addDays(value, 1))} />
      {withTime ? (
        <>
          <Row label="時" what={`${name}の時`} value={`${value.h} 時`} onMinus={() => onChange(shift(value, -60))} onPlus={() => onChange(shift(value, 60))} />
          <Row label="分" what={`${name}の分`} value={`${String(value.min).padStart(2, "0")} 分`} onMinus={() => onChange(shift(value, -15))} onPlus={() => onChange(shift(value, 15))} />
        </>
      ) : null}
    </View>
  );
}
