// 端末の中だけで出す通知（のろし便の時間になったら知らせる）。プッシュ通知のサーバーも、Apple の有料のしくみも要らない
import * as Notifications from "expo-notifications";

/** at（秒）に通知を出すよう予約する。許可がなければ尋ね、だめなら null */
export async function scheduleLocal(at: number, title: string, body: string, url: string): Promise<string | null> {
  try {
    let granted = (await Notifications.getPermissionsAsync()).granted;
    if (!granted) granted = (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return null;
    return await Notifications.scheduleNotificationAsync({
      content: { title, body, data: { url }, sound: true },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at * 1000) },
    });
  } catch {
    return null;
  }
}

export async function cancelLocal(id: string | undefined) {
  if (!id) return;
  await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
}
