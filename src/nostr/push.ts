// プッシュ通知（フェーズ3）のアプリ側。Expo Push トークンを取り、通知サーバー（server/）に登録する。
// サーバーに渡すのは公開鍵・読み込みリレー・通知の種類だけ（秘密鍵は渡さない）
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { Platform } from "react-native";

import { NOTIFY_API_KEY, NOTIFY_SERVER_URL } from "@/config/notify";
import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";

// アプリを開いているときは画面内の Alerts で気づけるので、バナーは出さず一覧にだけ残す
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

const TOKEN_KEY = "sats-os-nostr.push.token";
/** 最後に開いた通知（同じ通知でアプリを開くたびに前の画面へ飛ばないように） */
const LAST_TAP_KEY = "sats-os-nostr.push.lastTap";

export type PushStatus = "unconfigured" | "simulator" | "denied" | "registered" | "error";

export function pushConfigured(): boolean {
  return !!NOTIFY_SERVER_URL;
}

async function getToken(): Promise<string | null> {
  if (!Device.isDevice) return null;
  // Android 13 以降は、通知のチャンネルがないと許可を聞く画面が出ない（Expo Push もこの "default" に届ける）
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "Noroshi",
      importance: Notifications.AndroidImportance.DEFAULT,
      lightColor: "#ff7a2f",
    });
  }
  const current = await Notifications.getPermissionsAsync();
  let granted = current.granted;
  if (!granted) granted = (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) return null;
  // EAS のプロジェクト ID（npx eas-cli init で app.json に入る）
  const projectId =
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
    Constants.easConfig?.projectId;
  // Android は Firebase（google-services.json）を設定していないと、ここで失敗する（registerPush は "error" を返す）
  const token = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
  return token.data;
}

async function call(method: "POST" | "DELETE", body: object) {
  // 公開鍵と端末のトークンを送るので、開発モード以外は https にしか送らない
  if (!/^https:\/\//.test(NOTIFY_SERVER_URL) && usePrefs.getState().relayMode !== "dev")
    throw new Error("通知サーバーの URL は https:// で始まるものにしてください");
  const res = await fetch(`${NOTIFY_SERVER_URL}/register`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(NOTIFY_API_KEY ? { Authorization: `Bearer ${NOTIFY_API_KEY}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`通知サーバーが ${res.status} を返しました`);
}

/** 端末を通知サーバーに登録する（設定の変更時にも呼び直す） */
export async function registerPush(pubkey: string, relays: string[]): Promise<PushStatus> {
  if (!pushConfigured()) return "unconfigured";
  if (!Device.isDevice) return "simulator";
  try {
    const token = await getToken();
    if (!token) return "denied";
    await call("POST", { token, pubkey, relays, types: usePrefs.getState().notify });
    kv.setItem(TOKEN_KEY, token);
    return "registered";
  } catch {
    return "error";
  }
}

/** ログアウト時に登録を消す */
export async function unregisterPush() {
  const token = kv.getItem(TOKEN_KEY);
  if (!token || !pushConfigured()) return;
  await call("DELETE", { token }).catch(() => {});
  kv.removeItem(TOKEN_KEY);
}

/** 通知をタップしたら、該当の投稿・会話を開く（data.url は /thread/…、/dm、/alerts） */
export function listenForTaps(): () => void {
  const open = (response: Notifications.NotificationResponse | null) => {
    if (!response) return;
    // 同じ通知を 2 回開かない（getLastNotificationResponseAsync は、前に開いた通知をいつまでも返すことがある）
    const id = response.notification.request.identifier;
    if (id && kv.getItem(LAST_TAP_KEY) === id) return;
    if (id) kv.setItem(LAST_TAP_KEY, id);
    const url = response.notification.request.content.data?.url;
    if (typeof url === "string" && /^\/(thread\/|dm(\/|$)|alerts$)/.test(url)) router.push(url as never);
  };
  Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
  const sub = Notifications.addNotificationResponseReceivedListener(open);
  return () => sub.remove();
}
