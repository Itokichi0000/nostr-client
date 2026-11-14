import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useMemo, useState } from "react";
import { View } from "react-native";

import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import type { RelayMarker } from "@/nostr/actions";
import { silentRelays } from "@/nostr/relayHealth";
import { Button } from "../Button";
import { TextField } from "../TextField";
import { Block, ButtonRow, Footnote, isRelayUrl, RelayRow, Row, useIsConnected } from "./parts";

export type EditableRelay = { url: string; marker: RelayMarker };

const NEXT: Record<RelayMarker, RelayMarker> = { both: "read", read: "write", write: "both" };
const LABEL: Record<RelayMarker, string> = { both: "read+write", read: "read", write: "write" };

/**
 * 公開イベントになっているリレー一覧（NIP-65 / kind 10050 / kind 10007）の編集。
 * 手元で直してから「公開」を押すと、署名して送る。設定のカード（Card）の中に置く（行を並べるだけで、外の枠は持たない）
 */
export function RelayListEditor({
  initial,
  withMarkers,
  canSign,
  onPublish,
  suggestions,
  suggestedText,
}: {
  initial: EditableRelay[];
  withMarkers: boolean;
  canSign: boolean;
  onPublish: (relays: EditableRelay[]) => Promise<void>;
  /**
   * おすすめのリレー。まだ一覧を公開していない（initial が空）ときは、これを入れた形で始める（「署名して公開」で出せる）。
   * 一覧があるときは、入っていないおすすめを足すボタンを出す
   */
  suggestions?: string[];
  /** おすすめを入れた形で始めたときに出す文（初めは DM 用リレーの文） */
  suggestedText?: string;
}) {
  const isConnected = useIsConnected();
  // 編集していないあいだはリレーから届いた一覧をそのまま見せる
  const [edited, setEdited] = useState<EditableRelay[] | null>(null);
  const suggested = initial.length === 0 && !!suggestions?.length;
  const draft = edited ?? (suggested ? suggestions!.map((url) => ({ url: normalizeRelayUrl(url), marker: "both" as const })) : initial);
  const dirty = edited !== null || suggested;
  const missing = (suggestions ?? []).map(normalizeRelayUrl).filter((u) => !draft.some((r) => r.url === u));
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const change = (next: EditableRelay[]) => setEdited(next);
  // 端末に覚えたつながり方から
  const silent = useMemo(() => silentRelays(initial.map((r) => r.url)), [initial]);

  const add = () => {
    setError(null);
    if (!isRelayUrl(input)) {
      setError(t("wss:// から始まる URL を入力してください"));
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
      Alert.alert(t("公開できませんでした"), e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // 空の一覧を出すと、ほかのクライアントがどのリレーも使わなくなる。押しまちがいでないか確かめる
  const publish = () =>
    draft.length === 0
      ? Alert.alert(t("空の一覧を公開しますか？"), t("ほかのクライアントが、あなたの投稿・DM をどのリレーで探せばよいかわからなくなります。"), [
          { text: t("やめる"), style: "cancel" },
          { text: t("公開する"), style: "destructive", onPress: send },
        ])
      : send();

  return (
    <>
      {suggested && edited === null ? (
        <Block className="bg-soft">
          <Footnote tone="accent">{suggestedText ?? t("まだ公開していません。おすすめのリレーを入れてあります。「署名して公開」を押すと、相手がここへ DM を送れるようになります。")}</Footnote>
        </Block>
      ) : null}
      {silent.length > 0 && edited === null ? (
        // 1 週間つながっていないリレー（なくなったリレーが残っていると、そこへ送られたものが届かない）
        <Block>
          <Footnote tone="hot">
            {t("{relays} に 1 週間つながっていません。", { relays: silent.map((u) => u.replace(/^wss?:\/\//, "").replace(/\/$/, "")).join(t("、")) })}
            {canSign ? t("なくなったリレーなら、外して公開し直すと、相手から届きやすくなります。") : ""}
          </Footnote>
        </Block>
      ) : null}
      {draft.length === 0 ? <Row label={t("リレーが登録されていません")} tone="sub" /> : null}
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
        <Block>
          <View className="flex-row items-center gap-[8px]">
            <View className="min-w-0 flex-1">
              <TextField
                value={input}
                onChangeText={setInput}
                placeholder="wss://relay.example"
                accessibilityLabel={t("追加するリレーの URL")}
                keyboardType="url"
                returnKeyType="done"
                onSubmitEditing={add}
              />
            </View>
            <Button label={t("＋ 追加")} variant="accent" onPress={add} />
          </View>
          {error ? <Footnote tone="hot">{error}</Footnote> : null}
          <ButtonRow>
            <Button label={busy ? t("公開中…") : t("署名して公開")} variant="primary" disabled={!dirty || busy} onPress={publish} />
            {missing.length > 0 ? <Button label={t("おすすめを入れる")} onPress={() => change([...draft, ...missing.map((url) => ({ url, marker: "both" as const }))])} /> : null}
            {edited !== null ? <Button label={t("元に戻す")} disabled={busy} onPress={() => setEdited(null)} /> : null}
          </ButtonRow>
        </Block>
      ) : (
        <Block>
          <Footnote>{t("編集には署名方式でのログインが必要です。")}</Footnote>
        </Block>
      )}
    </>
  );
}
