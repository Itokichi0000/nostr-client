// プッシュ通知（フェーズ3）のアプリ側。Expo Push トークンを取り、通知サーバー（server/）に登録する。
// サーバーに渡すのは公開鍵・読み込みリレー・通知の種類だけ（秘密鍵は渡さない）。
// 登録には NIP-98（kind 27235）の署名を付けて、その公開鍵の持ち主だと示す（ほかの人の公開鍵で登録させない）
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { NDKEvent } from "@nostr-dev-kit/ndk";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { Platform } from "react-native";

import { NOTIFY_API_KEY, NOTIFY_SERVER_URL } from "@/config/notify";
import { toast } from "@/components/overlay/Toast";
import { kv } from "@/lib/kv";
import { canRetryDelete, parsePending, pendingAfterRegister } from "@/lib/pushPending";
import { usePrefs } from "@/lib/prefs";
import { ndk } from "./ndk";
import { signEvent } from "./signers";
import { t } from "@/i18n";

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
/** 最後に登録できた中身（同じなら登録し直さない。署名のたびに Face ID・署名アプリの確認を出さないように） */
const LAST_REGISTERED_KEY = "sats-os-nostr.push.registered";
/** 消せなかった登録（lib/pushPending.ts） */
const PENDING_DELETE_KEY = "sats-os-nostr.push.pendingDelete";
/** 登録を消す署名を待つ時間（署名アプリが返事をしないとき） */
const DELETE_TIMEOUT_MS = 30_000;
/** 中身が同じでも、これだけたったら登録し直す（サーバーの記録が消えていたとき用） */
const REREGISTER_MS = 7 * 24 * 3600_000;

export type PushStatus = "unconfigured" | "simulator" | "denied" | "registered" | "error";

export function pushConfigured(): boolean {
  return !!NOTIFY_SERVER_URL;
}

async function getToken(): Promise<string | null> {
  if (!Device.isDevice) return null;
  // Google のライブラリを外した Android の APK（Zapstore 用。plugins/withoutGoogle.js）では、FCM のトークンを取りに行くと止まる
  if (Platform.OS === "android" && (Constants.expoConfig?.extra as { noGoogle?: boolean } | undefined)?.noGoogle) return null;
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

/** base64（NIP-98 の Authorization に入れる。中身は ASCII の JSON） */
function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** NIP-98：この URL・この本文への POST・DELETE を、ログイン中の署名者で署名する（通知サーバーは DELETE にも署名を求める） */
async function nip98(url: string, method: "POST" | "DELETE", body: string): Promise<string> {
  const event = new NDKEvent(ndk, {
    kind: 27235,
    content: "",
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["u", url],
      ["method", method],
      ["payload", bytesToHex(sha256(new TextEncoder().encode(body)))],
    ],
  } as never);
  await signEvent(event);
  return `Nostr ${toBase64(JSON.stringify(event.rawEvent()))}`;
}

async function call(method: "POST" | "DELETE", body: object) {
  // 公開鍵と端末のトークンを送るので、開発モード以外は https にしか送らない
  if (!/^https:\/\//.test(NOTIFY_SERVER_URL) && usePrefs.getState().relayMode !== "dev")
    throw new Error(t("通知サーバーの URL は https:// で始まるものにしてください"));
  const url = `${NOTIFY_SERVER_URL}/register`;
  const text = JSON.stringify(body);
  const res = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(NOTIFY_API_KEY ? { "X-Api-Key": NOTIFY_API_KEY } : {}),
      Authorization: await nip98(url, method, text),
    },
    body: text,
  });
  if (!res.ok) throw new Error(t("通知サーバーが {status} を返しました", { status: res.status }));
}

/** 端末を通知サーバーに登録する（設定の変更時にも呼び直す） */
export async function registerPush(pubkey: string, relays: string[], marmotGroups: { h: string; relays: string[] }[] = []): Promise<PushStatus> {
  if (!pushConfigured()) return "unconfigured";
  if (!Device.isDevice) return "simulator";
  // 署名できない（読み取り専用の）アカウントは、公開鍵の持ち主だと示せないので登録できない
  const signerPubkey = ndk.signer ? (await ndk.signer.user().catch(() => null))?.pubkey : null;
  if (signerPubkey !== pubkey) return "error";
  try {
    const token = await getToken();
    if (!token) return "denied";
    // グループチャット（Marmot）：リレーに公開されているグループの番号（h タグ）とリレーだけを渡す（名前・中身・だれがいるかは渡さない）
    const body = { token, pubkey, relays, types: usePrefs.getState().notify, ...(marmotGroups.length > 0 ? { marmotGroups } : {}) };
    const key = JSON.stringify(body);
    const last = (() => {
      try {
        return JSON.parse(kv.getItem(LAST_REGISTERED_KEY) ?? "null") as { key: string; at: number } | null;
      } catch {
        return null;
      }
    })();
    // 前に消せなかった登録を片づける：同じアカウントで入り直したなら、違うトークンの古い登録を消し直す
    const pending = parsePending(kv.getItem(PENDING_DELETE_KEY));
    if (pending && canRetryDelete(pending, signerPubkey, token)) {
      if (await call("DELETE", { token: pending.token }).then(() => true, () => false)) kv.removeItem(PENDING_DELETE_KEY);
    }
    if (last?.key === key && Date.now() - last.at < REREGISTER_MS) return "registered";
    await call("POST", body);
    kv.setItem(TOKEN_KEY, token);
    kv.setItem(LAST_REGISTERED_KEY, JSON.stringify({ key, at: Date.now() }));
    // 同じトークンを登録し直せたら、前のアカウントの登録はこちらに付け替わった（消し直さなくてよい）
    if (pending && !pendingAfterRegister(pending, token)) kv.removeItem(PENDING_DELETE_KEY);
    return "registered";
  } catch {
    return "error";
  }
}

/**
 * ログアウト時に登録を消す。サーバーが受け付けた（2xx）ときだけ、端末のトークンを忘れる。
 * 署名を断った・返事がなかったときは、消せなかった記録を残して（lib/pushPending.ts）、次に登録するときに片づける。
 * 消せたら true
 */
export async function unregisterPush(): Promise<boolean> {
  const token = kv.getItem(TOKEN_KEY);
  if (!token || !pushConfigured()) return true;
  const pubkey = ndk.signer ? ((await ndk.signer.user().catch(() => null))?.pubkey ?? null) : null;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), DELETE_TIMEOUT_MS);
      call("DELETE", { token }).then(
        () => (clearTimeout(timer), resolve()),
        (e) => (clearTimeout(timer), reject(e)),
      );
    });
  } catch {
    if (pubkey) kv.setItem(PENDING_DELETE_KEY, JSON.stringify({ token, pubkey, at: Date.now() }));
    // 次のアカウントで登録し直すように（同じ中身でも送る）
    kv.removeItem(LAST_REGISTERED_KEY);
    toast(t("通知サーバーから、この端末の登録を消せませんでした（署名がされませんでした）。前のアカウントの通知が届き続けることがあります"), "error", { ms: 10_000 });
    return false;
  }
  kv.removeItem(TOKEN_KEY);
  kv.removeItem(LAST_REGISTERED_KEY);
  if (parsePending(kv.getItem(PENDING_DELETE_KEY))?.token === token) kv.removeItem(PENDING_DELETE_KEY);
  return true;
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
    if (typeof url === "string" && /^\/(thread\/[0-9a-f]{64}|dm(\/[0-9a-f]{64})?|alerts|daily-fire|bigbang|marmot)$/.test(url)) router.push(url as never);
  };
  Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
  const sub = Notifications.addNotificationResponseReceivedListener(open);
  return () => sub.remove();
}
