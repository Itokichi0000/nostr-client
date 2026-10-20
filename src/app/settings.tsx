import { NDKKind, NDKRelayList, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useNDKSessionLogout, useProfileValue } from "@nostr-dev-kit/react";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { PersonRow } from "@/components/PersonRow";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { isRelayUrl, Note, RelayRow, Section, useIsConnected } from "@/components/settings/parts";
import { RelayListEditor, type EditableRelay } from "@/components/settings/RelayListEditor";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { NOTIFY_SERVER_URL } from "@/config/notify";
import { DEV_RELAY_URL } from "@/config/relays";
import { useConnectedRelays } from "@/hooks/useRelayCount";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber, npubOf } from "@/lib/format";
import { NOTIFY_TYPES, usePrefs, type NotifyType } from "@/lib/prefs";
import { publishDmRelayList, publishRelayList } from "@/nostr/actions";
import { SIGNER_LABEL, useAccount, useAccounts, useSignerMode, useSwitchAccount, type SignerMode } from "@/nostr/account";
import { NDKBiometricKeySigner } from "@/nostr/biometricSigner";
import { forgetDms } from "@/nostr/dm/store";
import { useActiveRelays } from "@/nostr/userRelays";
import { pushConfigured, unregisterPush } from "@/nostr/push";
import { connectWallet, disconnectWallet, loadWallet, useWallet } from "@/nostr/wallet";
import { THEME_ORDER, THEMES } from "@/theme/themes";
import { goBack } from "@/lib/nav";

const ZAP_AMOUNTS = [21, 100, 210, 1000, 2100];

function runtimeLabel(): string {
  if (Platform.OS === "web") return "web（見た目の確認用）";
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return "Expo Go";
  return __DEV__ ? "開発ビルド（Mac の Metro に接続中）" : "単体ビルド（Mac なしで動く）";
}

/** いま動いているビルドの情報（不具合の報告用） */
function BootLog() {
  const relayMode = usePrefs((s) => s.relayMode);
  const connected = useConnectedRelays().length;
  const config = Constants.expoConfig;
  const rows: [string, string][] = [
    ["app", `${config?.name ?? "?"} ${config?.version ?? "?"}`],
    ["expo sdk", config?.sdkVersion ?? "?"],
    ["os", `${Platform.OS} ${Platform.Version}`],
    ["runtime", runtimeLabel()],
    ["relays", `${relayMode === "dev" ? "開発リレー" : "公開リレー"} · ${connected} 接続中`],
  ];
  return (
    <View className="border-2 border-line bg-bg-lo px-[10px] py-[6px]">
      {rows.map(([k, v]) => (
        <View key={k} className="flex-row gap-[10px] py-[3px]">
          <Txt tone="dim" className="w-[70px] text-[11px]">
            {k}
          </Txt>
          <Txt className="flex-1 text-[11px]" selectable>
            {v}
          </Txt>
        </View>
      ))}
    </View>
  );
}

const NOTIFY_LABEL: Record<NotifyType, string> = {
  reaction: "いいね",
  reply: "返信",
  mention: "メンション",
  repost: "リポスト",
  zap: "Zap",
  dm: "DM",
};

function OnOff({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <View className="flex-row items-center justify-between">
      <Txt className="text-[13px]">{label}</Txt>
      <View className="flex-row gap-[6px]">
        <Button label="ON" size="sm" variant={value ? "selected" : "outline"} onPress={() => onChange(true)} />
        <Button label="OFF" size="sm" variant={value ? "outline" : "selected"} onPress={() => onChange(false)} />
      </View>
    </View>
  );
}

/** 画像・動画を置く Blossom サーバー。入力を確定したときだけ保存する */
function MediaServerField() {
  const server = usePrefs((s) => s.mediaServer);
  const setServer = usePrefs((s) => s.setMediaServer);
  const [text, setText] = useState(server);
  const save = () => {
    const url = text.trim().replace(/\/+$/, "");
    const full = /^https?:\/\//.test(url) ? url : `https://${url}`;
    if (!/^https?:\/\/[^\s/]+/.test(full)) return setText(server);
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
      accessibilityLabel="Blossom サーバーの URL"
    />
  );
}

function MutedUser({ pubkey, onUnmute }: { pubkey: string; onUnmute: () => void }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="flex-row items-center gap-[8px]">
      <Txt className="flex-1 text-[13px]" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      <Pressable accessibilityRole="button" accessibilityLabel="ミュートを解除" hitSlop={10} onPress={onUnmute}>
        <Txt tone="dim">×</Txt>
      </Pressable>
    </View>
  );
}

export default function SettingsScreen() {
  const prefs = usePrefs();
  const me = useAccount((s) => s.pubkey);
  const switchAccount = useSwitchAccount();
  const accounts = useAccounts();
  const mode = useSignerMode();
  const canSign = mode !== "readonly";
  const logout = useNDKSessionLogout();
  const isConnected = useIsConnected();
  const activeRelays = useActiveRelays();
  const relayListEvent = useNDKSessionEvent(NDKKind.RelayList);
  const dmRelayEvent = useNDKSessionEvent(NDKKind.DirectMessageReceiveRelayList);
  const wallet = useWallet();
  const [newRelay, setNewRelay] = useState("");
  const [relayError, setRelayError] = useState<string | null>(null);
  const [nwc, setNwc] = useState("");
  const [word, setWord] = useState("");
  // 起動時のモード（切り替えは再起動後に反映）
  const [bootMode] = useState(prefs.relayMode);

  useEffect(() => {
    loadWallet();
  }, []);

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

  const dmRelays: EditableRelay[] = useMemo(
    () =>
      (dmRelayEvent?.tags ?? [])
        .filter((t) => t[0] === "relay" && t[1])
        .map((t) => ({ url: normalizeRelayUrl(t[1]), marker: "both" as const })),
    [dmRelayEvent],
  );

  const addRelay = () => {
    setRelayError(null);
    if (!isRelayUrl(newRelay)) {
      setRelayError("wss:// から始まる URL を入力してください");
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

  const doConnectWallet = async () => {
    try {
      await connectWallet(nwc);
      setNwc("");
      feedback.sent();
    } catch (e) {
      feedback.error();
      Alert.alert("ウォレットにつながりませんでした", e instanceof Error ? e.message : String(e));
    }
  };

  /** 使っていないアカウントをログアウトする */
  const removeAccount = (pubkey: string, accountMode: SignerMode) =>
    Alert.alert("このアカウントをログアウトしますか？", accountMode === "local" ? "Keychain に保存した秘密鍵も消します。" : undefined, [
      { text: "やめる", style: "cancel" },
      {
        text: "ログアウト",
        style: "destructive",
        onPress: async () => {
          forgetDms(pubkey);
          if (accountMode === "local") await NDKBiometricKeySigner.forget(pubkey);
          logout(pubkey);
        },
      },
    ]);

  const doLogout = () =>
    Alert.alert(
      "ログアウトしますか？",
      mode === "local" ? "Keychain に保存した秘密鍵と、この端末の DM の記録も消します。" : "この端末の DM の記録も消します。",
      [
        { text: "やめる", style: "cancel" },
        {
          text: "ログアウト",
          style: "destructive",
          onPress: async () => {
            if (!me) return;
            await unregisterPush();
            forgetDms(me);
            if (mode === "local") await NDKBiometricKeySigner.forget(me);
            logout(me);
            // ほかのアカウントがあればそちらへ。なければログイン画面（Stack.Protected が切り替える）
            switchAccount(accounts.find((a) => a.pubkey !== me)?.pubkey ?? null);
          },
        },
      ],
    );

  return (
    <ScreenFrame>
      <PathBar path={["me.usr", "settings.cfg"]} back="Me" />
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Window title="settings.cfg" onClose={goBack} status="■ config">
          <ScrollView keyboardShouldPersistTaps="handled">
            <Section no="01" title="テーマ">
              <View className="flex-row flex-wrap gap-[6px]">
                {THEME_ORDER.map((id) => {
                  const t = THEMES[id];
                  const selected = prefs.themeId === id;
                  return (
                    <Pressable
                      key={id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      onPress={() => prefs.setTheme(id)}
                      className={`w-[48%] flex-row items-center gap-[8px] border-2 px-[8px] py-[8px] ${selected ? "border-encre bg-encre" : "border-line"}`}
                    >
                      <View className="flex-row">
                        {(["papier", "braise", "encre", "creme"] as const).map((k) => (
                          <View key={k} style={{ width: 10, height: 18, backgroundColor: t.colors[k] }} />
                        ))}
                      </View>
                      <Txt tone={selected ? "papier" : "creme"} className="text-[12px]" numberOfLines={1}>
                        {t.label}
                      </Txt>
                    </Pressable>
                  );
                })}
              </View>
            </Section>

            <Section no="02" title="表示と音">
              <OnOff label="ブラウン管効果" value={prefs.crt} onChange={prefs.setCrt} />
              <OnOff label="本文を読みやすい書体に" value={prefs.readableFont} onChange={prefs.setReadableFont} />
              <OnOff label="効果音" value={prefs.sound} onChange={prefs.setSound} />
              <OnOff label="iOS 標準の画面切り替え" value={prefs.nativeTransitions} onChange={prefs.setNativeTransitions} />
              <OnOff label="リンクのプレビュー" value={prefs.linkPreviews} onChange={prefs.setLinkPreviews} />
              <OnOff label="フォローの TL に返信も出す" value={prefs.showReplies} onChange={prefs.setShowReplies} />
              <Note>
                本文を読みやすい書体にすると、投稿・自己紹介・DM の文だけ端末の標準の書体（ヒラギノ）で表示します（見出しやメニューはドットのまま）。ブラウン管効果は画面の縁の暗さと走査線。効果音はマナーモード中は鳴りません。iOS 標準の画面切り替えをオンにすると、画面が横にすべって開き、左端からのスワイプで戻れます（オフはコマ送り）。リンクのプレビューは、本文にリンクだけがある投稿で、そのページの題名と画像を取りに行きます（相手のサイトに接続します）。返信を出さないと、フォロー・リストのフィードにほかの人あての返信が出なくなります。
              </Note>
            </Section>

            <Section no="03" title="アカウント">
              <Txt className="text-[12px]" selectable numberOfLines={1} ellipsizeMode="middle">
                {me ? npubOf(me) : "-"}
              </Txt>
              <Note>
                {mode === "remote"
                  ? "リモート署名でログイン中です。署名・DM の復号は署名アプリに依頼します。"
                  : mode === "local"
                    ? "アプリ内保存でログイン中です。署名のたびに Face ID で確認します。"
                    : "読み取り専用でログイン中です。投稿・DM・Zap はできません。"}
                {` [${SIGNER_LABEL[mode]}]`}
              </Note>
              <View className="flex-row flex-wrap gap-[6px]">
                <Button label="ログアウト" onPress={doLogout} />
                <Button icon="plus" label="アカウントを追加" onPress={() => router.push("/account-add")} />
              </View>
              {accounts.length > 1 ? (
                <View className="border-2 border-line">
                  {accounts.map((a) => (
                    <PersonRow
                      key={a.pubkey}
                      pubkey={a.pubkey}
                      sub={
                        <Txt tone="dim" className="text-[11px]">
                          [{SIGNER_LABEL[a.mode]}]
                        </Txt>
                      }
                      right={
                        a.pubkey === me ? (
                          <Txt tone="braise" className="text-[12px]">
                            ● 使用中
                          </Txt>
                        ) : (
                          <View className="flex-row gap-[6px]">
                            <Button size="sm" icon="switch" label="切替" onPress={() => switchAccount(a.pubkey)} />
                            <Button
                              size="sm"
                              icon="close"
                              label=""
                              accessibilityLabel="このアカウントをログアウト"
                              onPress={() => removeAccount(a.pubkey, a.mode)}
                            />
                          </View>
                        )
                      }
                    />
                  ))}
                </View>
              ) : null}
              <Note>アカウントを足すと、ここと Me の画面から切り替えられます。通知とプッシュ通知は、使っているアカウントのものが届きます。</Note>
            </Section>

            <Section no="04" title="リレー（このアプリ）">
              <View className="flex-row gap-[6px]">
                <Button
                  label="公開リレー"
                  variant={prefs.relayMode === "public" ? "selected" : "outline"}
                  onPress={() => prefs.setRelayMode("public")}
                />
                <Button
                  label="開発リレー"
                  variant={prefs.relayMode === "dev" ? "selected" : "outline"}
                  onPress={() => prefs.setRelayMode("dev")}
                />
              </View>
              {prefs.relayMode !== bootMode ? <Note tone="braise">切り替えはアプリの再起動後に反映されます。</Note> : null}
              {bootMode === "dev" ? (
                <>
                  <RelayRow url={DEV_RELAY_URL} connected={isConnected(DEV_RELAY_URL)} />
                  <Note>開発モードではこのテスト用リレーにだけ接続します（公開リレーには投稿しません）。</Note>
                </>
              ) : (
                <>
                  <OnOff label="自分のリレー一覧（NIP-65）を優先" value={prefs.useNip65Relays} onChange={prefs.setUseNip65Relays} />
                  {activeRelays.source === "nip65" ? (
                    <>
                      <Note>自分のリレー一覧（NIP-65）の {activeRelays.urls.length} 個を使っています。編集は下の「自分のリレー一覧」で。</Note>
                      {activeRelays.urls.map((url) => (
                        <RelayRow key={url} url={url} connected={isConnected(url)} />
                      ))}
                      <Note>自分のリレー一覧がないとき（または上をオフにしたとき）は、次のリレーを使います。</Note>
                    </>
                  ) : null}
                  {prefs.relays.map((url) => (
                    <RelayRow key={url} url={url} connected={isConnected(url)} onRemove={() => removeRelay(url)} />
                  ))}
                  <TextField
                    value={newRelay}
                    onChangeText={setNewRelay}
                    placeholder="wss://relay.example_"
                    accessibilityLabel="追加するリレーの URL"
                    keyboardType="url"
                    returnKeyType="done"
                    onSubmitEditing={addRelay}
                  />
                  {relayError ? <Note tone="braise">{relayError}</Note> : null}
                  <View className="flex-row gap-[6px]">
                    <Button label="＋ 追加" variant="accent" onPress={addRelay} />
                    <Button label="初期値に戻す" onPress={prefs.resetRelays} />
                  </View>
                  <Note>
                    初期値は nostter と同じです（nos.lol・relay.damus.io と、日本語圏の relay-jp.nostr.wirednet.jp・yabu.me・r.kojira.io・nrelay-jp.c-stellar.net）。nostter と同じく、自分のリレー一覧（NIP-65）を公開していればそちらを使います。フォローしている人の書き込みリレーからも読み込みます。
                  </Note>
                </>
              )}
            </Section>

            <Section no="05" title="自分のリレー一覧（NIP-65）">
              <RelayListEditor initial={nip65} withMarkers canSign={canSign} onPublish={publishRelayList} />
              <Note>[read+write] を押すと read / write を切り替えられます。</Note>
            </Section>

            <Section no="06" title="DM を受け取るリレー（kind 10050）">
              <RelayListEditor
                initial={dmRelays}
                withMarkers={false}
                canSign={canSign}
                onPublish={(list) => publishDmRelayList(list.map((r) => r.url))}
              />
              <Note>相手はこのリレーに DM を送ります。2〜3 個がおすすめです。</Note>
            </Section>

            <Section no="07" title="プッシュ通知">
              {NOTIFY_TYPES.map((t) => (
                <OnOff key={t} label={NOTIFY_LABEL[t]} value={prefs.notify[t]} onChange={(v) => prefs.setNotify(t, v)} />
              ))}
              <Note tone={pushConfigured() ? "dim" : "braise"}>
                {pushConfigured()
                  ? `通知サーバー：${NOTIFY_SERVER_URL}`
                  : "通知サーバーが未設定です（.env の EXPO_PUBLIC_NOTIFY_SERVER_URL）。アプリを開いている間の通知は Alerts で見られます。"}
              </Note>
            </Section>

            <Section no="08" title="ウォレット（NWC）">
              {wallet.status === "ready" ? (
                <>
                  <Txt className="text-[13px]">
                    ● {wallet.alias ?? "NWC wallet"}
                    {wallet.balance !== undefined ? `  ·  ${formatNumber(wallet.balance)} sats` : ""}
                  </Txt>
                  <View className="flex-row">
                    <Button label="接続を解除" onPress={() => disconnectWallet()} />
                  </View>
                </>
              ) : (
                <>
                  <TextField
                    value={nwc}
                    onChangeText={setNwc}
                    placeholder="nostr+walletconnect://…_"
                    accessibilityLabel="NWC 接続文字列"
                    secureTextEntry
                    returnKeyType="done"
                    onSubmitEditing={doConnectWallet}
                  />
                  {wallet.status === "error" ? <Note tone="braise">{wallet.error ?? "つながりませんでした"}</Note> : null}
                  <View className="flex-row">
                    <Button
                      label={wallet.status === "loading" ? "接続中…" : "つなぐ"}
                      variant="accent"
                      disabled={!nwc.trim() || wallet.status === "loading"}
                      onPress={doConnectWallet}
                    />
                  </View>
                </>
              )}
              <Note>接続文字列は iPhone の Keychain にだけ保存します。Alby Hub などの NWC 対応ウォレットで発行してください。</Note>
              <Txt className="pt-[4px] text-[13px]">既定の金額</Txt>
              <View className="flex-row flex-wrap gap-[6px]">
                {ZAP_AMOUNTS.map((a) => (
                  <Button
                    key={a}
                    label={`${formatNumber(a)}`}
                    size="sm"
                    icon="zap"
                    variant={prefs.zapAmount === a ? "selected" : "outline"}
                    accessibilityState={{ selected: prefs.zapAmount === a }}
                    onPress={() => prefs.setZapAmount(a)}
                  />
                ))}
              </View>
              <Note>Zap の画面で最初に選ばれる金額です。投稿の ⚡ を長押しすると、この金額をすぐ送ります。</Note>
            </Section>

            <Section no="09" title="画像・動画のアップロード（Blossom）">
              <MediaServerField />
              <Note>
                投稿作成の画像ボタンで選んだ写真・動画を、このサーバーに置いて URL を本文に入れます。アップロードしたものは誰でも見られます。写真は書き出し直すので、撮影場所などの情報は付きません。
              </Note>
            </Section>

            <Section no="10" title="ミュート">
              <TextField
                value={word}
                onChangeText={setWord}
                placeholder="隠したい言葉_"
                accessibilityLabel="ミュートする言葉"
                returnKeyType="done"
                onSubmitEditing={() => {
                  prefs.addMutedWord(word);
                  setWord("");
                }}
              />
              <View className="flex-row flex-wrap gap-[6px]">
                {prefs.mutedWords.map((w) => (
                  <Button key={w} label={`${w} ×`} size="sm" accessibilityHint="押すと外します" onPress={() => prefs.removeMutedWord(w)} />
                ))}
              </View>
              {prefs.mutedPubkeys.map((p) => (
                <MutedUser key={p} pubkey={p} onUnmute={() => prefs.toggleMutedPubkey(p)} />
              ))}
              <Note>言葉を含む投稿と、ミュートした人（投稿の長押し・ユーザー画面から）、NIP-51 のミュート一覧の人を隠します。</Note>
            </Section>

            <Section no="11" title="boot.log">
              <BootLog />
              <Note>不具合を伝えるときは、この欄のスクリーンショットを添えてください。</Note>
            </Section>
          </ScrollView>
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
