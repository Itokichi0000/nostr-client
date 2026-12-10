// 設定 → リレー → Tor（第 1 段：Mac アプリ、第 2・3 段：Android・iPhone）。オン・オフと、いまのようす（つないでいる・つながった・つながらない）
import { useState } from "react";
import { Platform } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import {
  canRelaunchForTor,
  relaunchForTor,
  startTor,
  stopTor,
  torAvailable,
  torNeedsRelaunchToStart,
  torReasonText,
  torUnavailableReason,
  useTorStore,
} from "@/nostr/tor";
import { Block, ButtonRow, Card, Footnote, Row, SwitchRow } from "./parts";

const TOR_COLOR = "#7d4698";

// i18n-ignore
const IS_IOS = Platform.OS === "ios";
// i18n-ignore
const IS_ANDROID = Platform.OS === "android";

function confirmText(): string {
  if (IS_ANDROID) return t("オンにすると、アプリを開き直して Tor につなぎます。つながるまで、リレーには一切つなぎません。つながったあとは、アプリの通信がまるごと Tor を通ります（遅くなります）。");
  if (IS_IOS) return t("オンにしたあと、アプリを一度閉じて開き直すと Tor につなぎます。それまで・つながるまでは、外への通信を一切しません。Tor のあいだは動画を再生しません（Tor に通せないため）。");
  return t("Tor につながるまで、リレーには一切つなぎません。つながったあとは、アプリの通信がまるごと Tor を通ります（遅くなります）。");
}

function moreText(): string {
  if (IS_ANDROID) return t("アプリの中の通信（リレー・画像・動画・リンクのプレビュー・写真のアップロード・Zap の問い合わせ・アプリの更新）は、すべて同梱の Tor を通ります。外のブラウザで開いたリンク・ウォレットのアプリ・プッシュ通知は Tor を通りません。");
  if (IS_IOS) return t("アプリの中の通信（リレー・画像・リンクのプレビュー・写真のアップロード・Zap の問い合わせ・アプリの更新）は、すべて同梱の Tor を通ります。動画は Tor に通せないので、Tor のあいだは再生しません。外のブラウザで開いたリンク・ウォレットのアプリ・プッシュ通知は Tor を通りません。");
  return t("Mac アプリの中の通信（リレー・画像・リンクのプレビュー・写真のアップロード・Zap の問い合わせ・nsite）は、すべて同梱の Tor を通ります。外のブラウザで開いたリンク・ウォレットのアプリは Tor を通りません。Tor をオンにしたまま開き直すと、名前の問い合わせ（DNS）も Tor の外では一切しません。");
}

function UnavailableCard() {
  const why = torUnavailableReason();
  const text =
    why === "native-pending"
      ? t("この版のアプリには、まだ Tor の部品が入っていません。アプリを新しくすると使えます。")
      : why === "old-desktop"
        ? t("この Mac アプリは古い版です。Mac アプリを新しくすると Tor を使えます。")
        : t("ブラウザの Web 版では、アプリの中から Tor にはつなげません。Tor Browser で Noroshi を開くと、通信がまるごと Tor を通ります。");
  return (
    <Card title={t("Tor")} testID="tor-settings-unavailable">
      <Row icon="onion" iconColor={TOR_COLOR} label={t("この端末では使えません")} hint={text} chevron={false} />
    </Card>
  );
}

export function TorSettings() {
  const status = useTorStore((s) => s.status);
  const busy = useTorStore((s) => s.busy);
  const leak = useTorStore((s) => s.leak);
  const [pending, setPending] = useState<boolean | null>(null);
  if (!torAvailable()) return <UnavailableCard />;

  const on = pending ?? status.enabled;
  const change = async (next: boolean) => {
    setPending(next);
    feedback.tap();
    try {
      if (next) {
        await startTor();
        // Android：Tor の道は起動のいちばん初めにだけ敷くので、開き直す
        if (torNeedsRelaunchToStart(useTorStore.getState().status) && canRelaunchForTor()) relaunchForTor();
      } else await stopTor();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setPending(null);
    }
  };

  const ask = (next: boolean) => {
    if (!next) return void change(false);
    Alert.alert(t("Tor を使いますか？"), confirmText(), [
      { text: t("やめる"), style: "cancel" },
      { text: t("Tor を使う"), onPress: () => void change(true) },
    ]);
  };

  const phaseText =
    status.phase === "connected"
      ? t("Tor でつながっています")
      : status.phase === "starting"
        ? t("Tor につないでいます…（{n}%）", { n: status.progress })
        : status.phase === "failed"
          ? (torReasonText(status.reason) ?? t("Tor につながりませんでした"))
          : t("使っていません");

  return (
    <>
      <Card
        title={t("Tor")}
        testID="tor-settings"
        footer={
          status.enabled && status.phase !== "connected" ? (
            <Footnote tone="hot">{t("Tor につながるまで、リレー・画像・Zap などの通信は一切しません。")}</Footnote>
          ) : (
            t("オンにすると、リレーやサーバーに、あなたの IP アドレスが伝わりません。.onion のリレーにもつなげます。")
          )
        }
        more={moreText()}
      >
        <SwitchRow icon="onion" iconColor={TOR_COLOR} label={t("Tor を使う")} hint={phaseText} value={on} onChange={ask} disabled={busy || pending !== null} />
        {torNeedsRelaunchToStart(status) ? (
          <Block>
            <Footnote tone="hot">{torReasonText(status.reason)}</Footnote>
            {canRelaunchForTor() ? (
              <ButtonRow>
                <Button label={t("開き直す")} variant="accent" onPress={relaunchForTor} />
              </ButtonRow>
            ) : null}
          </Block>
        ) : status.enabled && status.phase === "failed" ? (
          <Row icon="repost" label={t("もう一度つなぐ")} chevron={false} onPress={() => void change(true)} disabled={busy} />
        ) : null}
        {leak || status.warning ? (
          <Block>
            <Footnote tone="hot">{t("Tor を通らない接続が残っています。リレーの札が注意の色のあいだは、Tor をオフにしてからオンにし直してください。")}</Footnote>
          </Block>
        ) : null}
        {status.needsRestart ? (
          <Block>
            <Footnote tone="hot">
              {IS_IOS || IS_ANDROID
                ? t("Tor をオフにしました。ふつうの接続に戻るのは、アプリを開き直したあとです（それまでは Tor を通ります）。")
                : t("Tor をオフにしました。ふつうの接続に戻すには、Mac アプリを開き直してください（それまでは外への通信を止めています）。")}
            </Footnote>
            {canRelaunchForTor() ? (
              <ButtonRow>
                <Button label={t("開き直す")} variant="accent" onPress={relaunchForTor} />
              </ButtonRow>
            ) : null}
          </Block>
        ) : null}
      </Card>
    </>
  );
}
