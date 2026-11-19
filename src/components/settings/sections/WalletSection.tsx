// 設定 → ウォレット（NWC）：つなぐ・解除・最近の出入り・Zap の金額
import { useState } from "react";
import { Platform, View } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { Block, ButtonRow, Card, Footnote, Row, SwitchRow } from "@/components/settings/parts";
// Amethyst・細かい動き（書く）：Zap の金額の並び
import { ZapPresetEditor } from "@/components/settings/UxSettings";
// ワンタップでつなぐ・最近の出入り（Amethyst・お金）
import { WalletHistory, WalletPairButton } from "@/components/settings/WalletExtras";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { t, tc } from "@/i18n";
import { Alert } from "@/lib/alert";
import { isAndroid } from "@/lib/deviceWords";
import { feedback } from "@/lib/feedback";
import { formatNumber } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useUxPrefs } from "@/lib/uxPrefs";
import { connectWallet, disconnectWallet, useWallet } from "@/nostr/wallet";

const isWeb = Platform.OS === "web";

export function WalletSection() {
  const prefs = usePrefs();
  // Zap の金額の並び（「既定の金額」もここから選ぶ。lib/uxPrefs.ts）
  const zapPresets = useUxPrefs((s) => s.zapPresets);
  const wallet = useWallet();
  const [nwc, setNwc] = useState("");

  // 36. ウォレットの接続を解除（接続文字列を消すので確かめる）
  const confirmDisconnectWallet = () =>
    Alert.alert(t("ウォレットの接続を解除しますか？"), t("保存した接続文字列を消します。また使うときは、ウォレットで発行し直して貼り付けてください。"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: tc("wallet", "解除する"),
        style: "destructive",
        onPress: () => {
          disconnectWallet();
          toast(t("ウォレットの接続を解除しました"));
        },
      },
    ]);

  const doConnectWallet = async () => {
    try {
      await connectWallet(nwc);
      setNwc("");
      feedback.sent();
    } catch (e) {
      feedback.error();
      Alert.alert(t("ウォレットにつながりませんでした"), e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      {wallet.status === "ready" ? (
        <Card title={t("つないでいるウォレット")} footer={t("このアカウントの Zap だけに使います。ほかのアカウントでは、それぞれウォレットをつなぎます。")}>
          <Row
            icon="zap"
            iconColor="#f7931a"
            label={wallet.alias ?? t("NWC ウォレット")}
            bold
            value={wallet.balance !== undefined ? `${formatNumber(wallet.balance)} sats` : undefined}
          />
          <Row tone="hot" label={t("接続を解除")} chevron={false} onPress={confirmDisconnectWallet} />
        </Card>
      ) : (
        <Card
          title={t("ウォレットをつなぐ")}
          footer={
            isWeb
              ? t("接続文字列はこのタブの中だけで使い、保存しません（再読み込みで切れます）。")
              : isAndroid
                ? t("接続文字列は、この端末の安全な保存場所（Android Keystore）にだけ保存します。")
                : t("接続文字列は、iPhone の Keychain にだけ保存します。")
          }
          more={t("Alby Hub などの NWC 対応ウォレットで接続文字列（nostr+walletconnect://…）を発行して、ここに貼り付けます。つないだウォレットは、いまのアカウントだけで使います。")}
        >
          <WalletPairButton />
          <Block>
            <View className="flex-row items-center gap-[8px]">
              <View className="min-w-0 flex-1">
                <TextField
                  value={nwc}
                  onChangeText={setNwc}
                  placeholder="nostr+walletconnect://…"
                  accessibilityLabel={t("NWC 接続文字列")}
                  secureTextEntry
                  // パスワードの自動入力・保存の対象にしない（iPhone のパスワードの候補が出ていた）
                  textContentType="none"
                  autoComplete="off"
                  importantForAutofill="no"
                  returnKeyType="done"
                  onSubmitEditing={doConnectWallet}
                />
              </View>
              <Button
                label={wallet.status === "loading" ? t("接続中…") : t("つなぐ")}
                variant="primary"
                disabled={!nwc.trim() || wallet.status === "loading"}
                onPress={doConnectWallet}
              />
            </View>
            {wallet.status === "error" ? <Footnote tone="hot">{wallet.error ?? t("つながりませんでした")}</Footnote> : null}
          </Block>
        </Card>
      )}
      {wallet.status === "ready" ? <WalletHistory /> : null}
      <Card title={t("Zap の金額")}>
        <Block>
          <Txt className="text-[15.5px]">{t("既定の金額")}</Txt>
          <ButtonRow>
            {zapPresets.map((a) => (
              <Button
                key={a}
                label={`${formatNumber(a)}`}
                size="sm"
                icon="zap"
                variant={prefs.zapAmount === a ? "selected" : "outline"}
                accessibilityState={{ selected: prefs.zapAmount === a }}
                onPress={() => {
                  if (prefs.zapAmount !== a) feedback.tap();
                  prefs.setZapAmount(a);
                }}
              />
            ))}
          </ButtonRow>
          <Txt tone="sub" className="text-[12.5px] leading-[17px]">
            {prefs.oneTapZap ? t("⚡ を押すと、この金額をすぐ送ります（長押しで金額を選ぶ）") : t("Zap の画面で最初に選ばれる金額です（⚡ の長押しで、並びから選んですぐ送れます）")}
          </Txt>
        </Block>
        <SwitchRow label={t("ワンタップ Zap")} hint={t("⚡ を 1 回押すだけで送ります。押しまちがいに注意")} value={prefs.oneTapZap} onChange={prefs.setOneTapZap} />
      </Card>
      <ZapPresetEditor />
    </>
  );
}
