// 予定の日時を、日本時間で選ぶ（ネイティブの日付の部品は足していない。iPhone・ブラウザ・Mac で同じ形）。
// 日付・時・分を左右のボタンで動かす。よく使う日（今日・明日・今度の土曜）のボタンつき
import { Pressable, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { addDays, fromJst, toJst, type JstTime } from "@/nostr/calendarEdit";
import { isEnglish, t } from "@/i18n";

const WEEK = "日月火水木金土"; // i18n-ignore
const WEEK_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 日本時間の曜日 */
export const weekdayOf = (day: JstTime) => {
  const w = new Date(Date.UTC(day.y, day.m - 1, day.d)).getUTCDay();
  return isEnglish() ? WEEK_EN[w] : WEEK[w];
};

/** 「11月3日（月）」（年が違えば年も）。英語は「Nov 3 (Mon)」「Nov 3, 2027 (Mon)」 */
export function jstDayLabel(day: JstTime, nowYear = new Date().getFullYear()): string {
  if (isEnglish()) return `${MONTH_EN[day.m - 1]} ${day.d}${day.y === nowYear ? "" : `, ${day.y}`} (${weekdayOf(day)})`;
  // i18n-ignore
  return `${day.y === nowYear ? "" : `${day.y}年`}${day.m}月${day.d}日（${weekdayOf(day)}）`;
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
      <Step label={t("{what}を前にする", { what })} icon="chevron-left" onPress={onMinus} />
      <Txt round className="flex-1 text-center text-[15px]" numberOfLines={1} accessibilityLabel={t("{what}：{value}", { what, value })}>
        {value}
      </Txt>
      <Step label={t("{what}を後にする", { what })} icon="chevron-right" onPress={onPlus} />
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
    { label: t("今日"), day: today },
    { label: t("明日"), day: addDays(today, 1) },
    { label: t("今度の土曜"), day: nextSaturday(today) },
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
              accessibilityLabel={t("{name}を{day}にする", { name, day: q.label })}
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
      <Row label={t("日付")} what={t("{name}の日付", { name })} value={jstDayLabel(value)} onMinus={() => setDay(addDays(value, -1))} onPlus={() => setDay(addDays(value, 1))} />
      {withTime ? (
        <>
          <Row label={t("時")} what={t("{name}の時", { name })} value={t("{n} 時", { n: value.h })} onMinus={() => onChange(shift(value, -60))} onPlus={() => onChange(shift(value, 60))} />
          <Row label={t("分")} what={t("{name}の分", { name })} value={t("{n} 分", { n: String(value.min).padStart(2, "0") })} onMinus={() => onChange(shift(value, -15))} onPlus={() => onChange(shift(value, 15))} />
        </>
      ) : null}
    </View>
  );
}
