// 設定 → 通知のまとまり：プッシュ通知・通知の出し方（おやすみ時間・フォロー中だけ・切った会話）・キーワード通知
import { useState } from "react";
import { Platform, View } from "react-native";

import { Button } from "@/components/Button";
import { type IconName } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { Block, ButtonRow, Card, Footnote, Row, SwitchRow } from "@/components/settings/parts";
import { TextField } from "@/components/TextField";
import { NOTIFY_SERVER_URL } from "@/config/notify";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { openUrl } from "@/lib/openUrl";
import { MAX_ALERT_WORDS, NOTIFY_TYPES, usePrefs, type NotifyType } from "@/lib/prefs";
import { pushConfigured } from "@/nostr/push";

const isWeb = Platform.OS === "web";
/** 訳す文の印（ここでは訳さず、出すところで t() を通す。鍵は日本語の文） */
const tr = (ja: string) => ja;

const NOTIFY_LABEL: Record<NotifyType, string> = {
  reaction: tr("いいね"),
  reply: tr("返信"),
  mention: tr("メンション"),
  repost: tr("リポスト"),
  zap: "Zap",
  dm: "DM",
};

/** プッシュ通知（アプリを閉じているあいだの通知） */
export function PushSection() {
  const prefs = usePrefs();
  return (
    pushConfigured() ? (
      <Card title={t("届ける通知")} footer={t("通知サーバー：{url}", { url: NOTIFY_SERVER_URL })}>
        {NOTIFY_TYPES.map((type) => (
          <SwitchRow key={type} label={t(NOTIFY_LABEL[type])} value={prefs.notify[type]} onChange={(v) => prefs.setNotify(type, v)} />
        ))}
      </Card>
    ) : (
      <Card
        title={t("アプリを閉じているあいだの通知")}
        footer={
          isWeb
            ? t("Web 版は、このページを開いているあいだだけ「通知」に新着が出ます（ブラウザのプッシュ通知は使いません）。")
            : t("アプリを開いているあいだの通知は「通知」タブで見られます。")
        }
        more={t("自分で通知サーバーを動かせる方は、ntfy というアプリで受け取れます（Noroshi のソースコードの server/ フォルダと README にやり方があります）。")}
      >
        <Row icon="bell" label={t("プッシュ通知は準備中です")} hint={t("いまは、アプリを開いているあいだだけ届きます")} />
        {__DEV__ ? <Row icon="external" label={t("ntfy の使い方")} accessibilityRole="link" onPress={() => openUrl("https://docs.ntfy.sh/subscribe/phone/")} /> : null}
      </Card>
    )
  );
}

/** 通知の出し方：おやすみ時間・フォロー中だけ・通知を切った会話 */
export function AlertsSection() {
  const prefs = usePrefs();

  /** おやすみ時間の始まり・終わりの時を選ぶ */
  const chooseQuietHour = (end: "from" | "to") =>
    openSheet({
      title: end === "from" ? t("おやすみ時間の始まり") : t("おやすみ時間の終わり"),
      items: Array.from({ length: 24 }, (_, h) => ({
        label: t("{h} 時", { h }),
        icon: (prefs.quietHours[end] === h ? "check" : "clock") as IconName,
        tone: prefs.quietHours[end] === h ? ("accent" as const) : undefined,
        onPress: () => prefs.setQuietHours({ ...prefs.quietHours, [end]: h }),
      })),
    });

  return (
    <>
      <Card title={t("音と振動")} footer={t("この時間は、通知・DM の音と振動、Mac の通知を止めます（「通知」タブには届きます）。")}>
        <SwitchRow label={t("おやすみ時間")} hint={t("決めた時間は静かにします")} value={prefs.quietHours.on} onChange={(on) => prefs.setQuietHours({ ...prefs.quietHours, on })} />
        {prefs.quietHours.on ? (
          <>
            <Row icon="clock" label={t("始まり")} value={t("{h} 時", { h: prefs.quietHours.from })} accessibilityLabel={t("おやすみ時間の始まり：{h} 時", { h: prefs.quietHours.from })} onPress={() => chooseQuietHour("from")} />
            <Row icon="clock" label={t("終わり")} value={t("{h} 時", { h: prefs.quietHours.to })} accessibilityLabel={t("おやすみ時間の終わり：{h} 時", { h: prefs.quietHours.to })} onPress={() => chooseQuietHour("to")} />
          </>
        ) : null}
      </Card>
      <Card title={t("通知に出す人")} footer={t("知らない人のいいね・返信・リポスト・メンションを出しません。Zap・キーワード・投稿の通知は出します。")}>
        <SwitchRow
          label={t("フォローしている人からの通知だけ")}
          hint={t("知らない人の反応を出しません")}
          value={prefs.alertsFollowingOnly}
          onChange={prefs.setAlertsFollowingOnly}
        />
      </Card>
      <Card title={t("通知を切った会話")} footer={t("投稿の「⋯」・通知の長押しの「この会話の通知を切る」で切れます（この端末だけ）。")}>
        <Row
          label={t("通知を切った会話：{n} 件", { n: prefs.mutedThreads.length })}
          right={
            prefs.mutedThreads.length > 0 ? (
              <Button
                size="sm"
                label={t("すべて戻す")}
                onPress={() => {
                  prefs.setThreadMuted([...prefs.mutedThreads], false);
                  toast(t("会話の通知をすべて戻しました"));
                }}
              />
            ) : null
          }
        />
      </Card>
    </>
  );
}

/** キーワード通知：言葉を含む投稿を通知に出す */
export function KeywordSection() {
  const prefs = usePrefs();
  const [alertWord, setAlertWord] = useState("");

  /** キーワード通知の言葉を足す。上限・重複は知らせる（黙って捨てない） */
  const addAlertWord = () => {
    const w = alertWord.trim();
    if (!w) return;
    if (prefs.alertWords.length >= MAX_ALERT_WORDS) {
      feedback.error();
      toast(t("言葉は {n} 個までです。使っていない言葉を外してから足してください", { n: MAX_ALERT_WORDS }), "error");
      return;
    }
    if (prefs.alertWords.some((x) => x.toLowerCase() === w.toLowerCase())) {
      feedback.error();
      toast(t("「{w}」はもう入っています", { w }), "error");
      return;
    }
    prefs.addAlertWord(w);
    setAlertWord("");
    feedback.tap();
    toast(t("「{w}」を通知する言葉に足しました", { w }));
  };

  return (
    <Card
      title={t("通知する言葉")}
      footer={t("この言葉を含む投稿を、フォローしていない人のものでも「通知」の「言葉」に出します（{n} / {max} 個）。", { n: prefs.alertWords.length, max: MAX_ALERT_WORDS })}
      more={t("アプリを開いているあいだの新着と、検索リレー（NIP-50）で見つかったこの 1 日の投稿です。")}
    >
      <Block>
        <View className="flex-row items-center gap-[8px]">
          <View className="min-w-0 flex-1">
            <TextField
              value={alertWord}
              onChangeText={setAlertWord}
              placeholder={t("知りたい言葉")}
              accessibilityLabel={t("通知する言葉")}
              returnKeyType="done"
              onSubmitEditing={addAlertWord}
            />
          </View>
          <Button icon="plus" label={t("足す")} variant="accent" disabled={!alertWord.trim()} onPress={addAlertWord} />
        </View>
        {prefs.alertWords.length > 0 ? (
          <ButtonRow>
            {prefs.alertWords.map((w) => (
              <Button
                key={w}
                label={`${w} ×`}
                size="sm"
                icon="bell"
                accessibilityHint={t("押すと外します")}
                onPress={() => {
                  feedback.tap();
                  prefs.removeAlertWord(w);
                }}
              />
            ))}
          </ButtonRow>
        ) : (
          <Footnote>{t("まだ言葉はありません。")}</Footnote>
        )}
      </Block>
    </Card>
  );
}
