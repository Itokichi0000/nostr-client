// 設定 → リレーとサーバーのまとまり：リレー（このアプリがつなぐもの）・自分のリレー一覧（NIP-65）・
// DM を受け取るリレー（kind 10050）・画像と動画のアップロード（Blossom）
import { NDKKind, NDKRelayList, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent } from "@nostr-dev-kit/react";
import { useMemo, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
// Amethyst・リスト：Blossom サーバーの一覧
import { BlossomListSettings } from "@/components/settings/ListSyncSettings";
import { Block, Card, ChoiceRow, Footnote, isRelayUrl, RelayRow, Row, SwitchRow, useIsConnected } from "@/components/settings/parts";
import { RelayListEditor, type EditableRelay } from "@/components/settings/RelayListEditor";
import { RelayPresetsCard } from "@/components/settings/RelayPresets";
import { TextField } from "@/components/TextField";
import { DEV_RELAY_URL, RECOMMENDED_DM_RELAYS } from "@/config/relays";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { stripTrailingSlashes } from "@/lib/urlParts";
import { publishDmRelayList, publishRelayList } from "@/nostr/actions";
import { useAccount, useSignerMode } from "@/nostr/account";
import { rememberOwnInbox } from "@/nostr/dm/store";
import { reviveRelays } from "@/nostr/relayHealth";
import { useVerified } from "@/nostr/useVerified";
import { useActiveRelays } from "@/nostr/userRelays";

/** 画像・動画を置く Blossom サーバー。入力を確定したときだけ保存する */
function MediaServerField() {
  const server = usePrefs((s) => s.mediaServer);
  const setServer = usePrefs((s) => s.setMediaServer);
  const [text, setText] = useState(server);
  const save = () => {
    const url = stripTrailingSlashes(text.trim());
    // 画像の置き場所は https だけ（http だと、アップロードの署名と画像が途中で読まれる）
    const full = /^https:\/\//.test(url) ? url : `https://${url.replace(/^http:\/\//, "")}`;
    if (!/^https:\/\/[^\s/]+/.test(full)) return setText(server);
    setServer(full);
    setText(full);
    feedback.tap();
  };
  return (
    <TextField
      value={text}
      onChangeText={setText}
      onSubmitEditing={save}
      onBlur={save}
      placeholder="https://blossom.primal.net"
      keyboardType="url"
      returnKeyType="done"
      accessibilityLabel={t("Blossom サーバーの URL")}
    />
  );
}

/** リレー：このアプリがつなぐリレー（足す・外す・つなぎ直す・初期値に戻す）・おすすめの組・NIP-65 の一覧も使う */
export function RelaysSection() {
  const prefs = usePrefs();
  const isConnected = useIsConnected();
  const activeRelays = useActiveRelays();
  const [newRelay, setNewRelay] = useState("");
  const [relayError, setRelayError] = useState<string | null>(null);
  // 起動時のモード（切り替えは再起動後に反映）
  const [bootMode] = useState(prefs.relayMode);

  // NIP-65 の一覧から足したリレー（このアプリのリレーにないもの）
  const nip65Extra = useMemo(() => {
    const app = new Set(
      prefs.relays.map((u) => {
        try {
          return normalizeRelayUrl(u);
        } catch {
          return u;
        }
      }),
    );
    return activeRelays.urls.filter((u) => !app.has(u));
  }, [activeRelays.urls, prefs.relays]);

  const addRelay = () => {
    setRelayError(null);
    if (!isRelayUrl(newRelay)) {
      setRelayError(t("wss:// から始まる URL を入力してください"));
      return;
    }
    const url = normalizeRelayUrl(newRelay.trim());
    // 接続のつけ外しは Services（applyRelays）がする
    prefs.addRelay(url);
    setNewRelay("");
  };

  const removeRelay = (url: string) => {
    prefs.removeRelay(url);
  };

  // 35. リレーを初期値に戻す（いま並んでいるものが消えるので確かめる）
  const resetRelays = () =>
    Alert.alert(t("リレーを初期値に戻しますか？"), t("足したリレーは一覧から外れます（NIP-65 の一覧は変わりません）。"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("初期値に戻す"),
        onPress: () => {
          prefs.resetRelays();
          setRelayError(null);
          feedback.tap();
          toast(t("リレーを初期値に戻しました"));
        },
      },
    ]);

  return (
    <>
      {/* 開発リレー（このパソコンのテスト用リレー）への切り替えは、開発のときだけ出す。配ったアプリで押すと、
          次に開いたときからどこにもつながらず、わけもわからなくなる（もう開発リレーにしている人には、戻せるように出す） */}
      {__DEV__ || bootMode === "dev" || prefs.relayMode === "dev" ? (
      <Card title={t("つなぎ方")} footer={prefs.relayMode !== bootMode ? <Footnote tone="hot">{t("切り替えはアプリの再起動後に反映されます。")}</Footnote> : undefined}>
        <ChoiceRow
          label={t("つなぐリレー")}
          title={t("リレーのつなぎ方")}
          options={[
            { id: "public" as const, label: t("公開リレー") },
            { id: "dev" as const, label: t("開発リレー"), desc: t("テスト用リレーにだけつなぎます（公開リレーには投稿しません）") },
          ]}
          value={prefs.relayMode}
          onChange={(m) => prefs.setRelayMode(m)}
        />
      </Card>
      ) : null}
      {bootMode === "dev" ? (
        <Card title={t("開発リレー")}>
          <RelayRow url={DEV_RELAY_URL} connected={isConnected(DEV_RELAY_URL)} />
        </Card>
      ) : (
        <>
          <Card
            title={t("いつもつなぐリレー")}
            footer={t("切れたリレーは、自動でも間をあけながらつなぎ直します（アプリに戻ったとき・通信が戻ったときはすぐに）。")}
            more={t("初期値は nostter と同じです（nos.lol・relay.damus.io と、日本語圏の relay-jp.nostr.wirednet.jp・yabu.me・r.kojira.io・nrelay-jp.c-stellar.net）。フォローしている人の書き込みリレーからも読み込みます。")}
          >
            {prefs.relays.map((url) => (
              <RelayRow key={url} url={url} connected={isConnected(url)} onRemove={() => removeRelay(url)} />
            ))}
            <Block>
              <View className="flex-row items-center gap-[8px]">
                <View className="min-w-0 flex-1">
                  <TextField
                    value={newRelay}
                    onChangeText={setNewRelay}
                    placeholder="wss://relay.example"
                    accessibilityLabel={t("追加するリレーの URL")}
                    keyboardType="url"
                    returnKeyType="done"
                    onSubmitEditing={addRelay}
                  />
                </View>
                <Button label={t("＋ 追加")} variant="accent" onPress={addRelay} />
              </View>
              {relayError ? <Footnote tone="hot">{relayError}</Footnote> : null}
            </Block>
            <Row
              icon="repost"
              label={t("つなぎ直す")}
              hint={t("切れているリレーに、いますぐつなぎ直します")}
              chevron={false}
              onPress={() => {
                reviveRelays(true);
                toast(t("切れているリレーにつなぎ直しています…"));
              }}
            />
            <Row icon="corner-left" label={t("初期値に戻す")} chevron={false} onPress={resetRelays} />
          </Card>
          {/* おすすめの組（日本向け・世界向けなど）を 1 回で選ぶ */}
          <RelayPresetsCard />
          <Card
            title={t("自分のリレー一覧（NIP-65）")}
            footer={nip65Extra.length > 0 ? t("上の一覧にないものも {n} 個つないでいます。編集は「自分のリレー一覧」で。", { n: nip65Extra.length }) : undefined}
          >
            <SwitchRow label={t("自分のリレー一覧（NIP-65）も使う")} hint={t("公開した一覧のリレーにもつなぎます")} value={prefs.useNip65Relays} onChange={prefs.setUseNip65Relays} />
            {nip65Extra.map((url) => (
              <RelayRow key={url} url={url} connected={isConnected(url)} />
            ))}
          </Card>
        </>
      )}
    </>
  );
}

/** 自分のリレー一覧（NIP-65） */
export function Nip65Section() {
  const me = useAccount((s) => s.pubkey);
  const mode = useSignerMode();
  const canSign = mode !== "readonly";
  // 編集の土台にするので、署名を確かめたものだけを使う（偽の一覧を土台に、自分の署名で公開しない）
  const relayListEvent = useVerified(useNDKSessionEvent(NDKKind.RelayList), me);

  const nip65: EditableRelay[] = useMemo(() => {
    if (!relayListEvent) return [];
    const list = NDKRelayList.from(relayListEvent);
    const read = new Set(list.readRelayUrls.map(normalizeRelayUrl));
    const write = new Set(list.writeRelayUrls.map(normalizeRelayUrl));
    list.bothRelayUrls.map(normalizeRelayUrl).forEach((u) => {
      read.add(u);
      write.add(u);
    });
    return [...new Set([...read, ...write])].map((url) => ({
      url,
      marker: read.has(url) && write.has(url) ? "both" : read.has(url) ? "read" : "write",
    }));
  }, [relayListEvent]);

  return (
    <Card
      title={t("自分のリレー一覧（NIP-65）")}
      footer={t("札（read+write）を押すと、read / write を切り替えられます。")}
      more={t("あなたの投稿を読む・書くリレーの一覧です。ほかのクライアントも、この一覧を見てあなたの投稿を探します。")}
    >
      <RelayListEditor initial={nip65} withMarkers canSign={canSign} onPublish={(list) => publishRelayList(list, relayListEvent?.created_at)} />
    </Card>
  );
}

/** DM を受け取るリレー（kind 10050） */
export function DmRelaysSection() {
  const prefs = usePrefs();
  const me = useAccount((s) => s.pubkey);
  const mode = useSignerMode();
  const canSign = mode !== "readonly";
  // 編集の土台にするので、署名を確かめたものだけを使う（偽の一覧を土台に、自分の署名で公開しない）
  const dmRelayEvent = useVerified(useNDKSessionEvent(NDKKind.DirectMessageReceiveRelayList), me);

  const dmRelays: EditableRelay[] = useMemo(
    () =>
      (dmRelayEvent?.tags ?? [])
        .filter((t) => t[0] === "relay" && t[1])
        .map((t) => ({ url: normalizeRelayUrl(t[1]), marker: "both" as const })),
    [dmRelayEvent],
  );

  return (
    <Card
      title={t("DM を受け取るリレー（kind 10050）")}
      footer={t("相手はこのリレーに DM を送ります。2〜3 個がおすすめです。")}
      more={t("おすすめは auth.nostr1.com（認証した本人にだけ DM を渡す）・relay.0xchat.com（DM のアプリ 0xchat のリレー）・nos.lol（大きくて安定したリレー）です。")}
    >
      <RelayListEditor
        initial={dmRelays}
        suggestions={prefs.relayMode === "dev" ? [DEV_RELAY_URL] : RECOMMENDED_DM_RELAYS}
        withMarkers={false}
        canSign={canSign}
        onPublish={async (list) => {
          const urls = list.map((r) => r.url);
          await publishDmRelayList(urls, dmRelayEvent?.created_at);
          // 公開した一覧から、すぐ DM を読みはじめる（リレーに届くのを待たない）
          if (me) rememberOwnInbox(me, urls);
        }}
      />
    </Card>
  );
}

/** 画像・動画のアップロード（Blossom） */
export function UploadSection() {
  return (
    <>
      <Card title={t("アップロード先")} footer={t("アップロードしたものは誰でも見られます。写真は書き出し直すので、撮影場所などの情報は付きません。")} more={t("投稿画面の画像ボタンで選んだ写真・動画を、このサーバー（Blossom）に置いて、URL を本文に入れます。")}>
        <Block>
          <MediaServerField />
        </Block>
      </Card>
      <BlossomListSettings />
    </>
  );
}
