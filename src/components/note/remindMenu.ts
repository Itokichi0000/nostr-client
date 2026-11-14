// 投稿を「あとで知らせる」（Slack のリマインダー）。時刻を選ぶと、その時刻に「通知」に出す（この端末だけ）
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { addReminder, reminderFor, removeReminder } from "@/nostr/reminders";
import { openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { chooseSendTime, formatSendTime } from "../SendTimePicker";
import { t } from "@/i18n";

/** 今日・明日の h 時（UNIX 秒） */
function at(h: number, dayOffset: number): number {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(h, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

function set(event: NDKEvent, when: number) {
  addReminder(event, when);
  toast(t("{time} に知らせます", { time: formatSendTime(when) }));
}

/** 投稿のメニューに足す 1 行 */
export function remindItem(event: NDKEvent): SheetItem {
  const current = reminderFor(event.id);
  return {
    label: current ? t("リマインダーを変える・取り消す") : t("あとで知らせる"),
    icon: "clock",
    hint: current ? t("{time} に知らせます", { time: formatSendTime(current.at) }) : undefined,
    onPress: () => openRemindMenu(event),
  };
}

export function openRemindMenu(event: NDKEvent) {
  const now = Math.floor(Date.now() / 1000);
  const current = reminderFor(event.id);
  const tonight = at(21, 0);
  const items: SheetItem[] = [
    { label: t("1 時間後"), icon: "clock", onPress: () => set(event, now + 3600) },
    { label: t("3 時間後"), icon: "clock", onPress: () => set(event, now + 3 * 3600) },
    ...(tonight - now > 1800 ? [{ label: t("今夜 21 時"), icon: "clock" as const, onPress: () => set(event, tonight) }] : []),
    { label: t("明日の朝 9 時"), icon: "clock", onPress: () => set(event, at(9, 1)) },
    {
      label: t("日時を選ぶ…"),
      icon: "calendar",
      onPress: () => chooseSendTime({ title: t("知らせる時刻を選ぶ"), initial: current?.at }, (when) => set(event, when)),
    },
  ];
  if (current)
    items.push({
      label: t("リマインダーを取り消す"),
      icon: "close",
      tone: "hot",
      onPress: () => {
        removeReminder(event.id);
        toast(t("リマインダーを取り消しました"));
      },
    });
  openSheet({ title: current ? t("{time} に知らせます", { time: formatSendTime(current.at) }) : t("あとで知らせる"), items });
}
