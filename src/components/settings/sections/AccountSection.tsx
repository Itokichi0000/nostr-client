// 設定 → アカウント：ログインのしかた・アカウントの切り替えと追加・秘密鍵を控える・ログアウト・アカウントを消す
import { useNDKSessionLogout, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { Platform, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { PersonRow } from "@/components/PersonRow";
import { Card, Footnote, Row, RowLine, SwitchRow } from "@/components/settings/parts";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { isAndroid, signerAppName } from "@/lib/deviceWords";
import { displayName, npubOf } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { copySecret, SECRET_CLEAR_SEC } from "@/lib/secretClipboard";
import { SIGNER_LABEL, useAccount, useAccounts, useKeySigner, useSignerMode, useSwitchAccount, type SignerMode } from "@/nostr/account";
import { forgetAccountData, forgetDeviceData } from "@/nostr/forgetAccount";
import { UnlockDeclinedError } from "@/nostr/keyUnlock";
import { unregisterPush } from "@/nostr/push";

const isWeb = Platform.OS === "web";
/** 訳す文の印（ここでは訳さず、出すところで t() を通す。鍵は日本語の文） */
const tr = (ja: string) => ja;
/** ログアウトの確認で出す、秘密鍵の置き場所 */
const KEY_PLACE = isAndroid ? tr("端末に保存した") : tr("Keychain に保存した");

/** ログインのしかたの説明（短く） */
function loginNote(mode: SignerMode, persisted: boolean | undefined): string {
  if (mode === "remote") return t("署名・DM の復号は、署名アプリに頼みます。");
  if (mode === "extension") return t("署名・DM の復号は、ブラウザの拡張機能に頼みます。");
  if (mode === "local") {
    if (isWeb)
      return persisted
        ? t("秘密鍵をパスワードで暗号化して、このブラウザに保存しています（開き直したら、最初の署名でパスワードを聞きます）。")
        : t("秘密鍵を保存していません。再読み込みすると読み取り専用に戻ります。");
    return isAndroid ? t("秘密鍵はこの端末に保存し、署名のときに指紋・顔の認証で確かめます。") : t("秘密鍵は Keychain に保存し、署名のときに Face ID で確かめます。");
  }
  return t("読み取り専用です。投稿・DM・Zap はできません。");
}

export function AccountSection() {
  const prefs = usePrefs();
  const me = useAccount((s) => s.pubkey);
  const myProfile = useProfileValue(me ?? undefined);
  const switchAccount = useSwitchAccount();
  const accounts = useAccounts();
  const mode = useSignerMode();
  const canSign = mode !== "readonly";
  const logout = useNDKSessionLogout();
  const keySigner = useKeySigner(me);

  /**
   * 本人を確かめる方法がない鍵（Touch ID のない Mac・保存しない鍵）を画面に出す前に、確かめられないことを伝えて聞く。
   * 開いたままの画面をほかの人が使っていても、黙って秘密鍵が出ないように
   */
  const confirmUnverifiedExport = () =>
    new Promise<boolean>((resolve) =>
      Alert.alert(
        t("本人を確かめられません"),
        t("この鍵は Touch ID・パスワードで守っていないので、表示する前に本人かどうかを確かめられません。あなた自身が操作していて、周りに人がいないときだけ表示してください。"),
        [
          { text: t("やめる"), style: "cancel", onPress: () => resolve(false) },
          { text: t("それでも表示する"), style: "destructive", onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      ),
    );

  /** 秘密鍵（nsec）を画面に出して控えてもらう。新しく作ったアカウントの控え直しに */
  const exportKey = () =>
    Alert.alert(t("秘密鍵（nsec）を表示しますか？"), t("周りに人がいないか、画面を共有していないか確かめてください。"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("表示する"),
        onPress: async () => {
          try {
            const nsec = await keySigner!.exportNsec(confirmUnverifiedExport);
            Alert.alert(t("秘密鍵（nsec）"), `${nsec}\n\n${t("誰にも見せないでください。")}`, [
              { text: t("閉じる"), style: "cancel" },
              {
                text: t("コピー"),
                onPress: () =>
                  copySecret(nsec)
                    .then(() => toast(t("コピーしました。{n} 秒たつとクリップボードから消します", { n: SECRET_CLEAR_SEC })))
                    .catch(() => {}),
              },
            ]);
          } catch (e) {
            // 自分で「やめる」と答えたときは、知らせない
            if (e instanceof UnlockDeclinedError) return;
            Alert.alert(t("取り出せませんでした"), e instanceof Error ? e.message : String(e));
          }
        },
      },
    ]);

  /** 使っていないアカウントをログアウトする */
  const removeAccount = (pubkey: string, accountMode: SignerMode) =>
    Alert.alert(t("このアカウントをログアウトしますか？"), accountMode === "local" && !isWeb ? t("{place}秘密鍵も消します。", { place: t(KEY_PLACE) }) : undefined, [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("ログアウト"),
        style: "destructive",
        onPress: async () => {
          // 端末に覚えたものと鍵を消す（forgetAccount.ts の 1 か所にまとめてある）
          await forgetAccountData(pubkey);
          logout(pubkey);
        },
      },
    ]);

  const doLogout = () =>
    Alert.alert(
      t("ログアウトしますか？"),
      mode === "local"
        ? t("この端末に保存した秘密鍵も消えます。控えた秘密鍵（nsec）がないと、このアカウントには二度とログインできません。まだなら、先に「秘密鍵を控える」で控えてください。\n\nこの端末の DM の記録と、送っていない予約も消えます。")
        : t("この端末の DM の記録と、送っていない予約も消します。"),
      [
        { text: t("やめる"), style: "cancel" },
        {
          text: t("ログアウト"),
          style: "destructive",
          onPress: async () => {
            if (!me) return;
            await unregisterPush();
            // 端末に覚えたものと鍵を消す（forgetAccount.ts の 1 か所にまとめてある）
            await forgetAccountData(me);
            logout(me);
            const next = accounts.find((a) => a.pubkey !== me)?.pubkey ?? null;
            // 最後のアカウントなら、つないだウォレット（NWC）・最近の検索・タグの候補・下書きも消す（次にこの端末を使う人に残さない）
            if (!next) await forgetDeviceData();
            // ほかのアカウントがあればそちらへ。なければログイン画面（Stack.Protected が切り替える）
            switchAccount(next);
          },
        },
      ],
    );

  return (
    <>
      <Card
        footer={
          <>
            <Footnote>{loginNote(mode, keySigner?.persisted)}</Footnote>
            {mode === "remote" || mode === "extension" ? (
              <Footnote>
                {mode === "remote"
                  ? t("いいねのたびに署名アプリ（{app} など）の確認が出るときは、署名アプリで Noroshi を「いつも許可」にしてください。", { app: signerAppName })
                  : t("いいねのたびに確認が出るときは、拡張機能の画面で「いつも許可（Remember）」を選んでください。")}
              </Footnote>
            ) : null}
          </>
        }
      >
        <View className="flex-row items-center gap-[14px] px-[16px] py-[14px]">
          {me ? <Avatar pubkey={me} size={52} /> : null}
          <View className="min-w-0 flex-1 gap-[3px]">
            <Txt className="text-[17px] font-bold" numberOfLines={1}>
              {me ? displayName(myProfile, me) : "-"}
            </Txt>
            <Txt tone="sub" className="text-[12px]" selectable numberOfLines={1} ellipsizeMode="middle">
              {me ? npubOf(me) : "-"}
            </Txt>
          </View>
        </View>
        <Row icon="key" label={t("ログインのしかた")} value={t(SIGNER_LABEL[mode])} />
        {!isWeb && accounts.some((a) => a.mode === "local") ? (
          <SwitchRow
            label={isAndroid ? t("指紋・顔の認証はアプリを開いたときに 1 回だけ") : t("Face ID はアプリを開いたときに 1 回だけ")}
            hint={t("オフにすると、いいね・投稿のたびに確かめます")}
            value={prefs.unlockOnce}
            onChange={prefs.setUnlockOnce}
          />
        ) : null}
      </Card>
      <Card title={t("アカウント")} footer={t("アカウントを足すと、こことマイページから切り替えられます。アプリの通知は、使っているアカウントのものが出ます。")}>
        {accounts.length > 1
          ? accounts.map((a) => (
              <View key={a.pubkey}>
                <RowLine inset={64} />
                <PersonRow
                  pubkey={a.pubkey}
                  sub={
                    <Txt tone="sub" className="text-[11px]">
                      {t(SIGNER_LABEL[a.mode])}
                    </Txt>
                  }
                  right={
                    a.pubkey === me ? (
                      <Txt tone="accent" className="text-[12px] font-bold">
                        {t("使用中")}
                      </Txt>
                    ) : (
                      <View className="flex-row gap-[6px]">
                        <Button size="sm" icon="switch" label={t("切替")} onPress={() => switchAccount(a.pubkey)} />
                        <Button size="sm" icon="close" label="" accessibilityLabel={t("このアカウントをログアウト")} onPress={() => removeAccount(a.pubkey, a.mode)} />
                      </View>
                    )
                  }
                />
              </View>
            ))
          : null}
        <Row icon="user-plus" tone="accent" label={t("アカウントを追加")} onPress={() => router.push("/account-add")} />
        {keySigner ? <Row icon="key" label={t("秘密鍵を控える")} hint={t("新しい端末でログインするときに使います")} chevron={false} onPress={exportKey} /> : null}
      </Card>
      <Card
        footer={
          canSign
            ? mode === "local"
              ? t("ログアウトすると、この端末の秘密鍵・DM の記録・送っていない予約が消えます。秘密鍵の控えがないと、二度とログインできません。先に「秘密鍵を控える」を。")
              : t("ログアウトすると、この端末の DM の記録と、送っていない予約も消えます。")
            : t("読み取り専用のログインでは、アカウントを消す依頼に署名できないため「アカウントを消す」は出していません（ログアウトはできます）。")
        }
      >
        <Row tone="hot" label={t("ログアウト")} chevron={false} onPress={doLogout} />
        {/* アカウントを消す（NIP-62）。読み取り専用のログインでは署名できないので出さない */}
        {canSign ? <Row tone="hot" label={t("アカウントを消す…")} accessibilityLabel={t("アカウントを消す")} onPress={() => router.push("/vanish")} /> : null}
      </Card>
    </>
  );
}
