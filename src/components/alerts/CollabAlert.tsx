// 通知の一覧の共同投稿：「共同投稿のお願い」（承認する・断る）と、承認のリポストの言葉。
// 断るは端末の中だけ（collab.ts）。承認すると、自分のリポスト（kind 6）に ["noroshi-collab", "accept"] を付けて出す
import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import type { IconName } from "@/components/icons/Icon";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly, runAction } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { Alert } from "@/lib/alert";
import { useAccount, useCanSign } from "@/nostr/account";
import type { AlertItem } from "@/nostr/alerts";
import { acceptCollab, declineCollab, undoDeclineCollab, useCollab, useCollabResponse } from "@/nostr/collab";
import { useNote } from "@/nostr/eventCache";
import { t } from "@/i18n";

/** アバターの右下の印（alerts.tsx の BADGE に足す） */
export const COLLAB_BADGE: { icon: IconName; bg: string } = { icon: "users", bg: "#e8589a" };

/**
 * 承認のリポストの言葉：投稿の noroshi-collab に書かれた人の、確かめた承認なら「共同投稿を承認しました」。
 * そうでなければ undefined（ふつうの「リポスト」）
 */
export function useCollabRepostVerb(item: AlertItem): string | undefined {
  const note = useNote(item.type === "repost" && item.collab === "accept" ? item.targetId : undefined);
  const { accepted } = useCollab(note);
  return item.type === "repost" && accepted.includes(item.actors[0]) ? t("が共同投稿を承認しました") : undefined;
}

/** 共同投稿のお願いの下に出す：承認する・断る（済んでいれば、そのことを出す） */
export function CollabAlertActions({ item }: { item: AlertItem }) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const note = useNote(item.type === "collab" ? item.openId : undefined);
  const { accepted } = useCollab(note);
  const answer = useCollabResponse(item.openId);
  const [busy, setBusy] = useState(false);
  if (item.type !== "collab") return null;
  const done = answer === "accepted" || (!!me && accepted.includes(me));
  if (done)
    return (
      <View className="flex-row items-center gap-[5px]" testID="collab-accepted">
        <Icon name="check" size={13} tone="accent" weight={2.8} />
        <Txt tone="accent" className="text-[12.5px] font-bold">
          {t("承認しました。あなたのリポストとして出ています")}
        </Txt>
      </View>
    );
  const accept = () => {
    if (!canSign) return explainReadonly();
    // 投稿を読み込むまでは承認できない（署名を確かめた投稿にだけ承認を出す）
    if (!note) {
      feedback.error();
      toast(t("投稿を読み込んでいます。少し待ってからもう一度押してください"), "error");
      return;
    }
    if (busy) return;
    feedback.pop(true);
    setBusy(true);
    runAction(
      async () => {
        try {
          await acceptCollab(note);
        } finally {
          setBusy(false);
        }
      },
      t("共同投稿を承認しました"),
    );
  };
  const decline = () => {
    if (!item.openId) return;
    Alert.alert(t("共同投稿を断りますか？"), t("この通知を消します。相手には何も送りません（あなたの名前は投稿に並びません）"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("断る"),
        style: "destructive",
        onPress: () => {
          feedback.tap();
          const id = item.openId!;
          declineCollab(id);
          toast(t("共同投稿を断りました"), "ok", { action: { label: t("元に戻す"), onPress: () => undoDeclineCollab(id) } });
        },
      },
    ]);
  };
  return (
    <View className="flex-row items-center pt-[2px]" style={{ gap: 8 }}>
      <Button label={busy ? t("承認しています…") : t("承認する")} icon="check" size="sm" variant="primary" disabled={busy} onPress={accept} />
      <Button label={t("断る")} size="sm" variant="outline" onPress={decline} />
    </View>
  );
}
