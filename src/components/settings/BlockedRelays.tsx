// 設定 → 使わないリレー（NIP-51 kind 10006）。ここに入れたリレーには、これから新しくつながない
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { feedback } from "@/lib/feedback";
import { useAccount, useCanSign } from "@/nostr/account";
import { MAX_BLOCKED, norm, setRelayBlocked, syncBlockedRelays, useBlockedRelays } from "@/nostr/blockedRelays";
import { Group, isRelayUrl, Note, RelayRow, useIsConnected } from "./parts";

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
      toast(on ? "使わないリレーに入れました" : "使わないリレーから外しました");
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
    if (!isRelayUrl(input)) return setError("wss:// から始まる URL を入力してください");
    const url = norm(input);
    if (urls.includes(url)) return setError("もう入っています");
    void change(url, true);
  };

  return (
    <Group title="使わないリレー（NIP-51）" icon="close">
      <Note>ここに入れたリレーには、これから新しくつなぎません（人のリレー一覧に書いてあっても）。ほかのクライアントでも使えるよう、一覧（kind 10006）として公開します。</Note>
      {urls.length === 0 ? <Note>まだ入っていません。</Note> : null}
      {urls.map((url) => (
        <RelayRow key={url} url={url} connected={isConnected(url)} onRemove={canSign ? () => void change(url, false) : undefined} />
      ))}
      <TextField
        value={input}
        onChangeText={setInput}
        placeholder="wss://relay.example"
        accessibilityLabel="使わないリレーの URL"
        keyboardType="url"
        returnKeyType="done"
        onSubmitEditing={add}
      />
      {error ? <Note tone="hot">{error}</Note> : null}
      <View className="flex-row flex-wrap gap-[6px]">
        <Button icon="plus" variant="accent" label={busy ? "公開しています…" : "使わないリレーに入れる"} disabled={busy} onPress={canSign ? add : explainReadonly} />
      </View>
      <Note>{`${urls.length} / ${MAX_BLOCKED} 個。いまつながっているリレーは、開き直すと外れます。このアプリのリレーに入っていれば、そこからも外します。`}</Note>
    </Group>
  );
}
