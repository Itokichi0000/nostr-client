// はじめての人への小さなカード：
// - HelloCard：このアプリで作ったアカウントのホームに「自己紹介をしてみよう」。押すと #はじめまして の入った投稿画面が開く
// - BackupBanner：鍵を「あとで控える」にした人のマイページに、控えるまで出す札。押すと設定のアカウント（秘密鍵を控える）へ
// 閉じた・済ませた印は lib/beginnerTips.ts（端末の中だけ）
import { router } from "expo-router";
import { Pressable } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Notice } from "@/components/RoundIconButton";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { markTip, useTipDone } from "@/lib/beginnerTips";
import { feedback } from "@/lib/feedback";
import { useAccount, useCanSign } from "@/nostr/account";

/** 投稿画面に入れておく自己紹介の書き出し */
export const helloText = () => t("はじめまして！Nostr をはじめました。よろしくお願いします。\n\n#はじめまして #introductions");

export function HelloCard() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const isNew = useTipDone(me, "newAccount");
  const done = useTipDone(me, "hello");
  if (!me || !canSign || !isNew || done) return null;
  return (
    <Notice
      icon="edit"
      label={t("自己紹介を投稿する")}
      onPress={() => {
        feedback.tap();
        markTip(me, "hello");
        router.push({ pathname: "/compose", params: { text: helloText() } });
      }}
      style={{ marginTop: 8 }}
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("自己紹介のカードを閉じる")}
          hitSlop={10}
          onPress={() => {
            feedback.tap();
            markTip(me, "hello");
          }}
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
        >
          <Icon name="close" size={16} tone="sub" />
        </Pressable>
      }
    >
      <Txt className="text-[13px] font-bold">{t("自己紹介をしてみよう")}</Txt>
      <Txt tone="sub" className="text-[12.5px]">
        {t("#はじめまして を付けて投稿すると、新しく来た人を探している人に見つけてもらえます")}
      </Txt>
    </Notice>
  );
}

export function BackupBanner() {
  const me = useAccount((s) => s.pubkey);
  const pending = useTipDone(me, "keyNotBackedUp");
  if (!me || !pending) return null;
  return (
    <Notice
      icon="key"
      label={t("鍵をまだ控えていません。控える")}
      onPress={() => {
        feedback.tap();
        router.push({ pathname: "/settings", params: { section: "account" } });
      }}
      style={{ marginTop: 8 }}
      right={<Icon name="chevron-right" size={16} tone="sub" />}
    >
      <Txt className="text-[13px] font-bold">{t("鍵をまだ控えていません")}</Txt>
      <Txt tone="sub" className="text-[12.5px]">
        {t("この端末をなくすと、二度とログインできなくなります。「秘密鍵を控える」から控えてください")}
      </Txt>
    </Notice>
  );
}
