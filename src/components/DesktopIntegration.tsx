// Mac 版（desktop/、Electron）だけで動くもの：
// - Dock のアイコンに、未読の数（通知の新着＋DM の未読）を出す
// - アプリを見ていないあいだに届いた通知・DM を、Mac の通知で知らせる（設定の「通知」の種類ごとのオン・オフに従う）
// - Mac の通知を押したら、その画面を開く
// Web 版・iPhone 版では何もしない（DesktopIntegration を置いていても描かない）
import { router } from "expo-router";
import { useEffect, useRef } from "react";

import { desktop } from "@/lib/desktop";
import { inQuietHours, usePrefs, type NotifyType } from "@/lib/prefs";
import { alertSilenced, useAlertSilencer, useNewAlertCount, useAlertsStore, type AlertItem, type AlertSilencer, type AlertType } from "@/nostr/alerts";
import { useUnreadTotal } from "@/nostr/dm/store";
import { useMarmotUnread } from "@/nostr/marmot/state";
import { t } from "@/i18n";

// 出すときに t(LABEL[…]) で訳す
const LABEL: Record<AlertType, string> = {
  zap: "Zap が届きました", // i18n-ignore
  like: "いいねされました", // i18n-ignore
  reply: "返信が届きました", // i18n-ignore
  repost: "リポストされました", // i18n-ignore
  mention: "メンションされました", // i18n-ignore
  quote: "引用されました", // i18n-ignore
  keyword: "キーワードの投稿があります", // i18n-ignore
  post: "新しい投稿があります", // i18n-ignore
  reminder: "あとで見る投稿の時間です", // i18n-ignore
  badge: "バッジが届きました", // i18n-ignore
  rsvp: "予定に出欠の返事が届きました", // i18n-ignore
  vote: "投票に答えが届きました", // i18n-ignore
  collab: "共同投稿のお願いが届きました", // i18n-ignore
};

/** 通知の種類 → 設定の「通知」のどの切り替えに従うか */
const PREF: Record<AlertType, NotifyType | null> = {
  zap: "zap",
  like: "reaction",
  reply: "reply",
  repost: "repost",
  mention: "mention",
  quote: "mention",
  keyword: null,
  post: null,
  reminder: null,
  badge: "reaction",
  rsvp: "reaction",
  vote: "reaction",
  collab: "mention",
};

const looking = () => typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus();

function newestAfter(items: Record<string, AlertItem>, after: number, silence: AlertSilencer): AlertItem | null {
  let best: AlertItem | null = null;
  for (const i of Object.values(items)) if (i.createdAt > after && !alertSilenced(i, silence) && (!best || i.createdAt > best.createdAt)) best = i;
  return best;
}

export function DesktopIntegration() {
  const bridge = desktop();
  const alerts = useNewAlertCount();
  const silence = useAlertSilencer();
  const silenceRef = useRef(silence);
  useEffect(() => {
    silenceRef.current = silence;
  });
  const dms = useUnreadTotal() + useMarmotUnread();
  const prevAlerts = useRef<number | null>(null);
  const prevDms = useRef<number | null>(null);
  // 知らせた通知のうち、いちばん新しい時刻（開いた時刻から始める）
  const shownUntil = useRef<number | null>(null);
  useEffect(() => {
    shownUntil.current ??= Math.floor(Date.now() / 1000);
  }, []);

  // Dock の数
  useEffect(() => {
    bridge?.setBadge(alerts + dms);
  }, [bridge, alerts, dms]);

  // 通知：数が増えたとき、アプリを見ていなければ知らせる（開いた直後に読み込んだ分では知らせない）
  useEffect(() => {
    if (!bridge) return;
    const before = prevAlerts.current;
    prevAlerts.current = alerts;
    if (before === null || alerts <= before || looking()) return;
    const item = newestAfter(useAlertsStore.getState().items, shownUntil.current ?? 0, silenceRef.current);
    if (!item) return;
    shownUntil.current = item.createdAt;
    const pref = PREF[item.type];
    if ((pref && !usePrefs.getState().notify[pref]) || inQuietHours()) return;
    const body = item.type === "reply" || item.type === "mention" || item.type === "quote" || item.type === "keyword" || item.type === "reminder" ? (item.text ?? "").slice(0, 80) : "";
    bridge.notify(t(LABEL[item.type]), body, "/alerts");
  }, [bridge, alerts]);

  useEffect(() => {
    if (!bridge) return;
    const before = prevDms.current;
    prevDms.current = dms;
    if (before === null || dms <= before || looking()) return;
    if (!usePrefs.getState().notify.dm || inQuietHours()) return;
    // 本文は出さない（ほかの人に画面を見られても、DM の中身が通知に出ないように。プッシュ通知と同じ）
    bridge.notify(t("新しい DM が届きました"), t("本文はアプリを開くと見られます"), "/dm");
  }, [bridge, dms]);

  // 通知を押したら、その画面を開く
  useEffect(() => {
    if (!bridge) return;
    return bridge.onNavigate((route) => {
      if (route === "/alerts" || route === "/dm" || route === "/") router.navigate(route as "/");
    });
  }, [bridge]);

  return null;
}
