// 端末のローカル通知（iPhone・Android）。決めた時刻に、この端末だけで鳴らす通知で、サーバーもプッシュの権限も要らない
// （リマインダー・予定の知らせに使う。nostr/reminders.ts）。Web 版・Mac アプリは localNotify.web.ts（何もしない。
// アプリを開いているあいだは「通知」の一覧に出て、Mac アプリは見ていないあいだ Mac の通知が出る）。
//
// 決まり：
// - 通知の許可は、はじめて時刻を決めたときに聞く（開いただけでは聞かない）。断られたら、だまって何もしない（アプリの中の「通知」には出る）
// - 通知の文は端末の中だけのもの（外には送らない）。押すと、その投稿を開く（nostr/push.ts の listenForTaps が data.url を読む）
// - アプリを開いているあいだは、バナーを出さない（push.ts の setNotificationHandler。アプリの中の「通知」と音で知らせる）
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

const HEX64 = /^[0-9a-f]{64}$/;

async function allowed(ask: boolean): Promise<boolean> {
  // Android 13 以降は、通知のチャンネルがないと許可を聞く画面が出ない（push.ts と同じ "default"）
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", { name: "Noroshi", importance: Notifications.AndroidImportance.DEFAULT, lightColor: "#ff7a2f" });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!ask || current.canAskAgain === false) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/**
 * key（同じ key は置き換える）の通知を、at（UNIX 秒）に鳴らすよう頼む。eventId：押したら開く投稿。
 * opts.path：押したら開くアプリの中の画面（push.ts の listenForTaps が受け付けるものだけ。eventId より先。一斉投稿の /bigbang・今日の焚き火など）。
 * opts.ask：許可がまだないとき、聞いてよいか（既定は聞く。アプリを開いたときの頼み直しでは false）
 * 頼めたら true（許可がない・時刻が過ぎている・端末が断った、は false。投げない）
 */
export async function scheduleLocalNotice(key: string, at: number, title: string, body: string, eventId?: string, opts?: { path?: string; ask?: boolean }): Promise<boolean> {
  try {
    if (!(at * 1000 > Date.now() + 5000)) return false;
    if (!(await allowed(opts?.ask ?? true))) return false;
    await Notifications.cancelScheduledNotificationAsync(key).catch(() => {});
    await Notifications.scheduleNotificationAsync({
      identifier: key,
      content: { title, body: body.slice(0, 200), data: opts?.path && /^\/[a-z-]{1,30}$/.test(opts.path) ? { url: opts.path } : eventId && HEX64.test(eventId) ? { url: `/thread/${eventId}` } : {} },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at * 1000), channelId: "default" },
    });
    return true;
  } catch {
    return false;
  }
}

/** 頼んであった通知を取り消す（なければ何もしない） */
export function cancelLocalNotice(key: string) {
  Notifications.cancelScheduledNotificationAsync(key).catch(() => {});
}
