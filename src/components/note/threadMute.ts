// 会話の通知を切る（X の「この会話をミュート」）。ふだんはこの端末だけのもので、設定でミュート一覧を「そろえる」にしたときだけ、
// ミュート一覧（NIP-51 kind 10000 の e）にも書く（muteSync.ts）。一覧で切ってある会話（ほかの端末・クライアントで切ったもの）も切ったものとして扱う。
// 切った会話のいちばん上の投稿への返信・その投稿へのいいね・リポスト・Zap を、通知に出さない
import { getRootTag, NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";

import { usePrefs } from "@/lib/prefs";
import type { AlertItem } from "@/nostr/alerts";
import { isMuted } from "@/nostr/mute";
import { changeMuteList, isThreadListed } from "@/nostr/muteSync";
import { openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { openMuteMenu } from "./noteMenu";
import { t } from "@/i18n";

/** 投稿が属する会話のいちばん上（返信でなければその投稿） */
export function threadRootOf(event: NDKEvent): string {
  return (event.kind === NDKKind.Text ? getRootTag(event)?.[1] : undefined) ?? event.id;
}

/** 通知が指す会話（返信はいちばん上の投稿、反応は反応された投稿） */
function alertThread(item: AlertItem): string | undefined {
  if (item.type === "reply") return item.thread ?? item.targetId;
  if (item.type === "keyword" || item.type === "post") return undefined;
  if (item.type === "mention") return item.openId;
  return item.targetId;
}

export const isThreadMuted = (id: string) => usePrefs.getState().mutedThreads.includes(id) || isThreadListed(id);

export function setThreadMute(id: string, on: boolean) {
  usePrefs.getState().setThreadMuted([id], on);
  // ミュート一覧（ほかの端末と共有）で切ってある会話は、一覧からも外す
  if (!on && isThreadListed(id)) {
    changeMuteList([{ item: ["e", id], op: "remove" }]).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
  }
  toast(on ? t("この会話の通知を切りました") : t("この会話の通知を戻しました"));
}

/** 投稿のメニューに足す 1 行 */
export function threadMuteItem(event: NDKEvent): SheetItem {
  const root = threadRootOf(event);
  const muted = isThreadMuted(root);
  return {
    label: muted ? t("この会話の通知を戻す") : t("この会話の通知を切る"),
    icon: muted ? "bell" : "mute",
    onPress: () => setThreadMute(root, !muted),
  };
}

/** 通知の行の長押し */
export function openAlertMenu(item: AlertItem, name: string) {
  const thread = alertThread(item);
  const items: SheetItem[] = [];
  if (thread) {
    const muted = isThreadMuted(thread);
    items.push({
      label: muted ? t("この会話の通知を戻す") : t("この会話の通知を切る"),
      icon: muted ? "bell" : "mute",
      onPress: () => setThreadMute(thread, !muted),
    });
  }
  const actor = item.actors[0];
  if (actor && !isMuted(actor))
    items.push({
      label: t("{name} をミュート", { name }),
      icon: "mute",
      tone: "hot",
      onPress: () => openMuteMenu(actor, name),
    });
  if (items.length) openSheet({ title: t("この通知"), items });
}
