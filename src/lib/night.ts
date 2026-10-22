// 夜の焚き火モード：決めた時刻のあいだ（初期は 23 時〜朝 5 時）、画面を温かい暗さにして、効果音を鳴らさず、
// 触覚もいちばん軽いものにする。深夜 0 時を過ぎたら、ホームで「そろそろ休みませんか」と声をかける
import { useNow } from "./clock";
import { usePrefs } from "./prefs";

/** h 時が from〜to のあいだか（日をまたぐときも） */
export function inNightHours(h: number, from: number, to: number): boolean {
  if (from === to) return false;
  return from < to ? h >= from && h < to : h >= from || h < to;
}

/** いま焚き火モードか（効果音・触覚を控えるところから読む） */
export function isNightNow(): boolean {
  const { nightMode, nightFrom, nightTo } = usePrefs.getState();
  return nightMode && inNightHours(new Date().getHours(), nightFrom, nightTo);
}

/** いま焚き火モードか（1 分ごとに見直す） */
export function useNight(): boolean {
  const now = useNow();
  const on = usePrefs((s) => s.nightMode);
  const from = usePrefs((s) => s.nightFrom);
  const to = usePrefs((s) => s.nightTo);
  return on && inNightHours(new Date(now * 1000).getHours(), from, to);
}
