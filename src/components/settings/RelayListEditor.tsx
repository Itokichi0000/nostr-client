import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useState } from "react";
import { View } from "react-native";

import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import type { RelayMarker } from "@/nostr/actions";
import { Button } from "../Button";
import { TextField } from "../TextField";
import { isRelayUrl, Note, RelayRow, useIsConnected } from "./parts";

export type EditableRelay = { url: string; marker: RelayMarker };

const NEXT: Record<RelayMarker, RelayMarker> = { both: "read", read: "write", write: "both" };
const LABEL: Record<RelayMarker, string> = { both: "read+write", read: "read", write: "write" };

/**
 * 公開イベントになっているリレー一覧（NIP-65 / kind 10050）の編集。
 * 手元で直してから「公開」を押すと、署名して送る
 */
export function RelayListEditor({
  initial,
  withMarkers,
  canSign,
  onPublish,
}: {
  initial: EditableRelay[];
  withMarkers: boolean;
  canSign: boolean;
  onPublish: (relays: EditableRelay[]) => Promise<void>;
}) {
  const isConnected = useIsConnected();
  // 編集していないあいだはリレーから届いた一覧をそのまま見せる
  const [edited, setEdited] = useState<EditableRelay[] | null>(null);
  const draft = edited ?? initial;
  const dirty = edited !== null;
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const change = (next: EditableRelay[]) => setEdited(next);

  const add = () => {
    setError(null);
    if (!isRelayUrl(input)) {
      setError("wss:// から始まる URL を入力してください");
      return;
    }
    const url = normalizeRelayUrl(input.trim());
    if (!draft.some((r) => r.url === url)) change([...draft, { url, marker: "both" }]);
    setInput("");
  };

  const send = async () => {
    setBusy(true);
    try {
      await onPublish(draft);
      setEdited(null);
      feedback.sent();
    } catch (e) {
      feedback.error();
      Alert.alert("公開できませんでした", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // 空の一覧を出すと、ほかのクライアントがどのリレーも使わなくなる。押しまちがいでないか確かめる
  const publish = () =>
    draft.length === 0
      ? Alert.alert("空の一覧を公開しますか？", "ほかのクライアントが、あなたの投稿・DM をどのリレーで探せばよいかわからなくなります。", [
          { text: "やめる", style: "cancel" },
          { text: "公開する", style: "destructive", onPress: send },
        ])
      : send();

  return (
    <View className="gap-[8px]">
      {draft.length === 0 ? <Note>リレーが登録されていません。</Note> : null}
      {draft.map((r, i) => (
        <RelayRow
          key={r.url}
          url={r.url}
          label={withMarkers ? LABEL[r.marker] : undefined}
          connected={isConnected(r.url)}
          onLabelPress={canSign && withMarkers ? () => change(draft.map((x, j) => (j === i ? { ...x, marker: NEXT[x.marker] } : x))) : undefined}
          onRemove={canSign ? () => change(draft.filter((_, j) => j !== i)) : undefined}
        />
      ))}
      {canSign ? (
        <>
          <TextField
            value={input}
            onChangeText={setInput}
            placeholder="wss://relay.example"
            accessibilityLabel="追加するリレーの URL"
            keyboardType="url"
            returnKeyType="done"
            onSubmitEditing={add}
          />
          {error ? <Note tone="hot">{error}</Note> : null}
          <View className="flex-row flex-wrap gap-[6px]">
            <Button label="＋ 追加" onPress={add} />
            <Button label={busy ? "公開中…" : "署名して公開"} variant="accent" disabled={!dirty || busy} onPress={publish} />
            {dirty ? <Button label="元に戻す" disabled={busy} onPress={() => setEdited(null)} /> : null}
          </View>
        </>
      ) : (
        <Note>編集には署名方式でのログインが必要です。</Note>
      )}
    </View>
  );
}
