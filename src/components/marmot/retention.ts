// 消えるメッセージの時間の選び方と、出す文
import { t } from "@/i18n";

/** 選べる時間（秒）。0 は消さない */
export const RETENTION_CHOICES = [0, 3600, 86400, 7 * 86400, 30 * 86400] as const;

/** 秒を「1 時間」「24 時間」「7 日」のような文にする */
export function retentionLabel(sec: number): string {
  if (sec <= 0) return t("消さない");
  if (sec % 86400 === 0) {
    const d = sec / 86400;
    return d === 1 ? t("24 時間") : t("{n} 日", { n: d });
  }
  if (sec % 3600 === 0) return t("{n} 時間", { n: sec / 3600 });
  return t("{n} 分", { n: Math.max(1, Math.round(sec / 60)) });
}
