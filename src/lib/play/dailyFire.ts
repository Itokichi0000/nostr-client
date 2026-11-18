// 今日の焚き火（遊び機能 dailyFire。初期オン）の夜の知らせ。iPhone・Android は端末のローカル通知（lib/localNotify.ts）を、
// 決めた時（初期 21 時。lib/play/opts.ts の dailyFire.hour）に 1 回鳴らす。押すと「今日の焚き火」の画面（/daily-fire）が開く。
//
// 決まり：
// - 通知の許可は、本人がオンにしたとき（設定の細かい設定で「夜に知らせる」を入れた・時を選んだ）にだけ聞く。
//   アプリを開いたときは聞かず、もう許されているときだけ次の知らせを頼み直す（ask = false）
// - 頼むのは次の 1 回だけ（毎日、開いたときに次の分を頼み直す。何日も開かなければ 1 回だけ鳴る）
// - 機能・知らせをオフにしたら取り消す。ログアウトでも取り消す（forgetAccount.ts）
// - 知らせの文は端末の中だけ（外には送らない）。その日の数は載せない（頼むときには、まだその日が終わっていないため）
import { Platform } from "react-native";

import { t } from "@/i18n";
import { cancelLocalNotice, scheduleLocalNotice } from "@/lib/localNotify";

import { isPlayOn } from "./flags";
import { getPlayOpt } from "./opts";
import { DAILY_HOUR, nextDailyAt } from "./reactMath";

const NOTICE_KEY = "noroshi-daily-fire";
export const DAILY_FIRE_PATH = "/daily-fire";

/** 知らせを使える端末か（iPhone・Android だけ） */
export const dailyNoticeSupported = (): boolean => Platform.OS === "ios" || Platform.OS === "android";

/** いまの設定に合わせて、次の知らせを頼む・取り消す。ask：許可を聞いてよいか（本人が設定を変えたときだけ true）。頼めたら true */
export async function syncDailyFireNotice(ask = false): Promise<boolean> {
  if (!dailyNoticeSupported()) return false;
  const want = isPlayOn("dailyFire") && getPlayOpt("dailyFire", "notify", true);
  if (!want) {
    cancelLocalNotice(NOTICE_KEY);
    return false;
  }
  const hour = getPlayOpt("dailyFire", "hour", DAILY_HOUR);
  const at = nextDailyAt(Math.floor(Date.now() / 1000), hour, -new Date().getTimezoneOffset());
  return scheduleLocalNotice(NOTICE_KEY, at, t("今日の焚き火"), t("今日の投稿・反応・Zap を 1 枚にまとめました。ふり返ってみましょう"), undefined, { path: DAILY_FIRE_PATH, ask });
}

/** ログアウト・機能をやめたとき */
export function cancelDailyFireNotice() {
  if (dailyNoticeSupported()) cancelLocalNotice(NOTICE_KEY);
}
