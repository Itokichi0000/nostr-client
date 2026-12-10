// 設定 → リレー → Tor（第 1 段：Mac アプリ）。オン・オフと、いまのようす（つないでいる・つながった・つながらない）
import { useState } from "react";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { relaunchForTor, startTor, stopTor, torAvailable, torReasonText, torUnavailableReason, useTorStore } from "@/nostr/tor";
import { Block, ButtonRow, Card, Footnote, Row, SwitchRow } from "./parts";

const TOR_COLOR = "#7d4698";

function UnavailableCard() {
  const why = torUnavailableReason();
  const text =
    why === "native-pending"
      ? t("iPhone・Android では、まだ Tor を使えません（準備中です）。いまは Mac アプリで使えます。")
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
      if (next) await startTor();
      else await stopTor();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setPending(null);
    }
  };

  const ask = (next: boolean) => {
    if (!next) return void change(false);
    Alert.alert(t("Tor を使いますか？"), t("Tor につながるまで、リレーには一切つなぎません。つながったあとは、アプリの通信がまるごと Tor を通ります（遅くなります）。"), [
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
        more={t(
          "Mac アプリの中の通信（リレー・画像・リンクのプレビュー・写真のアップロード・Zap の問い合わせ・nsite）は、すべて同梱の Tor を通ります。外のブラウザで開いたリンク・ウォレットのアプリは Tor を通りません。Tor をオンにしたまま開き直すと、名前の問い合わせ（DNS）も Tor の外では一切しません。",
        )}
      >
        <SwitchRow icon="onion" iconColor={TOR_COLOR} label={t("Tor を使う")} hint={phaseText} value={on} onChange={ask} disabled={busy || pending !== null} />
        {status.enabled && status.phase === "failed" ? (
          <Row icon="repost" label={t("もう一度つなぐ")} chevron={false} onPress={() => void change(true)} disabled={busy} />
        ) : null}
        {leak || status.warning ? (
          <Block>
            <Footnote tone="hot">{t("Tor を通らない接続が残っています。リレーの札が注意の色のあいだは、Tor をオフにしてからオンにし直してください。")}</Footnote>
          </Block>
        ) : null}
        {status.needsRestart ? (
          <Block>
            <Footnote tone="hot">{t("Tor をオフにしました。ふつうの接続に戻すには、Mac アプリを開き直してください（それまでは外への通信を止めています）。")}</Footnote>
            <ButtonRow>
              <Button label={t("開き直す")} variant="accent" onPress={relaunchForTor} />
            </ButtonRow>
          </Block>
        ) : null}
      </Card>
    </>
  );
}
