// 投稿を「あとで知らせる」（Slack のリマインダー）。時刻を選ぶと、その時刻に「通知」に出す（この端末だけ）
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { addReminder, reminderFor, removeReminder } from "@/nostr/reminders";
import { openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { chooseSendTime, formatSendTime } from "../SendTimePicker";

/** 今日・明日の h 時（UNIX 秒） */
function at(h: number, dayOffset: number): number {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(h, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

function set(event: NDKEvent, when: number) {
  addReminder(event, when);
  toast(`${formatSendTime(when)} に知らせます`);
}

/** 投稿のメニューに足す 1 行 */
export function remindItem(event: NDKEvent): SheetItem {
  const current = reminderFor(event.id);
  return {
    label: current ? "リマインダーを変える・取り消す" : "あとで知らせる",
    icon: "clock",
    hint: current ? `${formatSendTime(current.at)} に知らせます` : "選んだ時刻に、この投稿を「通知」に出します（この端末だけ）",
    onPress: () => openRemindMenu(event),
  };
}

export function openRemindMenu(event: NDKEvent) {
  const now = Math.floor(Date.now() / 1000);
  const current = reminderFor(event.id);
  const tonight = at(21, 0);
  const items: SheetItem[] = [
    { label: "1 時間後", icon: "clock", onPress: () => set(event, now + 3600) },
    { label: "3 時間後", icon: "clock", onPress: () => set(event, now + 3 * 3600) },
    ...(tonight - now > 1800 ? [{ label: "今夜 21 時", icon: "clock" as const, onPress: () => set(event, tonight) }] : []),
    { label: "明日の朝 9 時", icon: "clock", onPress: () => set(event, at(9, 1)) },
    {
      label: "日時を選ぶ…",
      icon: "calendar",
      onPress: () => chooseSendTime({ title: "知らせる時刻を選ぶ", initial: current?.at }, (when) => set(event, when)),
    },
  ];
  if (current)
    items.push({
      label: "リマインダーを取り消す",
      icon: "close",
      tone: "hot",
      onPress: () => {
        removeReminder(event.id);
        toast("リマインダーを取り消しました");
      },
    });
  openSheet({ title: current ? `${formatSendTime(current.at)} に知らせます` : "あとで知らせる", items });
}
