import { NDKKind, NDKRelayList, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useNDKSessionLogout, useProfileValue } from "@nostr-dev-kit/react";
import { appUpdateLabel, checkForAppUpdate } from "@/lib/appUpdates";
import { copySecret, SECRET_CLEAR_SEC } from "@/lib/secretClipboard";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { LookLink } from "@/components/settings/LookPickers";
import { useWide } from "@/hooks/useWide";
import { EmojiPicker } from "@/components/EmojiPicker";
import { Icon, type IconName } from "@/components/icons/Icon";
import { SwitchFace } from "@/components/motion";
import { SafetySettings } from "@/components/settings/SafetySettings";
import { ReactionGlyph } from "@/components/note/NoteRow";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { PersonRow } from "@/components/PersonRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Diagnostics } from "@/components/settings/Diagnostics";
import { CharacterSettings } from "@/components/settings/CharacterSettings";
import { PostingSettings } from "@/components/settings/PostingSettings";
import { Group, GroupTitle, isRelayUrl, Note, RelayRow, useIsConnected } from "@/components/settings/parts";
import { RelayListEditor, type EditableRelay } from "@/components/settings/RelayListEditor";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { NOTIFY_SERVER_URL } from "@/config/notify";
import { DEV_RELAY_URL, RECOMMENDED_DM_RELAYS } from "@/config/relays";
import { useConnectedRelays } from "@/hooks/useRelayCount";
import { scrollKeyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { isAndroid, signerAppName } from "@/lib/deviceWords";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber, npubOf } from "@/lib/format";
import { openUrl } from "@/lib/openUrl";
import { DEFAULT_LAYOUT, MAX_ALERT_WORDS, NOTIFY_TYPES, usePrefs, type HapticLevel, type NotifyType } from "@/lib/prefs";
import { publishDmRelayList, publishRelayList } from "@/nostr/actions";
import { SIGNER_LABEL, useAccount, useAccounts, useKeySigner, useSignerMode, useSwitchAccount, type SignerMode } from "@/nostr/account";
import { useVerified } from "@/nostr/useVerified";
import { rememberOwnInbox } from "@/nostr/dm/store";
import { useMuteUntil } from "@/nostr/mute";
import { untilText } from "@/components/SendTimePicker";
import { reviveRelays } from "@/nostr/relayHealth";
import { useActiveRelays } from "@/nostr/userRelays";
import { pushConfigured, unregisterPush } from "@/nostr/push";
import { connectWallet, disconnectWallet, loadWallet, useWallet } from "@/nostr/wallet";
// ワンタップでつなぐ・最近の出入り（Amethyst・お金）
import { WalletHistory, WalletPairButton } from "@/components/settings/WalletExtras";
import { useTheme } from "@/theme/ThemeProvider";
import { ACCENTS, THEME_MODES } from "@/theme/themes";
import { goBack } from "@/lib/nav";
import { PlazaSettingsGroup } from "@/components/plaza/OutfitSettings";
// Amethyst・アカウントと安全：プライバシーロック・使わないリレー（NIP-51 kind 10006）
import { PrivacySettings } from "@/components/privacy/PrivacySettings";
import { BlockedRelaysSettings } from "@/components/settings/BlockedRelays";
// Amethyst・リスト：ミュート一覧をそろえる・非公開のブックマーク・人のリスト・検索のリレー・Blossom サーバーの一覧
import { BlossomListSettings, ListsSettings, MuteSyncSettings, SearchRelaySettings } from "@/components/settings/ListSyncSettings";
import { forgetAccountData, forgetDeviceData } from "@/nostr/forgetAccount";
import { UnlockDeclinedError } from "@/nostr/keyUnlock";
// Amethyst・細かい動き（書く）：設定の中を探す・文字の大きさ・Zap の金額の並び
import { SettingsSearch } from "@/components/settings/SettingsSearch";
import { TextSizeChoice, ZapPresetEditor } from "@/components/settings/UxSettings";
import { useUxPrefs } from "@/lib/uxPrefs";
import { stripTrailingSlashes } from "@/lib/urlParts";

const isWeb = Platform.OS === "web";
/** ログアウトの確認で出す、秘密鍵の置き場所 */
const KEY_PLACE = isAndroid ? "端末に保存した" : "Keychain に保存した";

function runtimeLabel(): string {
  if (Platform.OS === "web") return "web（ブラウザ）";
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return "Expo Go";
  return __DEV__ ? "開発ビルド（Mac の Metro に接続中）" : "単体ビルド（Mac なしで動く）";
}

/** 新しい版（EAS Update）があるかを、いま確かめる */
function CheckUpdate() {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const result = await checkForAppUpdate();
    setBusy(false);
    if (result === "fetched") return; // 取り終えたら AppUpdates が「いま切り替える」の知らせを出す
    toast(result === "none" ? "いまの版が最新です" : "この入れ方のアプリは、ここからは更新できません（TestFlight の版だけ）");
  };
  return <Button size="sm" icon="arrow-up" label={busy ? "確かめています…" : "新しい版を確かめる"} disabled={busy} onPress={() => void run()} />;
}

/** いま動いているビルドの情報（不具合の報告用） */
function BootLog() {
  const relayMode = usePrefs((s) => s.relayMode);
  const connected = useConnectedRelays().length;
  const config = Constants.expoConfig;
  const rows: [string, string][] = [
    ["app", `${config?.name ?? "?"} ${config?.version ?? "?"}`],
    // 作ったときのコード（Mac アプリは desktop/build-web.mjs、iPhone は scripts/iphone.sh、EAS Build は app.config.js が入れる）。更新できたかをここで見分ける
    ["build", process.env.EXPO_PUBLIC_BUILD_ID ?? (config?.extra as { buildId?: string } | undefined)?.buildId ?? "—"],
    // ビルドし直さずに届いた更新（EAS Update）。npm run update で送ったものが入っているかを見分ける
    ["update", appUpdateLabel()],
    ["expo sdk", config?.sdkVersion ?? "?"],
    ["os", `${Platform.OS} ${Platform.Version}`],
    ["runtime", runtimeLabel()],
    ["relays", `${relayMode === "dev" ? "開発リレー" : "公開リレー"} · ${connected} 接続中`],
  ];
  return (
    <View className="rounded-[12px] bg-chip px-[12px] py-[8px]">
      {rows.map(([k, v]) => (
        <View key={k} className="flex-row gap-[10px] py-[3px]">
          <Txt tone="sub" className="w-[70px] text-[11px]">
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

/** オン・オフのスイッチ。hint は名前の下に出す 1 行の説明 */
function OnOff({ value, onChange, label, hint }: { value: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value }}
      onPress={() => {
        feedback.tap();
        onChange(!value);
      }}
      className="min-h-[36px] flex-row items-center justify-between gap-[12px]"
    >
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[15px]">{label}</Txt>
        {hint ? (
          <Txt tone="sub" className="text-[12px] leading-[17px]">
            {hint}
          </Txt>
        ) : null}
      </View>
      <SwitchFace on={value} />
    </Pressable>
  );
}

/** 触覚の強さ（iPhone・Android だけ。Web・Mac は触覚がない）。選ぶと、その強さで試しに震わせる */
const HAPTIC_CHOICES: { id: HapticLevel; label: string; hint: string }[] = [
  { id: "off", label: "オフ", hint: "震わせません（通知の振動は端末の設定に従います）" },
  { id: "gentle", label: "ひかえめ", hint: "いいね・長押し・送れたときだけ、そっと震えます" },
  { id: "normal", label: "ふつう", hint: "タブやスイッチの切り替えにも、軽い手ごたえを返します" },
  { id: "strong", label: "しっかり", hint: "どれも一段強く震えます" },
];

function HapticChoice() {
  const level = usePrefs((s) => s.haptics);
  const setLevel = usePrefs((s) => s.setHaptics);
  const current = HAPTIC_CHOICES.find((c) => c.id === level) ?? HAPTIC_CHOICES[2];
  return (
    <View className="gap-[6px]">
      <Txt className="text-[15px]">触覚</Txt>
      <View className="flex-row flex-wrap gap-[6px]">
        {HAPTIC_CHOICES.map((c) => (
          <Button
            key={c.id}
            size="sm"
            label={c.label}
            variant={level === c.id ? "selected" : "outline"}
            accessibilityRole="radio"
            accessibilityLabel={`触覚：${c.label}`}
            accessibilityState={{ checked: level === c.id }}
            aria-checked={level === c.id}
            onPress={() => {
              setLevel(c.id);
              feedback.preview();
            }}
          />
        ))}
      </View>
      <Txt tone="sub" className="text-[12px] leading-[17px]">
        {current.hint}
      </Txt>
    </View>
  );
}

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
      accessibilityLabel="Blossom サーバーの URL"
    />
  );
}

function MutedUser({ pubkey, onUnmute, what = "ミュート" }: { pubkey: string; onUnmute: () => void; what?: string }) {
  const profile = useProfileValue(pubkey);
  const until = useMuteUntil(pubkey);
  return (
    <View className="flex-row items-center gap-[8px]">
      <Txt className="flex-1 text-[13px]" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      {until ? (
        <Txt tone="sub" className="text-[11.5px]">
          {untilText(until)}
        </Txt>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={`${displayName(profile, pubkey)} の${what}を解除`} hitSlop={10} onPress={onUnmute}>
        <Icon name="close" size={16} tone="sub" />
      </Pressable>
    </View>
  );
}

/** 設定のまとまり。はじめは一覧だけを出し、押したまとまりだけを開く（1 画面に全部を並べると、長すぎて探せなかった） */
const SECTIONS: { id: string; title: string; icon: IconName; hint: string; heading?: string }[] = [
  { id: "look", title: "見た目", icon: "eye", hint: "テーマ・色・投稿とスタンプの見た目・Kemuri の輪", heading: "見た目と操作" },
  { id: "display", title: "表示", icon: "list", hint: "＋ の長押し・リンクのプレビュー・足あと・返信" },
  { id: "posting", title: "投稿", icon: "edit", hint: "書き直しの出し方・下書きをそろえる・アプリの名前" },
  { id: "effects", title: isWeb ? "音と演出" : "音・触覚・演出", icon: "flame", hint: isWeb ? "効果音・Zap の花火・流れ星" : "効果音・触覚の強さ・Zap の花火・流れ星" },
  { id: "character", title: "のろしくんと口調", icon: "smile", hint: "ゆるキャラを出す・アプリの口調（関西弁・武士・ギャル）" },
  { id: "plaza", title: "広場", icon: "users", hint: "広場での自分の服（法被・浴衣・着ぐるみなど）" },
  { id: "account", title: "アカウント", icon: "user", hint: "ログインのしかた・ログアウト", heading: "アカウントと通知" },
  { id: "wallet", title: "ウォレット（NWC）", icon: "zap", hint: "Zap を払うウォレット" },
  { id: "push", title: "プッシュ通知", icon: "bell", hint: "アプリを閉じているあいだの通知" },
  { id: "alerts", title: "通知の出し方", icon: "clock", hint: "おやすみ時間・フォロー中だけ・切った会話" },
  { id: "keyword", title: "キーワード通知", icon: "search", hint: "言葉を含む投稿を通知に出す" },
  { id: "mute", title: "ミュート", icon: "mute", hint: "見たくない人・言葉" },
  { id: "lists", title: "ブックマークとリスト", icon: "bookmark", hint: "非公開のブックマーク・人のリスト" },
  { id: "safety", title: "安全（スパム・荒らし対策）", icon: "shield", hint: "知らない人・スパム・通報・籠城モード" },
  { id: "privacy", title: "プライバシーロック", icon: "lock", hint: "開くとき・DM を開くときに本人を確かめる" },
  { id: "relays", title: "リレー（このアプリ）", icon: "server", hint: "つなぐリレー", heading: "リレー" },
  { id: "nip65", title: "自分のリレー一覧（NIP-65）", icon: "globe", hint: "ほかのクライアントにも伝わる一覧" },
  { id: "dmRelays", title: "DM を受け取るリレー（kind 10050）", icon: "mail", hint: "相手が DM を送る先" },
  { id: "blockedRelays", title: "使わないリレー（NIP-51）", icon: "close", hint: "これから新しくつながないリレー" },
  { id: "searchRelays", title: "検索のリレー（kind 10007）", icon: "search", hint: "さがす・キーワード通知に使うリレー" },
  { id: "upload", title: "画像・動画のアップロード（Blossom）", icon: "image", hint: "写真・動画を置くサーバー" },
  { id: "perf", title: "重さの記録", icon: "sliders", hint: "重いと感じたときに送る記録", heading: "そのほか" },
  { id: "about", title: "アプリの情報", icon: "gear", hint: "版・動いている環境・利用規約" },
];

/** 設定のはじめの画面：まとまりの一覧 */
function SettingsMenu() {
  return (
    <ScrollView className="bg-page" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingTop: 6, paddingBottom: 24 }}>
      {/* 設定の中を探す：打っているあいだは、一覧の代わりに当たったまとまりを出す（components/settings/SettingsSearch.tsx） */}
      <SettingsSearch sections={SECTIONS}>
      {SECTIONS.map((sec, i) => {
        const first = i === 0 || !!sec.heading;
        const last = i === SECTIONS.length - 1 || !!SECTIONS[i + 1].heading;
        return (
          <View key={sec.id}>
            {sec.heading ? (
              <Txt round tone="sub" className="px-[20px] pb-[6px] pt-[14px] text-[12.5px]">
                {sec.heading}
              </Txt>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${sec.title}の設定`}
              onPress={() => router.push({ pathname: "/settings", params: { section: sec.id } })}
              className={`mx-[12px] flex-row items-center gap-[12px] border-line bg-panel px-[14px] py-[11px] ${first ? "rounded-t-[16px]" : "border-t"} ${last ? "rounded-b-[16px]" : ""}`}
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            >
              <View className="h-[32px] w-[32px] items-center justify-center rounded-full bg-soft">
                <Icon name={sec.icon} size={17} tone="accent" />
              </View>
              <View className="flex-1 gap-[1px]">
                <Txt className="text-[15px] font-bold" numberOfLines={1}>
                  {sec.title}
                </Txt>
                <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
                  {sec.hint}
                </Txt>
              </View>
              <Icon name="chevron-right" size={18} tone="sub" />
            </Pressable>
          </View>
        );
      })}
      </SettingsSearch>
    </ScrollView>
  );
}

export default function SettingsScreen() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const current = SECTIONS.find((s) => s.id === section);
  const show = (id: string) => current?.id === id;
  const prefs = usePrefs();
  // Zap の金額の並び（「既定の金額」もここから選ぶ。lib/uxPrefs.ts）
  const zapPresets = useUxPrefs((s) => s.zapPresets);
  const { wide } = useWide();
  const theme = useTheme();
  const me = useAccount((s) => s.pubkey);
  const switchAccount = useSwitchAccount();
  const accounts = useAccounts();
  const mode = useSignerMode();
  const canSign = mode !== "readonly";
  const logout = useNDKSessionLogout();
  const isConnected = useIsConnected();
  const activeRelays = useActiveRelays();
  // 編集の土台にするので、署名を確かめたものだけを使う（偽の一覧を土台に、自分の署名で公開しない）
  const relayListEvent = useVerified(useNDKSessionEvent(NDKKind.RelayList), me);
  const dmRelayEvent = useVerified(useNDKSessionEvent(NDKKind.DirectMessageReceiveRelayList), me);
  const wallet = useWallet();
  const [newRelay, setNewRelay] = useState("");
  const [relayError, setRelayError] = useState<string | null>(null);
  const [nwc, setNwc] = useState("");
  const [word, setWord] = useState("");
  const [alertWord, setAlertWord] = useState("");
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

  /** キーワード通知の言葉を足す。上限・重複は知らせる（黙って捨てない） */
  const addAlertWord = () => {
    const w = alertWord.trim();
    if (!w) return;
    if (prefs.alertWords.length >= MAX_ALERT_WORDS) {
      feedback.error();
      toast(`言葉は ${MAX_ALERT_WORDS} 個までです。使っていない言葉を外してから足してください`, "error");
      return;
    }
    if (prefs.alertWords.some((x) => x.toLowerCase() === w.toLowerCase())) {
      feedback.error();
      toast(`「${w}」はもう入っています`, "error");
      return;
    }
    prefs.addAlertWord(w);
    setAlertWord("");
    feedback.tap();
    toast(`「${w}」を通知する言葉に足しました`);
  };

  // 35. リレーを初期値に戻す（いま並んでいるものが消えるので確かめる）
  const resetRelays = () =>
    Alert.alert("リレーを初期値に戻しますか？", "足したリレーは一覧から外れます（NIP-65 の一覧は変わりません）。", [
      { text: "やめる", style: "cancel" },
      {
        text: "初期値に戻す",
        onPress: () => {
          prefs.resetRelays();
          setRelayError(null);
          feedback.tap();
          toast("リレーを初期値に戻しました");
        },
      },
    ]);

  // 36. ウォレットの接続を解除（接続文字列を消すので確かめる）
  const confirmDisconnectWallet = () =>
    Alert.alert("ウォレットの接続を解除しますか？", "保存した接続文字列を消します。また使うときは、ウォレットで発行し直して貼り付けてください。", [
      { text: "やめる", style: "cancel" },
      {
        text: "解除する",
        style: "destructive",
        onPress: () => {
          disconnectWallet();
          toast("ウォレットの接続を解除しました");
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
      Alert.alert("ウォレットにつながりませんでした", e instanceof Error ? e.message : String(e));
    }
  };

  const keySigner = useKeySigner(me);

  /**
   * 本人を確かめる方法がない鍵（Touch ID のない Mac・保存しない鍵）を画面に出す前に、確かめられないことを伝えて聞く。
   * 開いたままの画面をほかの人が使っていても、黙って秘密鍵が出ないように
   */
  const confirmUnverifiedExport = () =>
    new Promise<boolean>((resolve) =>
      Alert.alert(
        "本人を確かめられません",
        "この鍵は Touch ID・パスワードで守っていないので、表示する前に本人かどうかを確かめられません。あなた自身が操作していて、周りに人がいないときだけ表示してください。",
        [
          { text: "やめる", style: "cancel", onPress: () => resolve(false) },
          { text: "それでも表示する", style: "destructive", onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      ),
    );

  /** 秘密鍵（nsec）を画面に出して控えてもらう。新しく作ったアカウントの控え直しに */
  const exportKey = () =>
    Alert.alert("秘密鍵（nsec）を表示しますか？", "周りに人がいないか、画面を共有していないか確かめてください。", [
      { text: "やめる", style: "cancel" },
      {
        text: "表示する",
        onPress: async () => {
          try {
            const nsec = await keySigner!.exportNsec(confirmUnverifiedExport);
            Alert.alert("秘密鍵（nsec）", `${nsec}\n\n誰にも見せないでください。`, [
              { text: "閉じる", style: "cancel" },
              {
                text: "コピー",
                onPress: () =>
                  copySecret(nsec)
                    .then(() => toast(`コピーしました。${SECRET_CLEAR_SEC} 秒たつとクリップボードから消します`))
                    .catch(() => {}),
              },
            ]);
          } catch (e) {
            // 自分で「やめる」と答えたときは、知らせない
            if (e instanceof UnlockDeclinedError) return;
            Alert.alert("取り出せませんでした", e instanceof Error ? e.message : String(e));
          }
        },
      },
    ]);

  /** おやすみ時間の始まり・終わりの時を選ぶ */
  const chooseQuietHour = (end: "from" | "to") =>
    openSheet({
      title: end === "from" ? "おやすみ時間の始まり" : "おやすみ時間の終わり",
      items: Array.from({ length: 24 }, (_, h) => ({
        label: `${h} 時`,
        icon: (prefs.quietHours[end] === h ? "check" : "clock") as IconName,
        tone: prefs.quietHours[end] === h ? ("accent" as const) : undefined,
        onPress: () => prefs.setQuietHours({ ...prefs.quietHours, [end]: h }),
      })),
    });

  const chooseQuickReaction = () =>
    openSheet({
      title: "＋ の長押しで送るもの",
      header: (
        <EmojiPicker
          selected={prefs.quickReaction.label}
          onPick={(choice) => {
            closeSheet();
            prefs.setQuickReaction({ label: choice.label, url: choice.custom?.url });
            feedback.tap();
          }}
        />
      ),
      items: prefs.quickReaction.label === "+" ? [] : [{ label: "❤️ に戻す", icon: "heart", onPress: () => prefs.setQuickReaction({ label: "+" }) }],
    });

  /** 使っていないアカウントをログアウトする */
  const removeAccount = (pubkey: string, accountMode: SignerMode) =>
    Alert.alert("このアカウントをログアウトしますか？", accountMode === "local" && !isWeb ? `${KEY_PLACE}秘密鍵も消します。` : undefined, [
      { text: "やめる", style: "cancel" },
      {
        text: "ログアウト",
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
      "ログアウトしますか？",
      mode === "local" && !isWeb ? `${KEY_PLACE}秘密鍵と、この端末の DM の記録も消します。` : "この端末の DM の記録と、送っていない予約も消します。",
      [
        { text: "やめる", style: "cancel" },
        {
          text: "ログアウト",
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
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={scrollKeyboardAvoidBehavior}>
        <Window title={current?.title ?? "設定"} onClose={goBack}>
          {current ? (
          <GroupTitle.Provider value={false}>
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" className="bg-page" contentContainerStyle={{ paddingTop: 12, paddingBottom: 12 }}>
            {show("look") ? (
            <Group title="見た目" icon="eye">
              <View className="flex-row flex-wrap gap-[6px]">
                {THEME_MODES.map((m) => (
                  <Button
                    key={m.id}
                    label={m.label}
                    variant={prefs.themeMode === m.id ? "selected" : "outline"}
                    accessibilityState={{ selected: prefs.themeMode === m.id }}
                    onPress={() => {
                      if (prefs.themeMode !== m.id) feedback.tap();
                      prefs.setThemeMode(m.id);
                    }}
                  />
                ))}
              </View>
              <Txt className="pt-[6px] text-[14px] font-bold">アクセントの色</Txt>
              <View className="flex-row flex-wrap gap-[10px]">
                {ACCENTS.map((a) => {
                  const on = prefs.accent === a.id;
                  const c = theme.light ? a.light.accent : a.dark.accent;
                  return (
                    <Pressable
                      key={a.id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`アクセントの色：${a.label}`}
                      onPress={() => {
                        if (!on) feedback.tap();
                        prefs.setAccent(a.id);
                      }}
                      className="items-center gap-[4px]"
                    >
                      <View className="h-[38px] w-[38px] items-center justify-center rounded-full" style={{ backgroundColor: c, borderWidth: 3, borderColor: on ? theme.colors.fg : "transparent" }}>
                        {on ? <Icon name="check" size={16} color="#fff" weight={3} /> : null}
                      </View>
                      <Txt tone={on ? "fg" : "sub"} className="text-[11.5px]">
                        {a.label}
                      </Txt>
                    </Pressable>
                  );
                })}
              </View>
              <LookLink />
              {/* 文字の大きさ（パソコンとブラウザだけ。iPhone・Android は端末の設定に従う） */}
              {isWeb ? <TextSizeChoice /> : null}
              {wide ? (
                <View className="gap-[6px] pt-[6px]">
                  <Txt className="text-[14px] font-bold">列の幅</Txt>
                  <Txt tone="sub" className="text-[12px] leading-[17px]">
                    左のメニュー・真ん中・右の列の右の端にあるつまみを、左右に引くと幅を変えられます（左のメニュー {prefs.layout.nav}・真ん中 {prefs.layout.column}・右 {prefs.layout.rail}）
                  </Txt>
                  <View className="flex-row">
                    <Button size="sm" icon="sliders" label="元の幅に戻す" onPress={() => prefs.setLayout(DEFAULT_LAYOUT)} />
                  </View>
                </View>
              ) : null}
            </Group>
            ) : null}

            {show("display") ? (
            <Group title="表示" icon="list">
              <View className="flex-row items-center gap-[10px]">
                <View className="h-[40px] w-[40px] items-center justify-center rounded-full bg-chip">
                  <ReactionGlyph label={prefs.quickReaction.label === "+" ? "❤️" : prefs.quickReaction.label} url={prefs.quickReaction.url} size={20} />
                </View>
                <View className="flex-1 gap-[2px]">
                  <Txt className="text-[14px] font-bold">＋ の長押しで送るもの</Txt>
                  <Txt tone="sub" className="text-[12px] leading-[17px]">
                    投稿の下の ＋ を長押しすると、すぐに送ります。押すと絵文字・スタンプを選べます
                  </Txt>
                </View>
                <Button size="sm" label="変える" onPress={chooseQuickReaction} />
              </View>
              <OnOff
                label="リンクのプレビュー"
                hint="リンクだけの投稿で、ページの題名と画像を出す（相手のサイトに接続します）"
                value={prefs.linkPreviews}
                onChange={prefs.setLinkPreviews}
              />
              <OnOff
                label="足あとを残す"
                hint="ほかの人のプロフィールを 3 秒ほど見ると、その人にだけ暗号化して知らせます（秘密鍵でログインしているときだけ）"
                value={prefs.leaveFootprints}
                onChange={prefs.setLeaveFootprints}
              />
              <OnOff
                label="Kemuri を見たことを知らせる"
                hint="ほかの人の Kemuri を見ると、上げた人にだけ暗号化して知らせます（秘密鍵でログインしているときだけ）。オフにすると「見た人」に出ません"
                value={prefs.storyViews}
                onChange={prefs.setStoryViews}
              />
              <OnOff
                label="投稿を 5 秒待ってから上げる"
                hint="上げる前に「取り消す」を出します（Gmail・X の送信の取り消し）。取り消すと下書きに残ります"
                value={prefs.undoSend}
                onChange={prefs.setUndoSend}
              />
              <OnOff
                label="フォローの TL に返信も出す"
                hint="オフにすると、ほかの人あての返信を隠します"
                value={prefs.showReplies}
                onChange={prefs.setShowReplies}
              />
              {/* Amethyst・動画と写真：通信を減らしたい人向け */}
              <OnOff
                label="画像を押すまで読まない"
                hint="投稿の中の画像を灰色の枠にして、押したものだけを読みます（通信を減らせます）"
                value={prefs.imagesOnTap}
                onChange={prefs.setImagesOnTap}
              />
              <OnOff
                label="動画を押すまで読まない"
                hint="動画の投稿の表紙（サムネイル）も読まずに灰色の枠にします。動画そのものは、いつも押してから読みます"
                value={prefs.videosOnTap}
                onChange={prefs.setVideosOnTap}
              />
            </Group>
            ) : null}

            {show("effects") ? (
            <Group title={isWeb ? "音と演出" : "音・触覚・演出"} icon="flame">
              <OnOff label="効果音" hint="送ったとき・Zap・通知のときだけ鳴ります。マナーモード中は鳴りません" value={prefs.sound} onChange={prefs.setSound} />
              {isWeb ? null : <HapticChoice />}
              <OnOff
                label="Zap で空に花火"
                hint="受け取るとホームの空に。金額が大きいほど大きく、朝・昼は紙吹雪"
                value={prefs.zapFireworks}
                onChange={prefs.setZapFireworks}
              />
              <OnOff
                label="新しいブロックで流れ星"
                hint="ホームを開いているあいだ 1 分ごとに mempool.space で確かめます"
                value={prefs.blockMeteors}
                onChange={prefs.setBlockMeteors}
              />
              <OnOff
                label="ちゃぶ台返しの演出"
                hint="自分の投稿を消すとき、ちゃぶ台がひっくり返ってから消えます"
                value={prefs.chabudai}
                onChange={prefs.setChabudai}
              />
              {/* 季節と行事・神社（まとまり 3・4） */}
              <OnOff
                label="季節の行事の演出"
                hint="お花見・七夕・十五夜・大晦日・お正月の日に、ホームの空に 1 日 1 回だけ"
                value={prefs.seasonalShows}
                onChange={prefs.setSeasonalShows}
              />
              <OnOff
                label="Zap を賽銭箱にする"
                hint="Zap の画面が賽銭箱になり、ご縁（5）・十分ご縁（15）などの金額を選べます。払い方は同じです"
                value={prefs.saisenZap}
                onChange={prefs.setSaisenZap}
              />
              <Note>ホームの空を長押しすると、花火と流れ星を試しに上げられます。</Note>
            </Group>
            ) : null}

            {show("character") ? <CharacterSettings /> : null}
            {show("posting") ? <PostingSettings /> : null}
            {show("plaza") ? <PlazaSettingsGroup /> : null}

            {show("account") ? (
            <Group title="アカウント" icon="user">
              <Txt className="text-[12px]" selectable numberOfLines={1} ellipsizeMode="middle">
                {me ? npubOf(me) : "-"}
              </Txt>
              <Note>
                {mode === "remote"
                  ? "リモート署名でログイン中です。署名・DM の復号は署名アプリに依頼します。"
                  : mode === "extension"
                    ? "ブラウザ拡張でログイン中です。署名・DM の復号は拡張機能に依頼します。"
                    : mode === "local"
                      ? isWeb
                        ? keySigner?.persisted
                          ? "秘密鍵でログイン中です。パスワードで暗号化してこのブラウザに保存しています（開き直したら最初の署名でパスワードを聞きます）。"
                          : "秘密鍵でログイン中です。保存していないので、再読み込みすると読み取り専用に戻ります。"
                        : isAndroid
                          ? "アプリ内保存でログイン中です。署名のたびに指紋・顔の認証で確認します。"
                          : "アプリ内保存でログイン中です。署名のたびに Face ID で確認します。"
                      : "読み取り専用でログイン中です。投稿・DM・Zap はできません。"}
                {` [${SIGNER_LABEL[mode]}]`}
              </Note>
              {!isWeb && accounts.some((a) => a.mode === "local") ? (
                <OnOff
                  label={isAndroid ? "指紋・顔の認証はアプリを開いたときに 1 回だけ" : "Face ID はアプリを開いたときに 1 回だけ"}
                  hint="オフにすると、いいね・投稿などのたびに確かめます。10 分以上アプリを閉じていたら、次に使うときにもう一度確かめます"
                  value={prefs.unlockOnce}
                  onChange={prefs.setUnlockOnce}
                />
              ) : null}
              {mode === "remote" ? (
                <Note>{`いいねのたびに署名アプリ（${signerAppName} など）の確認が出るときは、署名アプリの設定で Noroshi を「いつも許可」にしてください。`}</Note>
              ) : mode === "extension" ? (
                <Note>いいねのたびに拡張機能の確認が出るときは、拡張機能の画面で「いつも許可（Remember）」を選んでください。</Note>
              ) : null}
              <View className="flex-row flex-wrap gap-[6px]">
                <Button label="ログアウト" onPress={doLogout} />
                {keySigner ? <Button icon="key" label="秘密鍵を控える" onPress={exportKey} /> : null}
                <Button icon="plus" label="アカウントを追加" onPress={() => router.push("/account-add")} />
              </View>
              {accounts.length > 1 ? (
                <View className="overflow-hidden rounded-[14px] bg-chip">
                  {accounts.map((a) => (
                    <PersonRow
                      key={a.pubkey}
                      pubkey={a.pubkey}
                      sub={
                        <Txt tone="sub" className="text-[11px]">
                          [{SIGNER_LABEL[a.mode]}]
                        </Txt>
                      }
                      right={
                        a.pubkey === me ? (
                          <Txt tone="accent" className="text-[12px] font-bold">
                            使用中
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
              {/* アカウントを消す（NIP-62）。読み取り専用のログインでは署名できないので出さない */}
              {canSign ? (
                <View className="flex-row">
                  <Button icon="user-x" label="アカウントを消す…" accessibilityLabel="アカウントを消す" onPress={() => router.push("/vanish")} />
                </View>
              ) : (
                <Note>読み取り専用のログインでは、アカウントを消す依頼に署名できないため「アカウントを消す」は出していません（ログアウトはできます）。</Note>
              )}
              <Note>アカウントを足すと、こことマイページから切り替えられます。アプリの通知は、使っているアカウントのものが出ます。</Note>
            </Group>
            ) : null}

            {show("wallet") ? (
            <Group title="ウォレット（NWC）" icon="zap">
              {wallet.status === "ready" ? (
                <>
                  <Txt className="text-[13px]">
                    {wallet.alias ?? "NWC ウォレット"}
                    {wallet.balance !== undefined ? `  ·  ${formatNumber(wallet.balance)} sats` : ""}
                  </Txt>
                  <View className="flex-row">
                    <Button label="接続を解除" onPress={confirmDisconnectWallet} />
                  </View>
                  <WalletHistory />
                </>
              ) : (
                <>
                  <WalletPairButton />
                  <TextField
                    value={nwc}
                    onChangeText={setNwc}
                    placeholder="nostr+walletconnect://…"
                    accessibilityLabel="NWC 接続文字列"
                    secureTextEntry
                    // パスワードの自動入力・保存の対象にしない（iPhone のパスワードの候補が出ていた）
                    textContentType="none"
                    autoComplete="off"
                    importantForAutofill="no"
                    returnKeyType="done"
                    onSubmitEditing={doConnectWallet}
                  />
                  {wallet.status === "error" ? <Note tone="hot">{wallet.error ?? "つながりませんでした"}</Note> : null}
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
              <Note>
                {isWeb
                  ? "接続文字列はこのタブの中だけで使い、保存しません（再読み込みで切れます）。Alby Hub などの NWC 対応ウォレットで発行してください。"
                  : isAndroid
                    ? "接続文字列はこの端末の安全な保存場所（Android Keystore）にだけ保存します。Alby Hub などの NWC 対応ウォレットで発行してください。"
                    : "接続文字列は iPhone の Keychain にだけ保存します。Alby Hub などの NWC 対応ウォレットで発行してください。"}
              </Note>
              <Txt className="pt-[4px] text-[13px]">既定の金額</Txt>
              <View className="flex-row flex-wrap gap-[6px]">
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
              </View>
              <Note>
                {prefs.oneTapZap
                  ? "投稿の ⚡ を押すと、この金額をすぐ送ります（長押しで金額を選ぶ画面）。"
                  : "Zap の画面で最初に選ばれる金額です。投稿の ⚡ を長押しすると、下の並びから金額を選んですぐ送れます。"}
              </Note>
              <ZapPresetEditor />
              <OnOff
                value={prefs.oneTapZap}
                onChange={prefs.setOneTapZap}
                label="ワンタップ Zap"
                hint="⚡ を 1 回押すだけで、既定の金額を送ります。押しまちがいに気をつけてください"
              />
            </Group>
            ) : null}

            {show("alerts") ? (
            <Group title="通知の出し方" icon="clock">
              <OnOff
                label="おやすみ時間"
                hint="この時間は、通知・DM の音と振動、Mac の通知を出しません（「通知」タブには届きます）"
                value={prefs.quietHours.on}
                onChange={(on) => prefs.setQuietHours({ ...prefs.quietHours, on })}
              />
              {prefs.quietHours.on ? (
                <View className="flex-row items-center gap-[8px]">
                  <Button size="sm" icon="clock" label={`${prefs.quietHours.from} 時から`} accessibilityLabel={`おやすみ時間の始まり：${prefs.quietHours.from} 時`} onPress={() => chooseQuietHour("from")} />
                  <Txt tone="sub" className="text-[13px]">〜</Txt>
                  <Button size="sm" icon="clock" label={`${prefs.quietHours.to} 時まで`} accessibilityLabel={`おやすみ時間の終わり：${prefs.quietHours.to} 時`} onPress={() => chooseQuietHour("to")} />
                </View>
              ) : null}
              <OnOff
                label="フォローしている人からの通知だけ"
                hint="知らない人のいいね・返信・リポスト・メンションを出しません（Zap・キーワード・投稿の通知は出します）"
                value={prefs.alertsFollowingOnly}
                onChange={prefs.setAlertsFollowingOnly}
              />
              <View className="flex-row items-center gap-[8px]">
                <Txt className="flex-1 text-[13.5px]">{`通知を切った会話：${prefs.mutedThreads.length} 件`}</Txt>
                {prefs.mutedThreads.length > 0 ? (
                  <Button
                    size="sm"
                    label="すべて戻す"
                    onPress={() => {
                      prefs.setThreadMuted([...prefs.mutedThreads], false);
                      toast("会話の通知をすべて戻しました");
                    }}
                  />
                ) : null}
              </View>
              <Note>会話の通知は、投稿の「⋯」・通知の長押しの「この会話の通知を切る」で切れます。この端末だけの設定です。</Note>
            </Group>
            ) : null}

            {show("keyword") ? (
            <Group title="キーワード通知" icon="bell">
              <TextField
                value={alertWord}
                onChangeText={setAlertWord}
                placeholder="知りたい言葉（例：ビットコイン、自分の名前）"
                accessibilityLabel="通知する言葉"
                returnKeyType="done"
                onSubmitEditing={addAlertWord}
              />
              <View className="flex-row flex-wrap gap-[6px]">
                {prefs.alertWords.map((w) => (
                  <Button
                    key={w}
                    label={`${w} ×`}
                    size="sm"
                    icon="bell"
                    accessibilityHint="押すと外します"
                    onPress={() => {
                      feedback.tap();
                      prefs.removeAlertWord(w);
                    }}
                  />
                ))}
                {alertWord.trim() ? <Button size="sm" icon="plus" label="足す" variant="accent" onPress={addAlertWord} /> : null}
              </View>
              <Note>{`${prefs.alertWords.length} / ${MAX_ALERT_WORDS} 個`}</Note>
              <Note>
                この言葉を含む投稿が上がると、フォローしていない人のものでも「通知」の「言葉」に出ます（10 個まで）。アプリを開いているあいだの新着と、検索リレー（NIP-50）で見つかったこの 1 日の投稿です。
              </Note>
            </Group>
            ) : null}

            {show("mute") ? (
            <Group title="ミュート" icon="mute">
              <TextField
                value={word}
                onChangeText={setWord}
                placeholder="隠したい言葉"
                accessibilityLabel="ミュートする言葉"
                returnKeyType="done"
                onSubmitEditing={() => {
                  prefs.addMutedWord(word);
                  setWord("");
                }}
              />
              <View className="flex-row flex-wrap gap-[6px]">
                {prefs.mutedWords.map((w) => (
                  <Button
                    key={w}
                    label={`${w} ×`}
                    size="sm"
                    accessibilityHint="押すと外します"
                    onPress={() => {
                      feedback.tap();
                      prefs.removeMutedWord(w);
                    }}
                  />
                ))}
              </View>
              {prefs.mutedPubkeys.map((p) => (
                <MutedUser key={p} pubkey={p} onUnmute={() => prefs.toggleMutedPubkey(p)} />
              ))}
              {prefs.hideRepostsOf.length > 0 ? (
                <>
                  <Txt tone="sub" className="pt-[4px] text-[12px] font-bold">
                    リポストを非表示にした人
                  </Txt>
                  {prefs.hideRepostsOf.map((p) => (
                    <MutedUser key={`rp:${p}`} pubkey={p} what="リポストの非表示" onUnmute={() => prefs.setHideReposts(p, false)} />
                  ))}
                </>
              ) : null}
              <Note>言葉を含む投稿と、ミュートした人（投稿の長押し・ユーザー画面から）、NIP-51 のミュート一覧の人を隠します。</Note>
            </Group>
            ) : null}

            {show("mute") ? <MuteSyncSettings /> : null}
            {show("lists") ? <ListsSettings /> : null}

            {show("safety") ? <SafetySettings /> : null}
            {show("privacy") ? <PrivacySettings /> : null}

            {show("relays") ? (
            <Group title="リレー（このアプリ）" icon="server">
              <View className="flex-row gap-[6px]">
                <Button
                  label="公開リレー"
                  variant={prefs.relayMode === "public" ? "selected" : "outline"}
                  accessibilityState={{ selected: prefs.relayMode === "public" }}
                  onPress={() => {
                    if (prefs.relayMode !== "public") feedback.tap();
                    prefs.setRelayMode("public");
                  }}
                />
                <Button
                  label="開発リレー"
                  variant={prefs.relayMode === "dev" ? "selected" : "outline"}
                  accessibilityState={{ selected: prefs.relayMode === "dev" }}
                  onPress={() => {
                    if (prefs.relayMode !== "dev") feedback.tap();
                    prefs.setRelayMode("dev");
                  }}
                />
              </View>
              {prefs.relayMode !== bootMode ? <Note tone="hot">切り替えはアプリの再起動後に反映されます。</Note> : null}
              {bootMode === "dev" ? (
                <>
                  <RelayRow url={DEV_RELAY_URL} connected={isConnected(DEV_RELAY_URL)} />
                  <Note>開発モードではこのテスト用リレーにだけ接続します（公開リレーには投稿しません）。</Note>
                </>
              ) : (
                <>
                  <Note>次のリレーにいつもつなぎます。</Note>
                  {prefs.relays.map((url) => (
                    <RelayRow key={url} url={url} connected={isConnected(url)} onRemove={() => removeRelay(url)} />
                  ))}
                  <TextField
                    value={newRelay}
                    onChangeText={setNewRelay}
                    placeholder="wss://relay.example"
                    accessibilityLabel="追加するリレーの URL"
                    keyboardType="url"
                    returnKeyType="done"
                    onSubmitEditing={addRelay}
                  />
                  {relayError ? <Note tone="hot">{relayError}</Note> : null}
                  <View className="flex-row flex-wrap gap-[6px]">
                    <Button label="＋ 追加" variant="accent" onPress={addRelay} />
                    <Button label="初期値に戻す" onPress={resetRelays} />
                    <Button
                      icon="repost"
                      label="つなぎ直す"
                      onPress={() => {
                        reviveRelays(true);
                        toast("切れているリレーにつなぎ直しています…");
                      }}
                    />
                  </View>
                  <Note>切れたリレーは、自動でも間をあけながらつなぎ直します（アプリに戻ったとき・通信が戻ったときはすぐに）。</Note>
                  <Note>
                    初期値は nostter と同じです（nos.lol・relay.damus.io と、日本語圏の relay-jp.nostr.wirednet.jp・yabu.me・r.kojira.io・nrelay-jp.c-stellar.net）。フォローしている人の書き込みリレーからも読み込みます。
                  </Note>
                  <OnOff label="自分のリレー一覧（NIP-65）も使う" value={prefs.useNip65Relays} onChange={prefs.setUseNip65Relays} />
                  {nip65Extra.length > 0 ? (
                    <>
                      <Note>自分のリレー一覧（NIP-65）から、上にないものも {nip65Extra.length} 個つないでいます。編集は下の「自分のリレー一覧」で。</Note>
                      {nip65Extra.map((url) => (
                        <RelayRow key={url} url={url} connected={isConnected(url)} />
                      ))}
                    </>
                  ) : null}
                </>
              )}
            </Group>
            ) : null}

            {show("nip65") ? (
            <Group title="自分のリレー一覧（NIP-65）" icon="globe">
              <RelayListEditor
                initial={nip65}
                withMarkers
                canSign={canSign}
                onPublish={(list) => publishRelayList(list, relayListEvent?.created_at)}
              />
              <Note>[read+write] を押すと read / write を切り替えられます。</Note>
            </Group>
            ) : null}

            {show("dmRelays") ? (
            <Group title="DM を受け取るリレー（kind 10050）" icon="mail">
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
              <Note>
                相手はこのリレーに DM を送ります。2〜3 個がおすすめです。おすすめは auth.nostr1.com（認証した本人にだけ DM を渡す）・relay.0xchat.com（DM のアプリ 0xchat のリレー）・nos.lol（大きくて安定したリレー）
              </Note>
            </Group>
            ) : null}

            {show("blockedRelays") ? <BlockedRelaysSettings /> : null}
            {show("searchRelays") ? <SearchRelaySettings /> : null}

            {show("push") ? (
            <Group title="プッシュ通知" icon="bell">
              {pushConfigured() ? (
                <>
                  {NOTIFY_TYPES.map((t) => (
                    <OnOff key={t} label={NOTIFY_LABEL[t]} value={prefs.notify[t]} onChange={(v) => prefs.setNotify(t, v)} />
                  ))}
                  <Note>{`通知サーバー：${NOTIFY_SERVER_URL}`}</Note>
                </>
              ) : (
                <>
                  {isWeb ? (
                    <Note>
                      Web 版は、このページを開いているあいだだけ「通知」に新着が出ます（ブラウザのプッシュ通知は使いません）。閉じているあいだも知りたいときは、通知サーバー（server/）と スマホの ntfy アプリを使ってください。
                    </Note>
                  ) : null}
                  <Note>
                    {isAndroid
                      ? "アプリを閉じている間の通知は、Android の ntfy アプリ（Google Play・F-Droid）で受け取れます。"
                      : `${isWeb ? "iPhone では、" : ""}アプリを閉じている間の通知は、iPhone の ntfy アプリで受け取れます（Apple Developer Program は要りません）。`}
                    パソコンで通知サーバー（server/）を動かし、表示されたトピックを ntfy アプリで購読してください。通知をタップすると Noroshi が開きます。届ける通知の種類は server/.env の NOTIFY_TYPES で選びます。
                  </Note>
                  <View className="flex-row">
                    <Button icon="external" label="ntfy の使い方" onPress={() => openUrl("https://docs.ntfy.sh/subscribe/phone/")} />
                  </View>
                  <Note>アプリを開いている間の通知は「通知」タブで見られます。</Note>
                </>
              )}
            </Group>
            ) : null}

            {show("upload") ? (
            <Group title="画像・動画のアップロード（Blossom）" icon="image">
              <MediaServerField />
              <Note>
                投稿作成の画像ボタンで選んだ写真・動画を、このサーバーに置いて URL を本文に入れます。アップロードしたものは誰でも見られます。写真は書き出し直すので、撮影場所などの情報は付きません。
              </Note>
            </Group>
            ) : null}

            {show("upload") ? <BlossomListSettings /> : null}

            {show("perf") ? (
            <Group title="重さの記録" icon="sliders">
              <Diagnostics />
              <Note>重いと感じたら、少し使ってから「記録をコピー」を押して、そのまま貼って送ってください。届いたイベントの数・リレーの名前・画面が止まった時間などで、投稿の本文や相手の公開鍵は入りません。</Note>
            </Group>
            ) : null}

            {show("about") ? (
            <Group title="アプリの情報" icon="gear">
              <BootLog />
              <Note>不具合を伝えるときは、この欄のスクリーンショットを添えてください。</Note>
              {Platform.OS !== "web" ? <CheckUpdate /> : null}
              <View className="flex-row flex-wrap gap-[8px]">
                <Button size="sm" icon="article" label="利用規約" onPress={() => router.push({ pathname: "/legal", params: { doc: "terms" } })} />
                <Button size="sm" icon="lock" label="プライバシーポリシー" onPress={() => router.push({ pathname: "/legal", params: { doc: "privacy" } })} />
              </View>
            </Group>
            ) : null}
          </ScrollView>
          </GroupTitle.Provider>
          ) : (
            <SettingsMenu />
          )}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
