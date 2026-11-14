// 設定 → 使わないリレー（NIP-51 kind 10006）。ここに入れたリレーには、これから新しくつながない
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { useAccount, useCanSign } from "@/nostr/account";
import { MAX_BLOCKED, norm, setRelayBlocked, syncBlockedRelays, useBlockedRelays } from "@/nostr/blockedRelays";
import { Block, Card, Footnote, isRelayUrl, RelayRow, Row, useIsConnected } from "./parts";

export function BlockedRelaysSettings() {
  const me = useAccount((s) => s.pubkey);
  const urls = useBlockedRelays((s) => s.urls);
  const canSign = useCanSign();
  const isConnected = useIsConnected();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 開いたら、ほかの端末・クライアントで変えた一覧も読み直す
  useEffect(() => {
    if (me) void syncBlockedRelays(me).catch(() => {});
  }, [me]);

  const change = async (url: string, on: boolean) => {
    if (!canSign) return explainReadonly();
    setBusy(true);
    try {
      await setRelayBlocked(url, on);
      feedback.sent();
      toast(on ? t("使わないリレーに入れました") : t("使わないリレーから外しました"));
      if (on) setInput("");
    } catch (e) {
      feedback.error();
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    setError(null);
    if (!isRelayUrl(input)) return setError(t("wss:// から始まる URL を入力してください"));
    const url = norm(input);
    if (urls.includes(url)) return setError(t("もう入っています"));
    void change(url, true);
  };

  return (
    <Card
      title={t("使わないリレー（{n} / {max}）", { n: urls.length, max: MAX_BLOCKED })}
      footer={t("ここに入れたリレーには、これから新しくつなぎません（人のリレー一覧に書いてあっても）。")}
      more={t("ほかのクライアントでも使えるよう、一覧（NIP-51 の kind 10006）として公開します。いまつながっているリレーは、開き直すと外れます。このアプリのリレーに入っていれば、そこからも外します。")}
    >
      {urls.length === 0 ? <Row label={t("まだ入っていません")} tone="sub" /> : null}
      {urls.map((url) => (
        <RelayRow key={url} url={url} connected={isConnected(url)} onRemove={canSign ? () => void change(url, false) : undefined} />
      ))}
      <Block>
        <TextField
          value={input}
          onChangeText={setInput}
          placeholder="wss://relay.example"
          accessibilityLabel={t("使わないリレーの URL")}
          keyboardType="url"
          returnKeyType="done"
          onSubmitEditing={add}
        />
        {error ? <Footnote tone="hot">{error}</Footnote> : null}
        <View className="flex-row">
          <Button icon="plus" variant="accent" label={busy ? t("公開しています…") : t("使わないリレーに入れる")} disabled={busy} onPress={canSign ? add : explainReadonly} />
        </View>
      </Block>
    </Card>
  );
}
