import { NDKKind, NDKRelayList, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useNDKSessionLogout, useProfileValue } from "@nostr-dev-kit/react";
import { appUpdateLabel, checkForAppUpdate } from "@/lib/appUpdates";
import { copySecret, SECRET_CLEAR_SEC } from "@/lib/secretClipboard";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { useLookName } from "@/components/settings/LookPickers";
import { useWide } from "@/hooks/useWide";
import { EmojiPicker } from "@/components/EmojiPicker";
import { Icon, type IconName } from "@/components/icons/Icon";
import { MOTION, Squish } from "@/components/motion";
import { SafetySettings, useFortressLeft } from "@/components/settings/SafetySettings";
import { ReactionGlyph } from "@/components/note/NoteRow";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { PersonRow } from "@/components/PersonRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Diagnostics } from "@/components/settings/Diagnostics";
import { CharacterSettings } from "@/components/settings/CharacterSettings";
import { PostingSettings } from "@/components/settings/PostingSettings";
import { Block, ButtonRow, Card, ChoiceRow, Footnote, GroupTitle, IconTile, isRelayUrl, RelayRow, Row, RowLine, SwitchRow, useIsConnected } from "@/components/settings/parts";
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
import { usePrivacyLock } from "@/lib/privacyLock";
import { APP_TONES } from "@/lib/tone";
import { publishDmRelayList, publishRelayList } from "@/nostr/actions";
import { SIGNER_LABEL, useAccount, useAccounts, useKeySigner, useSignerMode, useSwitchAccount, type SignerMode } from "@/nostr/account";
import { useBlockedRelays } from "@/nostr/blockedRelays";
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
import { t } from "@/i18n";
import { THEME_MODES } from "@/theme/themes";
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
import { SectionRow, SettingsSearch, type SettingsSectionInfo } from "@/components/settings/SettingsSearch";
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
  return <Row icon="arrow-up" label={busy ? "確かめています…" : "新しい版を確かめる"} chevron={false} disabled={busy} onPress={() => void run()} />;
}

/** いま動いているビルドの情報（不具合の報告用）。1 行に 1 つ、右に値（選んでコピーできる） */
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
    <>
      {rows.map(([k, v]) => (
        <View key={k} className="min-h-[44px] flex-row items-center gap-[12px] px-[16px] py-[9px]">
          <RowLine />
          <Txt className="w-[78px] text-[14.5px]">{k}</Txt>
          <Txt tone="sub" className="flex-1 text-right text-[13.5px]" selectable numberOfLines={2}>
            {v}
          </Txt>
        </View>
      ))}
    </>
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

/** 触覚の強さ（iPhone・Android だけ。Web・Mac は触覚がない）。選ぶと、その強さで試しに震わせる */
const HAPTIC_CHOICES: { id: HapticLevel; label: string; desc: string }[] = [
  { id: "off", label: "オフ", desc: "震わせません（通知の振動は端末の設定に従います）" },
  { id: "gentle", label: "ひかえめ", desc: "いいね・長押し・送れたときだけ、そっと震えます" },
  { id: "normal", label: "ふつう", desc: "タブやスイッチの切り替えにも、軽い手ごたえを返します" },
  { id: "strong", label: "しっかり", desc: "どれも一段強く震えます" },
];

function HapticChoice() {
  const level = usePrefs((s) => s.haptics);
  const setLevel = usePrefs((s) => s.setHaptics);
  return (
    <ChoiceRow
      label="触覚"
      options={HAPTIC_CHOICES}
      value={level}
      onChange={(id) => {
        setLevel(id);
        feedback.preview();
      }}
    />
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

/** ミュート・リポストの非表示にした人の 1 行（カードの中）。右に期限と × */
function MutedUser({ pubkey, onUnmute, what = "ミュート" }: { pubkey: string; onUnmute: () => void; what?: string }) {
  const profile = useProfileValue(pubkey);
  const until = useMuteUntil(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <View className="min-h-[52px] flex-row items-center gap-[12px] px-[16px] py-[9px]">
      <RowLine inset={58} />
      <Avatar pubkey={pubkey} size={30} />
      <Txt className="min-w-0 flex-1 text-[15px]" numberOfLines={1}>
        {name}
      </Txt>
      {until ? (
        <Txt tone="sub" className="text-[12px]">
          {untilText(until)}
        </Txt>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={`${name} の${what}を解除`} hitSlop={10} onPress={onUnmute} className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
        <Icon name="close" size={14} tone="sub" weight={2.4} />
      </Pressable>
    </View>
  );
}

type GroupId = "account" | "look" | "notify" | "safety" | "money" | "relay" | "other";

/** 設定の一覧のまとまり（上から順に。アカウントは一覧のいちばん上のカード） */
const GROUPS: { id: Exclude<GroupId, "account">; title: string }[] = [
  { id: "look", title: "見た目と操作" },
  { id: "notify", title: "通知" },
  { id: "safety", title: "安全とプライバシー" },
  { id: "money", title: "ウォレットとリスト" },
  { id: "relay", title: "リレーとサーバー" },
  { id: "other", title: "そのほか" },
];

type SectionDef = SettingsSectionInfo & { group: GroupId };

/**
 * 設定のまとまり。はじめは一覧だけを出し、押したまとまりだけを開く（1 画面に全部を並べると、長すぎて探せなかった）。
 * 一覧では名前と色の四角だけを出し（説明を並べると読みにくかった）、hint は探すときに使う。
 * color はまとまりごとに変える（同じ色のアイコンが 23 並ぶと見分けられなかった）
 */
const SECTIONS: SectionDef[] = [
  { id: "account", title: "アカウント", icon: "user", color: "#5e5ce6", hint: "ログインのしかた・アカウントの切り替え・ログアウト", group: "account" },
  { id: "look", title: "見た目", icon: "eye", color: "#7c5cff", hint: "テーマ（ライト・ダーク）・色と投稿の見た目・文字の大きさ", group: "look" },
  { id: "display", title: "タイムラインと表示", icon: "list", color: "#0a84ff", hint: "返信を出す・画像を押すまで読まない・リンクのプレビュー・足あと", group: "look" },
  { id: "posting", title: "投稿", icon: "edit", color: "#ff9f0a", hint: "送信の取り消し・書き直しの出し方・下書きをそろえる", group: "look" },
  { id: "effects", title: isWeb ? "音と演出" : "音・触覚・演出", icon: "flame", color: "#ff375f", hint: isWeb ? "効果音・Zap の花火・流れ星" : "効果音・触覚の強さ・Zap の花火・流れ星", group: "look" },
  { id: "character", title: "のろしくんと口調", icon: "smile", color: "#e6a800", hint: "ゆるキャラを出す・アプリの口調（関西弁・武士・ギャル）", group: "look" },
  { id: "plaza", title: "広場", icon: "users", color: "#17b26a", hint: "広場での自分の服（法被・浴衣・着ぐるみなど）", group: "look" },
  { id: "push", title: "プッシュ通知", icon: "bell", color: "#ff3b30", hint: "アプリを閉じているあいだの通知", group: "notify" },
  { id: "alerts", title: "通知の出し方", icon: "clock", color: "#af52de", hint: "おやすみ時間・フォロー中だけ・切った会話", group: "notify" },
  { id: "keyword", title: "キーワード通知", icon: "search", color: "#34c759", hint: "言葉を含む投稿を通知に出す", group: "notify" },
  { id: "safety", title: "安全（スパム対策）", icon: "shield", color: "#30a46c", hint: "知らない人・スパム・通報・籠城モード", group: "safety" },
  { id: "mute", title: "ミュート", icon: "mute", color: "#7d8592", hint: "見たくない人・言葉", group: "safety" },
  { id: "privacy", title: "プライバシーロック", icon: "lock", color: "#3a7bd5", hint: "開くとき・DM を開くときに本人を確かめる", group: "safety" },
  { id: "wallet", title: "ウォレット（NWC）", icon: "zap", color: "#f7931a", hint: "Zap を払うウォレット・金額", group: "money" },
  { id: "lists", title: "ブックマークとリスト", icon: "bookmark", color: "#3d8bfd", hint: "非公開のブックマーク・人のリスト", group: "money" },
  { id: "relays", title: "リレー", icon: "server", color: "#0f9d8a", hint: "このアプリがつなぐリレー", group: "relay" },
  { id: "nip65", title: "自分のリレー一覧", icon: "globe", color: "#17a2b8", hint: "ほかのクライアントにも伝わる一覧（NIP-65）", group: "relay" },
  { id: "dmRelays", title: "DM を受け取るリレー", icon: "mail", color: "#5856d6", hint: "相手が DM を送る先（kind 10050）", group: "relay" },
  { id: "searchRelays", title: "検索のリレー", icon: "search", color: "#2f8cf0", hint: "さがす・キーワード通知に使うリレー（kind 10007）", group: "relay" },
  { id: "blockedRelays", title: "使わないリレー", icon: "close", color: "#c2410c", hint: "これから新しくつながないリレー（NIP-51）", group: "relay" },
  { id: "upload", title: "画像・動画のアップロード", icon: "image", color: "#e85d75", hint: "写真・動画を置くサーバー（Blossom）", group: "relay" },
  { id: "perf", title: "重さの記録", icon: "sliders", color: "#6b7280", hint: "重いと感じたときに送る記録", group: "other" },
  { id: "about", title: "アプリの情報", icon: "article", color: "#8e8e93", hint: "版・動いている環境・利用規約", group: "other" },
];

/** 一覧のいちばん上に並べる、よく使うまとまり（大きな四角で押しやすく） */
const QUICK: { id: string; label: string }[] = [
  { id: "look", label: "見た目" },
  { id: "alerts", label: "通知" },
  { id: "mute", label: "ミュート" },
  { id: "relays", label: "リレー" },
];

const openSection = (id: string) => router.push({ pathname: "/settings", params: { section: id } });

/** 一覧の行の右に出す、いまの値（灰色の文字。ないものは出さない） */
function ValueText({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return (
    <Txt tone="sub" className="shrink text-[14px]" numberOfLines={1} style={{ maxWidth: 150 }}>
      {text}
    </Txt>
  );
}

// まとまりごとの「いまの値」。行ごとに、要る置き場だけを見る（全部の行が全部の置き場を見ると、何か変わるたびに一覧ごと描き直す）
function LookValue() {
  const mode = usePrefs((s) => s.themeMode);
  return <ValueText text={THEME_MODES.find((m) => m.id === mode)?.label} />;
}
function AlertsValue() {
  const on = usePrefs((s) => s.quietHours.on);
  const from = usePrefs((s) => s.quietHours.from);
  const to = usePrefs((s) => s.quietHours.to);
  return <ValueText text={on ? `おやすみ ${from}〜${to} 時` : null} />;
}
function KeywordValue() {
  const n = usePrefs((s) => s.alertWords.length);
  return <ValueText text={n > 0 ? `${n} 個` : null} />;
}
function MuteValue() {
  const n = usePrefs((s) => s.mutedPubkeys.length + s.mutedWords.length);
  return <ValueText text={n > 0 ? `${n}` : null} />;
}
function CharacterValue() {
  const tone = usePrefs((s) => s.appTone);
  return <ValueText text={tone === "normal" ? null : APP_TONES.find((t) => t.id === tone)?.label} />;
}
function PrivacyValue() {
  const lock = usePrivacyLock((s) => s.mode);
  return <ValueText text={lock === "app" ? "開くとき" : lock === "dm" ? "DM だけ" : "オフ"} />;
}
function SafetyValue() {
  const fortress = useFortressLeft();
  return <ValueText text={fortress > 0 ? "籠城中" : null} />;
}
function WalletValue() {
  const wallet = useWallet();
  return <ValueText text={wallet.status === "ready" ? (wallet.alias ?? "つないでいます") : "なし"} />;
}
function RelaysValue() {
  const relayMode = usePrefs((s) => s.relayMode);
  const relays = usePrefs((s) => s.relays);
  const isConnected = useIsConnected();
  return <ValueText text={relayMode === "dev" ? "開発リレー" : `${relays.filter(isConnected).length} / ${relays.length}`} />;
}
function BlockedValue() {
  const n = useBlockedRelays((s) => s.urls.length);
  return <ValueText text={n > 0 ? `${n} 個` : null} />;
}
function AboutValue() {
  return <ValueText text={Constants.expoConfig?.version} />;
}

const SECTION_VALUES: Record<string, () => ReactNode> = {
  look: LookValue,
  alerts: AlertsValue,
  keyword: KeywordValue,
  mute: MuteValue,
  character: CharacterValue,
  privacy: PrivacyValue,
  safety: SafetyValue,
  wallet: WalletValue,
  relays: RelaysValue,
  blockedRelays: BlockedValue,
  about: AboutValue,
};

/** 一覧のいちばん上：いまのアカウント（押すとアカウントの設定） */
function AccountCard() {
  const me = useAccount((s) => s.pubkey);
  const mode = useSignerMode();
  const profile = useProfileValue(me ?? undefined);
  if (!me) return null;
  const name = displayName(profile, me);
  return (
    <Card>
      <Row
        lead={<Avatar pubkey={me} size={46} />}
        leadSize={46}
        label={name}
        bold
        hint={SIGNER_LABEL[mode]}
        accessibilityHint="ログインのしかた・アカウントの切り替え・ログアウト"
        accessibilityLabel={`アカウント：${name}（${SIGNER_LABEL[mode]}）`}
        onPress={() => openSection("account")}
      />
    </Card>
  );
}

const QUICK_TILE = { flex: 1, minWidth: 0 } as const;

/** よく使うまとまり：横に 4 つ並べた大きな四角 */
function QuickTiles() {
  const { colors } = useTheme();
  return (
    <View className="mx-[16px] mb-[22px] flex-row gap-[8px]">
      {QUICK.map((q) => {
        const sec = SECTIONS.find((s) => s.id === q.id);
        if (!sec) return null;
        return (
          <Squish
            key={q.id}
            accessibilityRole="button"
            accessibilityLabel={`${q.label}（よく使う設定）`}
            onPress={() => {
              feedback.tap();
              openSection(q.id);
            }}
            to={MOTION.press}
            style={QUICK_TILE}
            faceStyle={{ alignItems: "center", gap: 7, paddingTop: 13, paddingBottom: 11, paddingHorizontal: 4, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel }}
          >
            <IconTile icon={sec.icon} color={sec.color} size={38} />
            <Txt className="text-center text-[12.5px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {q.label}
            </Txt>
          </Squish>
        );
      })}
    </View>
  );
}

/** 設定のはじめの画面：いまのアカウント・よく使うもの・まとまりごとのカード */
function SettingsMenu() {
  return (
    <ScrollView className="bg-page" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: 32 }}>
      {/* 設定の中を探す：打っているあいだは、一覧の代わりに当たったまとまりを出す（components/settings/SettingsSearch.tsx） */}
      <SettingsSearch sections={SECTIONS}>
        <AccountCard />
        <QuickTiles />
        {GROUPS.map((g) => (
          <Card key={g.id} title={g.title} testID={`settings-group-${g.id}`}>
            {SECTIONS.filter((s) => s.group === g.id).map((s) => {
              const Value = SECTION_VALUES[s.id];
              return <SectionRow key={s.id} section={s} right={Value ? <Value /> : null} />;
            })}
          </Card>
        ))}
        <Txt tone="sub" className="px-[28px] text-center text-[11.5px]">
          {`Noroshi ${Constants.expoConfig?.version ?? ""}`}
        </Txt>
      </SettingsSearch>
    </ScrollView>
  );
}

/** ログインのしかたの説明（短く） */
function loginNote(mode: SignerMode, persisted: boolean | undefined): string {
  if (mode === "remote") return "署名・DM の復号は、署名アプリに頼みます。";
  if (mode === "extension") return "署名・DM の復号は、ブラウザの拡張機能に頼みます。";
  if (mode === "local") {
    if (isWeb) return persisted ? "秘密鍵をパスワードで暗号化して、このブラウザに保存しています（開き直したら、最初の署名でパスワードを聞きます）。" : "秘密鍵を保存していません。再読み込みすると読み取り専用に戻ります。";
    return isAndroid ? "秘密鍵はこの端末に保存し、署名のときに指紋・顔の認証で確かめます。" : "秘密鍵は Keychain に保存し、署名のときに Face ID で確かめます。";
  }
  return "読み取り専用です。投稿・DM・Zap はできません。";
}

export default function SettingsScreen() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const current = SECTIONS.find((s) => s.id === section);
  const show = (id: string) => current?.id === id;
  const prefs = usePrefs();
  // Zap の金額の並び（「既定の金額」もここから選ぶ。lib/uxPrefs.ts）
  const zapPresets = useUxPrefs((s) => s.zapPresets);
  const { wide } = useWide();
  const lookName = useLookName();
  const me = useAccount((s) => s.pubkey);
  const myProfile = useProfileValue(me ?? undefined);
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

  const addMutedWord = () => {
    if (!word.trim()) return;
    prefs.addMutedWord(word);
    setWord("");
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
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" className="bg-page" contentContainerStyle={{ paddingTop: 18, paddingBottom: 28 }}>
            {show("look") ? (
              <>
                {/* 画面の言葉（src/i18n）。端末に合わせる・日本語・English */}
                <Card title={t("言語")} footer={t("端末の言葉が日本語なら日本語、それ以外なら英語で出します")}>
                  <ChoiceRow
                    label={t("表示する言葉")}
                    title={t("言語")}
                    options={[
                      { id: "auto", label: t("端末に合わせる") },
                      { id: "ja", label: "日本語" }, // i18n-ignore（言葉の名前はその言葉で出す）
                      { id: "en", label: "English" },
                    ]}
                    value={prefs.language}
                    onChange={(id) => prefs.setLanguage(id)}
                  />
                </Card>
                <Card title="テーマ">
                  <ChoiceRow
                    label="画面の明るさ"
                    title="テーマ"
                    options={THEME_MODES.map((m) => ({ id: m.id, label: m.label, desc: m.id === "system" ? "端末のダークモードに合わせて切り替えます" : undefined }))}
                    value={prefs.themeMode}
                    onChange={(id) => prefs.setThemeMode(id)}
                  />
                </Card>
                {/* 色（アクセントの色・色のテーマ）と投稿の見た目は、見本を見ながら選ぶ画面（app/look.tsx）で */}
                <Card title="色と投稿" footer="見本を見ながら、色・投稿の並べ方・スタンプ・リポスト・Kemuri の輪を選べます。">
                  <Row
                    icon="smile"
                    iconColor="#ff7a2f"
                    label="色と投稿の見た目"
                    bold
                    value={lookName}
                    accessibilityLabel={`色と投稿の見た目（いまは ${lookName}）`}
                    onPress={() => router.push("/look")}
                  />
                </Card>
                {/* 文字の大きさ（パソコンとブラウザだけ。iPhone・Android は端末の設定に従う） */}
                {isWeb ? <TextSizeChoice /> : null}
                {wide ? (
                  <Card title="列の幅" footer="左のメニュー・真ん中・右の列の右の端にあるつまみを、左右に引くと幅を変えられます。">
                    <Row
                      icon="sliders"
                      label="元の幅に戻す"
                      value={`${prefs.layout.nav}・${prefs.layout.column}・${prefs.layout.rail}`}
                      chevron={false}
                      onPress={() => {
                        feedback.tap();
                        prefs.setLayout(DEFAULT_LAYOUT);
                      }}
                    />
                  </Card>
                ) : null}
              </>
            ) : null}

            {show("display") ? (
              <>
                <Card title="リアクション">
                  <Row
                    label="＋ の長押しで送るもの"
                    hint="押すと絵文字・スタンプを選べます"
                    onPress={chooseQuickReaction}
                    right={
                      <View className="h-[34px] w-[34px] items-center justify-center rounded-full bg-chip">
                        <ReactionGlyph label={prefs.quickReaction.label === "+" ? "❤️" : prefs.quickReaction.label} url={prefs.quickReaction.url} size={18} />
                      </View>
                    }
                  />
                </Card>
                <Card title="タイムライン">
                  <SwitchRow label="フォローの TL に返信も出す" hint="オフにすると、ほかの人あての返信を隠します" value={prefs.showReplies} onChange={prefs.setShowReplies} />
                </Card>
                {/* Amethyst・動画と写真：通信を減らしたい人向け */}
                <Card title="通信を減らす">
                  <SwitchRow label="画像を押すまで読まない" hint="押した画像だけを読みます" value={prefs.imagesOnTap} onChange={prefs.setImagesOnTap} />
                  <SwitchRow label="動画を押すまで読まない" hint="表紙（サムネイル）も読みません" value={prefs.videosOnTap} onChange={prefs.setVideosOnTap} />
                  <SwitchRow label="リンクのプレビュー" hint="題名と画像を出します（相手のサイトに接続します）" value={prefs.linkPreviews} onChange={prefs.setLinkPreviews} />
                </Card>
                <Card title="相手に知らせること" footer="どちらも、秘密鍵でログインしているときだけです。その人にだけ暗号化して知らせます。">
                  <SwitchRow label="足あとを残す" hint="プロフィールを 3 秒ほど見ると知らせます" value={prefs.leaveFootprints} onChange={prefs.setLeaveFootprints} />
                  <SwitchRow label="Kemuri を見たことを知らせる" hint="オフにすると「見た人」に出ません" value={prefs.storyViews} onChange={prefs.setStoryViews} />
                </Card>
              </>
            ) : null}

            {show("effects") ? (
              <>
                <Card title={isWeb ? "音" : "音と触覚"} footer="マナーモード中は鳴りません。">
                  <SwitchRow label="効果音" hint="送ったとき・Zap・通知のときだけ鳴ります" value={prefs.sound} onChange={prefs.setSound} />
                  {isWeb ? null : <HapticChoice />}
                </Card>
                <Card title="演出" footer="ホームを開いているあいだだけ動きます。ホームの空を長押しすると、花火と流れ星を試せます。">
                  <SwitchRow label="Zap で空に花火" hint="金額が大きいほど大きく。朝・昼は紙吹雪" value={prefs.zapFireworks} onChange={prefs.setZapFireworks} />
                  <SwitchRow label="新しいブロックで流れ星" hint="1 分ごとに mempool.space で確かめます" value={prefs.blockMeteors} onChange={prefs.setBlockMeteors} />
                  {/* 季節と行事・神社（まとまり 3・4） */}
                  <SwitchRow label="季節の行事の演出" hint="お花見・七夕・十五夜・お正月などに 1 日 1 回" value={prefs.seasonalShows} onChange={prefs.setSeasonalShows} />
                  <SwitchRow label="ちゃぶ台返しの演出" hint="自分の投稿を消すときに出ます" value={prefs.chabudai} onChange={prefs.setChabudai} />
                  <SwitchRow label="Zap を賽銭箱にする" hint="ご縁（5）などで送れます（払い方は同じ）" value={prefs.saisenZap} onChange={prefs.setSaisenZap} />
                </Card>
              </>
            ) : null}

            {show("character") ? <CharacterSettings /> : null}
            {show("posting") ? <PostingSettings /> : null}
            {show("plaza") ? <PlazaSettingsGroup /> : null}

            {show("account") ? (
              <>
                <Card
                  footer={
                    <>
                      <Footnote>{loginNote(mode, keySigner?.persisted)}</Footnote>
                      {mode === "remote" || mode === "extension" ? (
                        <Footnote>
                          {mode === "remote"
                            ? `いいねのたびに署名アプリ（${signerAppName} など）の確認が出るときは、署名アプリで Noroshi を「いつも許可」にしてください。`
                            : "いいねのたびに確認が出るときは、拡張機能の画面で「いつも許可（Remember）」を選んでください。"}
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
                  <Row icon="key" label="ログインのしかた" value={SIGNER_LABEL[mode]} />
                  {!isWeb && accounts.some((a) => a.mode === "local") ? (
                    <SwitchRow
                      label={isAndroid ? "指紋・顔の認証はアプリを開いたときに 1 回だけ" : "Face ID はアプリを開いたときに 1 回だけ"}
                      hint="オフにすると、いいね・投稿のたびに確かめます"
                      value={prefs.unlockOnce}
                      onChange={prefs.setUnlockOnce}
                    />
                  ) : null}
                </Card>
                <Card title="アカウント" footer="アカウントを足すと、こことマイページから切り替えられます。アプリの通知は、使っているアカウントのものが出ます。">
                  {accounts.length > 1
                    ? accounts.map((a) => (
                        <View key={a.pubkey}>
                          <RowLine inset={64} />
                          <PersonRow
                            pubkey={a.pubkey}
                            sub={
                              <Txt tone="sub" className="text-[11px]">
                                {SIGNER_LABEL[a.mode]}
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
                                  <Button size="sm" icon="close" label="" accessibilityLabel="このアカウントをログアウト" onPress={() => removeAccount(a.pubkey, a.mode)} />
                                </View>
                              )
                            }
                          />
                        </View>
                      ))
                    : null}
                  <Row icon="user-plus" tone="accent" label="アカウントを追加" onPress={() => router.push("/account-add")} />
                  {keySigner ? <Row icon="key" label="秘密鍵を控える" hint="新しい端末でログインするときに使います" chevron={false} onPress={exportKey} /> : null}
                </Card>
                <Card
                  footer={
                    canSign
                      ? "ログアウトすると、この端末の DM の記録と、送っていない予約も消えます。"
                      : "読み取り専用のログインでは、アカウントを消す依頼に署名できないため「アカウントを消す」は出していません（ログアウトはできます）。"
                  }
                >
                  <Row tone="hot" label="ログアウト" chevron={false} onPress={doLogout} />
                  {/* アカウントを消す（NIP-62）。読み取り専用のログインでは署名できないので出さない */}
                  {canSign ? <Row tone="hot" label="アカウントを消す…" accessibilityLabel="アカウントを消す" onPress={() => router.push("/vanish")} /> : null}
                </Card>
              </>
            ) : null}

            {show("wallet") ? (
              <>
                {wallet.status === "ready" ? (
                  <Card title="つないでいるウォレット">
                    <Row
                      icon="zap"
                      iconColor="#f7931a"
                      label={wallet.alias ?? "NWC ウォレット"}
                      bold
                      value={wallet.balance !== undefined ? `${formatNumber(wallet.balance)} sats` : undefined}
                    />
                    <Row tone="hot" label="接続を解除" chevron={false} onPress={confirmDisconnectWallet} />
                  </Card>
                ) : (
                  <Card
                    title="ウォレットをつなぐ"
                    footer={
                      isWeb
                        ? "接続文字列はこのタブの中だけで使い、保存しません（再読み込みで切れます）。"
                        : isAndroid
                          ? "接続文字列は、この端末の安全な保存場所（Android Keystore）にだけ保存します。"
                          : "接続文字列は、iPhone の Keychain にだけ保存します。"
                    }
                    more="Alby Hub などの NWC 対応ウォレットで接続文字列（nostr+walletconnect://…）を発行して、ここに貼り付けます。"
                  >
                    <WalletPairButton />
                    <Block>
                      <View className="flex-row items-center gap-[8px]">
                        <View className="min-w-0 flex-1">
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
                        </View>
                        <Button
                          label={wallet.status === "loading" ? "接続中…" : "つなぐ"}
                          variant="primary"
                          disabled={!nwc.trim() || wallet.status === "loading"}
                          onPress={doConnectWallet}
                        />
                      </View>
                      {wallet.status === "error" ? <Footnote tone="hot">{wallet.error ?? "つながりませんでした"}</Footnote> : null}
                    </Block>
                  </Card>
                )}
                {wallet.status === "ready" ? <WalletHistory /> : null}
                <Card title="Zap の金額">
                  <Block>
                    <Txt className="text-[15.5px]">既定の金額</Txt>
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
                      {prefs.oneTapZap ? "⚡ を押すと、この金額をすぐ送ります（長押しで金額を選ぶ）" : "Zap の画面で最初に選ばれる金額です（⚡ の長押しで、並びから選んですぐ送れます）"}
                    </Txt>
                  </Block>
                  <SwitchRow label="ワンタップ Zap" hint="⚡ を 1 回押すだけで送ります。押しまちがいに注意" value={prefs.oneTapZap} onChange={prefs.setOneTapZap} />
                </Card>
                <ZapPresetEditor />
              </>
            ) : null}

            {show("alerts") ? (
              <>
                <Card title="音と振動" footer="この時間は、通知・DM の音と振動、Mac の通知を止めます（「通知」タブには届きます）。">
                  <SwitchRow label="おやすみ時間" hint="決めた時間は静かにします" value={prefs.quietHours.on} onChange={(on) => prefs.setQuietHours({ ...prefs.quietHours, on })} />
                  {prefs.quietHours.on ? (
                    <>
                      <Row icon="clock" label="始まり" value={`${prefs.quietHours.from} 時`} accessibilityLabel={`おやすみ時間の始まり：${prefs.quietHours.from} 時`} onPress={() => chooseQuietHour("from")} />
                      <Row icon="clock" label="終わり" value={`${prefs.quietHours.to} 時`} accessibilityLabel={`おやすみ時間の終わり：${prefs.quietHours.to} 時`} onPress={() => chooseQuietHour("to")} />
                    </>
                  ) : null}
                </Card>
                <Card title="通知に出す人" footer="知らない人のいいね・返信・リポスト・メンションを出しません。Zap・キーワード・投稿の通知は出します。">
                  <SwitchRow
                    label="フォローしている人からの通知だけ"
                    hint="知らない人の反応を出しません"
                    value={prefs.alertsFollowingOnly}
                    onChange={prefs.setAlertsFollowingOnly}
                  />
                </Card>
                <Card title="通知を切った会話" footer="投稿の「⋯」・通知の長押しの「この会話の通知を切る」で切れます（この端末だけ）。">
                  <Row
                    label={`通知を切った会話：${prefs.mutedThreads.length} 件`}
                    right={
                      prefs.mutedThreads.length > 0 ? (
                        <Button
                          size="sm"
                          label="すべて戻す"
                          onPress={() => {
                            prefs.setThreadMuted([...prefs.mutedThreads], false);
                            toast("会話の通知をすべて戻しました");
                          }}
                        />
                      ) : null
                    }
                  />
                </Card>
              </>
            ) : null}

            {show("keyword") ? (
              <Card
                title="通知する言葉"
                footer={`この言葉を含む投稿を、フォローしていない人のものでも「通知」の「言葉」に出します（${prefs.alertWords.length} / ${MAX_ALERT_WORDS} 個）。`}
                more="アプリを開いているあいだの新着と、検索リレー（NIP-50）で見つかったこの 1 日の投稿です。"
              >
                <Block>
                  <View className="flex-row items-center gap-[8px]">
                    <View className="min-w-0 flex-1">
                      <TextField
                        value={alertWord}
                        onChangeText={setAlertWord}
                        placeholder="知りたい言葉"
                        accessibilityLabel="通知する言葉"
                        returnKeyType="done"
                        onSubmitEditing={addAlertWord}
                      />
                    </View>
                    <Button icon="plus" label="足す" variant="accent" disabled={!alertWord.trim()} onPress={addAlertWord} />
                  </View>
                  {prefs.alertWords.length > 0 ? (
                    <ButtonRow>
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
                    </ButtonRow>
                  ) : (
                    <Footnote>まだ言葉はありません。</Footnote>
                  )}
                </Block>
              </Card>
            ) : null}

            {show("mute") ? (
              <>
                <Card title="ミュートする言葉" footer="この言葉を含む投稿を隠します。">
                  <Block>
                    <View className="flex-row items-center gap-[8px]">
                      <View className="min-w-0 flex-1">
                        <TextField value={word} onChangeText={setWord} placeholder="隠したい言葉" accessibilityLabel="ミュートする言葉" returnKeyType="done" onSubmitEditing={addMutedWord} />
                      </View>
                      <Button icon="plus" label="足す" variant="accent" disabled={!word.trim()} onPress={addMutedWord} />
                    </View>
                    {prefs.mutedWords.length > 0 ? (
                      <ButtonRow>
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
                      </ButtonRow>
                    ) : null}
                  </Block>
                </Card>
                <Card title="ミュートした人" footer="投稿の「⋯」・プロフィールからミュートできます。NIP-51 のミュート一覧の人も隠します。">
                  {prefs.mutedPubkeys.length > 0 ? (
                    prefs.mutedPubkeys.map((p) => <MutedUser key={p} pubkey={p} onUnmute={() => prefs.toggleMutedPubkey(p)} />)
                  ) : (
                    <Row label="まだいません" tone="sub" />
                  )}
                </Card>
                {prefs.hideRepostsOf.length > 0 ? (
                  <Card title="リポストを非表示にした人">
                    {prefs.hideRepostsOf.map((p) => (
                      <MutedUser key={`rp:${p}`} pubkey={p} what="リポストの非表示" onUnmute={() => prefs.setHideReposts(p, false)} />
                    ))}
                  </Card>
                ) : null}
                <MuteSyncSettings />
              </>
            ) : null}

            {show("lists") ? <ListsSettings /> : null}

            {show("safety") ? <SafetySettings /> : null}
            {show("privacy") ? <PrivacySettings /> : null}

            {show("relays") ? (
              <>
                <Card title="つなぎ方" footer={prefs.relayMode !== bootMode ? <Footnote tone="hot">切り替えはアプリの再起動後に反映されます。</Footnote> : undefined}>
                  <ChoiceRow
                    label="つなぐリレー"
                    title="リレーのつなぎ方"
                    options={[
                      { id: "public" as const, label: "公開リレー" },
                      { id: "dev" as const, label: "開発リレー", desc: "テスト用リレーにだけつなぎます（公開リレーには投稿しません）" },
                    ]}
                    value={prefs.relayMode}
                    onChange={(m) => prefs.setRelayMode(m)}
                  />
                </Card>
                {bootMode === "dev" ? (
                  <Card title="開発リレー">
                    <RelayRow url={DEV_RELAY_URL} connected={isConnected(DEV_RELAY_URL)} />
                  </Card>
                ) : (
                  <>
                    <Card
                      title="いつもつなぐリレー"
                      footer="切れたリレーは、自動でも間をあけながらつなぎ直します（アプリに戻ったとき・通信が戻ったときはすぐに）。"
                      more="初期値は nostter と同じです（nos.lol・relay.damus.io と、日本語圏の relay-jp.nostr.wirednet.jp・yabu.me・r.kojira.io・nrelay-jp.c-stellar.net）。フォローしている人の書き込みリレーからも読み込みます。"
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
                              accessibilityLabel="追加するリレーの URL"
                              keyboardType="url"
                              returnKeyType="done"
                              onSubmitEditing={addRelay}
                            />
                          </View>
                          <Button label="＋ 追加" variant="accent" onPress={addRelay} />
                        </View>
                        {relayError ? <Footnote tone="hot">{relayError}</Footnote> : null}
                      </Block>
                      <Row
                        icon="repost"
                        label="つなぎ直す"
                        hint="切れているリレーに、いますぐつなぎ直します"
                        chevron={false}
                        onPress={() => {
                          reviveRelays(true);
                          toast("切れているリレーにつなぎ直しています…");
                        }}
                      />
                      <Row icon="corner-left" label="初期値に戻す" chevron={false} onPress={resetRelays} />
                    </Card>
                    <Card
                      title="自分のリレー一覧（NIP-65）"
                      footer={nip65Extra.length > 0 ? `上の一覧にないものも ${nip65Extra.length} 個つないでいます。編集は「自分のリレー一覧」で。` : undefined}
                    >
                      <SwitchRow label="自分のリレー一覧（NIP-65）も使う" hint="公開した一覧のリレーにもつなぎます" value={prefs.useNip65Relays} onChange={prefs.setUseNip65Relays} />
                      {nip65Extra.map((url) => (
                        <RelayRow key={url} url={url} connected={isConnected(url)} />
                      ))}
                    </Card>
                  </>
                )}
              </>
            ) : null}

            {show("nip65") ? (
              <Card
                title="自分のリレー一覧（NIP-65）"
                footer="札（read+write）を押すと、read / write を切り替えられます。"
                more="あなたの投稿を読む・書くリレーの一覧です。ほかのクライアントも、この一覧を見てあなたの投稿を探します。"
              >
                <RelayListEditor initial={nip65} withMarkers canSign={canSign} onPublish={(list) => publishRelayList(list, relayListEvent?.created_at)} />
              </Card>
            ) : null}

            {show("dmRelays") ? (
              <Card
                title="DM を受け取るリレー（kind 10050）"
                footer="相手はこのリレーに DM を送ります。2〜3 個がおすすめです。"
                more="おすすめは auth.nostr1.com（認証した本人にだけ DM を渡す）・relay.0xchat.com（DM のアプリ 0xchat のリレー）・nos.lol（大きくて安定したリレー）です。"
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
            ) : null}

            {show("blockedRelays") ? <BlockedRelaysSettings /> : null}
            {show("searchRelays") ? <SearchRelaySettings /> : null}

            {show("push") ? (
              pushConfigured() ? (
                <Card title="届ける通知" footer={`通知サーバー：${NOTIFY_SERVER_URL}`}>
                  {NOTIFY_TYPES.map((t) => (
                    <SwitchRow key={t} label={NOTIFY_LABEL[t]} value={prefs.notify[t]} onChange={(v) => prefs.setNotify(t, v)} />
                  ))}
                </Card>
              ) : (
                <Card
                  title="アプリを閉じているあいだの通知"
                  footer={
                    isWeb
                      ? "Web 版は、このページを開いているあいだだけ「通知」に新着が出ます（ブラウザのプッシュ通知は使いません）。"
                      : "アプリを開いているあいだの通知は「通知」タブで見られます。"
                  }
                  more="パソコンで通知サーバー（server/）を動かし、表示されたトピックを ntfy アプリで購読してください。通知をタップすると Noroshi が開きます。届ける通知の種類は server/.env の NOTIFY_TYPES で選びます。"
                >
                  <Row
                    icon="bell"
                    label="ntfy アプリで受け取る"
                    hint={isAndroid ? "Android の ntfy アプリ（Google Play・F-Droid）で受け取れます" : "iPhone の ntfy アプリで受け取れます（Apple Developer Program は要りません）"}
                  />
                  <Row icon="external" label="ntfy の使い方" accessibilityRole="link" onPress={() => openUrl("https://docs.ntfy.sh/subscribe/phone/")} />
                </Card>
              )
            ) : null}

            {show("upload") ? (
              <>
                <Card title="アップロード先" footer="アップロードしたものは誰でも見られます。写真は書き出し直すので、撮影場所などの情報は付きません。" more="投稿画面の画像ボタンで選んだ写真・動画を、このサーバー（Blossom）に置いて、URL を本文に入れます。">
                  <Block>
                    <MediaServerField />
                  </Block>
                </Card>
                <BlossomListSettings />
              </>
            ) : null}

            {show("perf") ? (
              <Card title="重さの記録" footer="重いと感じたら、少し使ってから「記録をコピー」を押して、そのまま貼って送ってください。" more="届いたイベントの数・リレーの名前・画面が止まった時間などです。投稿の本文や相手の公開鍵は入りません。">
                <Diagnostics />
              </Card>
            ) : null}

            {show("about") ? (
              <>
                <Card title="このアプリ" footer="不具合を伝えるときは、この画面のスクリーンショットを添えてください。">
                  <BootLog />
                  {Platform.OS !== "web" ? <CheckUpdate /> : null}
                </Card>
                <Card>
                  <Row icon="article" label="利用規約" onPress={() => router.push({ pathname: "/legal", params: { doc: "terms" } })} />
                  <Row icon="lock" label="プライバシーポリシー" onPress={() => router.push({ pathname: "/legal", params: { doc: "privacy" } })} />
                </Card>
              </>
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
