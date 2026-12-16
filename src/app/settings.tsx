import { NDKKind, NDKRelayList, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useNDKSessionLogout, useProfileValue } from "@nostr-dev-kit/react";
import { appUpdateLabel, checkForAppUpdate } from "@/lib/appUpdates";
import { copySecret, SECRET_CLEAR_SEC } from "@/lib/secretClipboard";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { useLookName } from "@/components/settings/LookPickers";
import { useWide } from "@/hooks/useWide";
import { openQuickReactionChooser } from "@/components/note/quickReaction";
import { Icon, type IconName } from "@/components/icons/Icon";
import { SafetySettings, useFortressLeft } from "@/components/settings/SafetySettings";
import { ReactionGlyph } from "@/components/note/NoteRow";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { PersonRow } from "@/components/PersonRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Diagnostics } from "@/components/settings/Diagnostics";
import { CharacterSettings } from "@/components/settings/CharacterSettings";
import { PlaySettings } from "@/components/settings/PlaySettings";
import { PostingSettings } from "@/components/settings/PostingSettings";
import { TorSettings } from "@/components/settings/TorSettings";
import { useTorState } from "@/nostr/tor";
import { torEnabledNow } from "@/nostr/tor/view";
import { isOnionRelayUrl } from "@/lib/relayUrl";
import { isOnionHost } from "@/nostr/tor/torMath";
import { Block, ButtonRow, Card, ChoiceRow, Footnote, GroupTitle, isRelayUrl, RelayRow, Row, RowLine, SwitchRow, useIsConnected } from "@/components/settings/parts";
import { RelayListEditor, type EditableRelay } from "@/components/settings/RelayListEditor";
import { RelayPresetsCard } from "@/components/settings/RelayPresets";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { NOTIFY_SERVER_URL } from "@/config/notify";
import { DEV_RELAY_URL, RECOMMENDED_DM_RELAYS } from "@/config/relays";
import { useConnectedCount, useConnectedRelays } from "@/hooks/useRelayCount";
import { scrollKeyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { isAndroid, signerAppName } from "@/lib/deviceWords";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber, npubOf, pubkeyFromInput } from "@/lib/format";
import { legalText } from "@/lib/terms";
import { openUrl } from "@/lib/openUrl";
import { usePlayFlags } from "@/lib/play/flags";
import { markTip } from "@/lib/beginnerTips";
import { DEFAULT_LAYOUT, MAX_ALERT_WORDS, NOTIFY_TYPES, usePrefs, type NotifyType } from "@/lib/prefs";
import { usePrivacyLock } from "@/lib/privacyLock";
import { APP_TONES } from "@/lib/tone";
import { publishDmRelayList, publishRelayList } from "@/nostr/actions";
import { SIGNER_LABEL, useAccount, useAccounts, useKeySigner, useSignerMode, useSwitchAccount, type SignerMode } from "@/nostr/account";
import { useBlockedRelays } from "@/nostr/blockedRelays";
import { useVerified } from "@/nostr/useVerified";
import { countRender } from "@/nostr/diagnostics";
import { rememberOwnInbox } from "@/nostr/dm/store";
import { useMuteUntil } from "@/nostr/mute";
import { untilText } from "@/components/SendTimePicker";
import { reviveRelays } from "@/nostr/relayHealth";
import { useActiveRelays } from "@/nostr/userRelays";
import { pushConfigured, unregisterPush } from "@/nostr/push";
import { connectWallet, disconnectWallet, loadWallet, useWallet } from "@/nostr/wallet";
// ワンタップでつなぐ・最近の出入り（Amethyst・お金）
import { WalletHistory, WalletPairButton } from "@/components/settings/WalletExtras";
import { t, useLang, tc } from "@/i18n";
import { TranslateSettings } from "@/components/note/TranslateSettings";
import { THEME_MODES } from "@/theme/themes";
import { goBack } from "@/lib/nav";
// Amethyst・アカウントと安全：プライバシーロック・使わないリレー（NIP-51 kind 10006）
import { PrivacySettings } from "@/components/privacy/PrivacySettings";
import { DmReceiptSettings, PresenceSettings } from "@/components/settings/DmReceiptSettings";
import { BlockedRelaysSettings } from "@/components/settings/BlockedRelays";
// Amethyst・リスト：ミュート一覧をそろえる・非公開のブックマーク・人のリスト・検索のリレー・Blossom サーバーの一覧
import { BlossomListSettings, ListsSettings, MuteSyncSettings, SearchRelaySettings } from "@/components/settings/ListSyncSettings";
import { forgetAccountData, forgetDeviceData } from "@/nostr/forgetAccount";
import { UnlockDeclinedError } from "@/nostr/keyUnlock";
// Amethyst・細かい動き（書く）：設定の中を探す・文字の大きさ・Zap の金額の並び
import { SectionRow, SettingsSearch, type SettingsSectionInfo } from "@/components/settings/SettingsSearch";
import { HapticChoice, TextSizeChoice, ZapPresetEditor } from "@/components/settings/UxSettings";
import { useUxPrefs } from "@/lib/uxPrefs";
import { parseUrl, stripTrailingSlashes } from "@/lib/urlParts";

/** 開発者の連絡先（利用規約の連絡先に書いた npub とメール）。npub はプロフィールを開いて DM を送ってもらう */
const DEVELOPER_PUBKEY = pubkeyFromInput(legalText().contact.match(/npub1[02-9ac-hj-np-z]{58}/)?.[0] ?? "");
const DEVELOPER_MAIL = legalText().contact.match(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}/)?.[0] ?? "";

const isWeb = Platform.OS === "web";
/** 訳す文の印（ここでは訳さず、出すところで t() を通す。鍵は日本語の文） */
const tr = (ja: string) => ja;
/** ログアウトの確認で出す、秘密鍵の置き場所 */
const KEY_PLACE = isAndroid ? tr("端末に保存した") : tr("Keychain に保存した");

function runtimeLabel(): string {
  if (Platform.OS === "web") return t("web（ブラウザ）");
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return "Expo Go";
  return __DEV__ ? t("開発ビルド（Mac の Metro に接続中）") : t("単体ビルド（Mac なしで動く）");
}

/** 新しい版（EAS Update）があるかを、いま確かめる */
function CheckUpdate() {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const result = await checkForAppUpdate();
    setBusy(false);
    if (result === "fetched") return; // 取り終えたら AppUpdates が「いま切り替える」の知らせを出す
    toast(result === "none" ? t("いまの版が最新です") : t("この入れ方のアプリは、ここからは更新できません（TestFlight の版だけ）"));
  };
  return <Row icon="arrow-up" label={busy ? t("確かめています…") : t("新しい版を確かめる")} chevron={false} disabled={busy} onPress={() => void run()} />;
}

/** OS の名前（Platform.OS は「ios」と小文字なので、ふつうの書き方にする） */
const OS_NAMES: Record<string, string> = { ios: "iOS", android: "Android", web: "Web", macos: "macOS", windows: "Windows" };

/** いま動いているビルドの情報（不具合の報告用）。1 行に 1 つ、右に値（選んでコピーできる） */
function BootLog() {
  const relayMode = usePrefs((s) => s.relayMode);
  const connected = useConnectedRelays().length;
  const config = Constants.expoConfig;
  const rows: [string, string][] = [
    [t("アプリ"), `${config?.name ?? "?"} ${config?.version ?? "?"}`],
    // 作ったときのコード（Mac アプリは desktop/build-web.mjs、EAS Build は app.config.js が入れる。手元のビルドは EXPO_PUBLIC_BUILD_ID）。更新できたかをここで見分ける
    [t("ビルド"), process.env.EXPO_PUBLIC_BUILD_ID ?? (config?.extra as { buildId?: string } | undefined)?.buildId ?? "—"],
    // ビルドし直さずに届いた更新（EAS Update）。npm run update で送ったものが入っているかを見分ける
    [t("更新"), appUpdateLabel()],
    ["Expo SDK", config?.sdkVersion ?? "?"],
    ["OS", `${OS_NAMES[Platform.OS] ?? Platform.OS} ${Platform.Version}`],
    [t("動いている環境"), runtimeLabel()],
    [t("リレー"), t("{mode} · {n} 接続中", { mode: relayMode === "dev" ? t("開発リレー") : t("公開リレー"), n: connected })],
  ];
  return (
    <>
      {rows.map(([k, v]) => (
        <View key={k} className="min-h-[44px] flex-row items-center gap-[12px] px-[16px] py-[9px]">
          <RowLine />
          <Txt className="w-[96px] text-[14.5px]">{k}</Txt>
          <Txt tone="sub" className="flex-1 text-right text-[13.5px]" selectable numberOfLines={2}>
            {v}
          </Txt>
        </View>
      ))}
    </>
  );
}

const NOTIFY_LABEL: Record<NotifyType, string> = {
  reaction: tr("いいね"),
  reply: tr("返信"),
  mention: tr("メンション"),
  repost: tr("リポスト"),
  zap: "Zap",
  dm: "DM",
};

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

/** ミュート・リポストの非表示にした人の 1 行（カードの中）。右に期限と × */
function MutedUser({ pubkey, onUnmute, what: whatProp }: { pubkey: string; onUnmute: () => void; what?: string }) {
  const what = whatProp ?? t("ミュート");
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
      <Pressable accessibilityRole="button" accessibilityLabel={t("{name} の{what}を解除", { name, what })} hitSlop={10} onPress={onUnmute} className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
        <Icon name="close" size={14} tone="sub" weight={2.4} />
      </Pressable>
    </View>
  );
}

/** hidden：一覧に出さないまとまり（親のまとまりの画面から開く。検索と /settings?section=<id> は今までどおり開ける） */
type GroupId = "account" | "look" | "notify" | "safety" | "money" | "relay" | "other" | "hidden";

/** 設定の一覧のまとまり（上から順に。アカウントは一覧のいちばん上のカード） */
const GROUPS: { id: Exclude<GroupId, "account" | "hidden">; title: string }[] = [
  { id: "look", title: tr("見た目と操作") },
  { id: "notify", title: tr("通知と DM") },
  { id: "safety", title: tr("安全とプライバシー") },
  { id: "money", title: tr("ウォレットとリスト") },
  { id: "relay", title: tr("リレーとサーバー") },
  { id: "other", title: tr("そのほか") },
];

/** parent：一覧に出さないまとまりを開く、親のまとまり。search：false なら設定の検索に出さない（中身がほかのまとまりにもあるもの） */
type SectionDef = SettingsSectionInfo & { group: GroupId; parent?: string; search?: false };

/**
 * 設定のまとまり。はじめは一覧だけを出し、押したまとまりだけを開く（1 画面に全部を並べると、長すぎて探せなかった）。
 * 一覧では名前と色の四角だけを出し（説明を並べると読みにくかった）、hint は探すときに使う。
 * color はまとまりごとに変える（同じ色のアイコンが 23 並ぶと見分けられなかった）。
 * 2026-11-25 本人の「設定の項目が多すぎる」：一覧に出すのは 13 にしぼり、あまり触らないもの（リレーの細かい一覧・重さの記録など）は
 * group "hidden" にして、親のまとまりの画面のいちばん下から開く（id は変えない。ほかの画面・通知・自動の確認がこの URL で開く）
 */
const SECTIONS: SectionDef[] = [
  { id: "account", title: tr("アカウント"), icon: "user", color: "#5e5ce6", hint: tr("ログインのしかた・アカウントの切り替え・ログアウト"), group: "account" },
  { id: "look", title: tr("見た目"), icon: "eye", color: "#7c5cff", hint: isWeb ? tr("テーマ（ライト・ダーク）・色と投稿の見た目・文字の大きさ") : tr("テーマ（ライト・ダーク）・色と投稿の見た目"), group: "look" },
  { id: "display", title: tr("タイムラインと表示"), icon: "list", color: "#0a84ff", hint: tr("返信を出す・画像を押すまで読まない・リンクのプレビュー・足あと"), group: "look" },
  { id: "posting", title: tr("投稿"), icon: "edit", color: "#ff9f0a", hint: tr("送信の取り消し・書き直しの出し方・下書きをそろえる"), group: "look" },
  { id: "play", title: tr("音と演出"), icon: "flame", color: "#ff3d8b", hint: isWeb ? tr("効果音・演出を出す") : tr("効果音・触覚・演出を出す"), group: "look" },
  // 中身は「音と演出」にもある（前の版の URL で開けるように残す）
  { id: "effects", title: isWeb ? tr("音と演出") : tr("音・触覚・演出"), icon: "flame", color: "#ff375f", hint: isWeb ? tr("効果音・Zap の花火・流れ星") : tr("効果音・触覚の強さ・Zap の花火・流れ星"), group: "hidden", parent: "play", search: false },
  { id: "character", title: tr("のろしくんと口調"), icon: "smile", color: "#e6a800", hint: tr("ゆるキャラを出す・アプリの口調（関西弁・武士・ギャル）"), group: "hidden", parent: "play" },
  { id: "alerts", title: tr("通知"), icon: "bell", color: "#af52de", hint: tr("おやすみ時間・フォロー中だけ・キーワード・プッシュ通知"), group: "notify" },
  { id: "keyword", title: tr("キーワード通知"), icon: "search", color: "#34c759", hint: tr("言葉を含む投稿を通知に出す"), group: "hidden", parent: "alerts" },
  { id: "push", title: tr("プッシュ通知"), icon: "bell", color: "#ff3b30", hint: tr("アプリを閉じているあいだの通知"), group: "hidden", parent: "alerts" },
  { id: "dm", title: tr("DM"), icon: "mail", color: "#ff6b9a", hint: tr("既読・入力中・オンライン"), group: "notify" },
  { id: "safety", title: tr("安全（スパム対策）"), icon: "shield", color: "#30a46c", hint: tr("知らない人・スパム・通報・籠城モード"), group: "safety" },
  { id: "mute", title: tr("ミュート"), icon: "mute", color: "#7d8592", hint: tr("見たくない人・言葉"), group: "safety" },
  { id: "privacy", title: tr("プライバシーロック"), icon: "lock", color: "#3a7bd5", hint: tr("開くとき・DM を開くときに本人を確かめる"), group: "safety" },
  { id: "wallet", title: tr("ウォレット（NWC）"), icon: "zap", color: "#f7931a", hint: tr("Zap を払うウォレット・金額"), group: "money" },
  { id: "lists", title: tr("ブックマークとリスト"), icon: "bookmark", color: "#3d8bfd", hint: tr("非公開のブックマーク・人のリスト"), group: "money" },
  { id: "relays", title: tr("リレー"), icon: "server", color: "#0f9d8a", hint: tr("つなぐリレー・自分のリレー一覧・DM 用・検索用"), group: "relay" },
  { id: "nip65", title: tr("自分のリレー一覧"), icon: "globe", color: "#17a2b8", hint: tr("ほかのクライアントにも伝わる一覧（NIP-65）"), group: "hidden", parent: "relays" },
  { id: "dmRelays", title: tr("DM を受け取るリレー"), icon: "mail", color: "#5856d6", hint: tr("相手が DM を送る先（kind 10050）"), group: "hidden", parent: "relays" },
  { id: "searchRelays", title: tr("検索のリレー"), icon: "search", color: "#2f8cf0", hint: tr("さがす・キーワード通知に使うリレー（kind 10007）"), group: "hidden", parent: "relays" },
  { id: "tor", title: tr("Tor"), icon: "onion", color: "#7d4698", hint: tr("リレー・サーバーに IP アドレスを伝えない・.onion のリレー"), group: "hidden", parent: "relays" },
  { id: "blockedRelays", title: tr("使わないリレー"), icon: "close", color: "#c2410c", hint: tr("これから新しくつながないリレー（NIP-51）"), group: "hidden", parent: "relays" },
  { id: "upload", title: tr("画像・動画のアップロード"), icon: "image", color: "#e85d75", hint: tr("写真・動画を置くサーバー（Blossom）"), group: "relay" },
  { id: "about", title: tr("アプリの情報"), icon: "article", color: "#8e8e93", hint: tr("版・動いている環境・利用規約・重さの記録"), group: "other" },
  { id: "perf", title: tr("重さの記録"), icon: "sliders", color: "#6b7280", hint: tr("重いと感じたときに送る記録"), group: "hidden", parent: "about" },
];

/** ウォレットのまとまりを開いていないときに使う、変わらない値 */
const IDLE_WALLET: ReturnType<typeof useWallet.getState> = { status: "none" };

const openSection = (id: string) => router.push({ pathname: "/settings", params: { section: id } });

/** 一覧の行の右に出す、いまの値（灰色の文字。ないものは出さない） */
function ValueText({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return (
    <Txt tone="sub" className="shrink text-[14.5px]" numberOfLines={1} style={{ maxWidth: 150 }}>
      {text}
    </Txt>
  );
}

// まとまりごとの「いまの値」。行ごとに、要る置き場だけを見る（全部の行が全部の置き場を見ると、何か変わるたびに一覧ごと描き直す）
type ValueProps = { section: SettingsSectionInfo };
/** いまの値つきの行：右に灰色の文字で出し、読み上げには値として渡す */
function ValueRow({ section, text }: ValueProps & { text: string | null | undefined }) {
  return <SectionRow section={section} right={<ValueText text={text} />} valueText={text ?? undefined} />;
}
function LookValue({ section }: ValueProps) {
  const mode = usePrefs((s) => s.themeMode);
  // 初めの値（端末に合わせる）のときは出さない（行の右の値は、変えたときだけ）
  const label = mode === "system" ? undefined : THEME_MODES.find((m) => m.id === mode)?.label;
  return <ValueRow section={section} text={label ? t(label) : null} />;
}
function AlertsValue({ section }: ValueProps) {
  const on = usePrefs((s) => s.quietHours.on);
  const from = usePrefs((s) => s.quietHours.from);
  const to = usePrefs((s) => s.quietHours.to);
  return <ValueRow section={section} text={on ? t("おやすみ {from}〜{to} 時", { from, to }) : null} />;
}
function DmValue({ section }: ValueProps) {
  const read = usePrefs((s) => s.readReceipts);
  const typing = usePrefs((s) => s.typingIndicator);
  // 初め（どちらもオン）のときは出さない。変えたときだけ出す（ほかの行と同じ）
  return <ValueRow section={section} text={read && typing ? null : read || typing ? t("一部オン") : t("オフ")} />;
}
function PlayValue({ section }: ValueProps) {
  const fxOff = usePlayFlags((s) => s.fxOff);
  return <ValueRow section={section} text={fxOff ? t("演出オフ") : null} />;
}
function KeywordValue({ section }: ValueProps) {
  const n = usePrefs((s) => s.alertWords.length);
  return <ValueRow section={section} text={n > 0 ? t("{n} 個", { n }) : null} />;
}
function MuteValue({ section }: ValueProps) {
  const n = usePrefs((s) => s.mutedPubkeys.length + s.mutedWords.length);
  return <ValueRow section={section} text={n > 0 ? `${n}` : null} />;
}
function CharacterValue({ section }: ValueProps) {
  const tone = usePrefs((s) => s.appTone);
  const english = useLang() === "en";
  const label = APP_TONES.find((x) => x.id === tone)?.label;
  // 口調は日本語の画面だけなので、英語のときは出さない
  return <ValueRow section={section} text={english || tone === "normal" || !label ? null : t(label)} />;
}
function PrivacyValue({ section }: ValueProps) {
  const lock = usePrivacyLock((s) => s.mode);
  return <ValueRow section={section} text={lock === "app" ? t("開くとき") : lock === "dm" ? t("DM だけ") : null} />;
}
function SafetyValue({ section }: ValueProps) {
  const fortress = useFortressLeft();
  return <ValueRow section={section} text={fortress > 0 ? t("籠城中") : null} />;
}
function WalletValue({ section }: ValueProps) {
  const wallet = useWallet();
  return <ValueRow section={section} text={wallet.status === "ready" ? (wallet.alias ?? t("つないでいます")) : null} />;
}
function RelaysValue({ section }: ValueProps) {
  const relayMode = usePrefs((s) => s.relayMode);
  const relays = usePrefs((s) => s.relays);
  // つながっている数だけを見る（数が変わらない出入り＝ほかの人のリレーの一時的な接続では描き直さない）
  const lit = useConnectedCount(relays);
  return <ValueRow section={section} text={relayMode === "dev" ? t("開発リレー") : `${lit} / ${relays.length}`} />;
}
function TorValue({ section }: ValueProps) {
  const status = useTorState();
  return <ValueRow section={section} text={!status.enabled ? null : status.phase === "connected" ? t("つながっています") : status.phase === "failed" ? t("つながりません") : t("つないでいます")} />;
}
function BlockedValue({ section }: ValueProps) {
  const n = useBlockedRelays((s) => s.urls.length);
  return <ValueRow section={section} text={n > 0 ? t("{n} 個", { n }) : null} />;
}
function AboutValue({ section }: ValueProps) {
  return <ValueRow section={section} text={Constants.expoConfig?.version} />;
}

const SECTION_VALUES: Record<string, (p: ValueProps) => ReactNode> = {
  tor: TorValue,
  look: LookValue,
  alerts: AlertsValue,
  dm: DmValue,
  keyword: KeywordValue,
  mute: MuteValue,
  play: PlayValue,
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
        hint={t(SIGNER_LABEL[mode])}
        accessibilityHint={t("ログインのしかた・アカウントの切り替え・ログアウト")}
        accessibilityLabel={t("アカウント：{name}（{mode}）", { name, mode: t(SIGNER_LABEL[mode]) })}
        onPress={() => openSection("account")}
      />
    </Card>
  );
}

/** 訳した名前・説明のまとまり（一覧・検索・親の画面の行で使う） */
const translated = (s: SectionDef): SectionDef => ({ ...s, title: t(s.title), hint: t(s.hint) });

/** いまの値つきのまとまりへの 1 行 */
function SectionLink({ section }: { section: SectionDef }) {
  const Value = SECTION_VALUES[section.id];
  return Value ? <Value section={section} /> : <SectionRow section={section} />;
}

/** 親のまとまりの画面：一覧に出さない子のまとまりへの行（リレーの細かい一覧・重さの記録など） */
function SubSections({ parent, title, footer }: { parent: string; title?: string; footer?: string }) {
  const children = SECTIONS.filter((s) => s.parent === parent && s.search !== false).map(translated);
  if (children.length === 0) return null;
  return (
    <Card title={title} footer={footer} testID={`settings-sub-${parent}`}>
      {children.map((s) => (
        <SectionLink key={s.id} section={s} />
      ))}
    </Card>
  );
}

/** 設定のはじめの画面：いまのアカウント・まとまりごとのカード（2026-11-25 によく使う 4 つの四角はやめた。すぐ下の行と同じだった） */
const SettingsMenu = memo(function SettingsMenu({ initialQuery }: { initialQuery?: string }) {
  // 名前・説明はここで訳す（探すときも、訳した名前で当たるように）
  // 一覧に出さないまとまりも、探せば当たる（中身がほかにもあるものは除く）
  const sections = useMemo(() => SECTIONS.filter((s) => s.search !== false).map(translated), []);
  return (
    <ScrollView className="bg-page" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingBottom: 32 }}>
      {/* 設定の中を探す：打っているあいだは、一覧の代わりに当たったまとまりを出す（components/settings/SettingsSearch.tsx） */}
      <SettingsSearch sections={sections} initialQuery={initialQuery}>
        <AccountCard />
        {GROUPS.map((g) => (
          <Card key={g.id} title={t(g.title)} testID={`settings-group-${g.id}`}>
            {sections.filter((s) => s.group === g.id).map((s) => (
              <SectionLink key={s.id} section={s} />
            ))}
          </Card>
        ))}
        <Txt tone="sub" className="px-[32px] text-center text-[11.5px]">
          {`Noroshi ${Constants.expoConfig?.version ?? ""}`}
        </Txt>
      </SettingsSearch>
    </ScrollView>
  );
});

/**
 * リレーのまとまり。つながりの印は、リレーの「切れた・つながった」のたびに変わるので、この部品だけが見る
 * （画面全体で見ると、公開リレーの一時的なリレーの出入りのたびに、どのまとまりを開いていても全部の行を描き直し、
 * 押したのが遅れていた。2026-11-25 本人の「設定の画面にいると、たまにタッチしても反応が悪い」）
 */
function RelaysSection() {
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
    // .onion は正しい v3 の名前だけ。Tor をオンにしているときだけつなぐ（src/lib/relayUrl.ts）
    if (isOnionHost(parseUrl(url)?.hostname ?? "") && !isOnionRelayUrl(url)) {
      setRelayError(t(".onion のリレーの URL が正しくありません"));
      return;
    }
    // 接続のつけ外しは Services（applyRelays）がする
    prefs.addRelay(url);
    setNewRelay("");
    if (isOnionRelayUrl(url) && !torEnabledNow()) toast(t(".onion のリレーは、Tor をオンにするとつなぎます"));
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
          footer={nip65Extra.length > 0 ? t("上の一覧にないものも {n} 個つないでいます。編集は下の「自分のリレー一覧」で。", { n: nip65Extra.length }) : undefined}
        >
          <SwitchRow label={t("自分のリレー一覧（NIP-65）も使う")} hint={t("公開した一覧のリレーにもつなぎます")} value={prefs.useNip65Relays} onChange={prefs.setUseNip65Relays} />
          {nip65Extra.map((url) => (
            <RelayRow key={url} url={url} connected={isConnected(url)} />
          ))}
        </Card>
      </>
    )}
    {/* あまり触らない一覧（ほかのクライアントとそろうもの）は、ここから開く */}
    <SubSections parent="relays" title={t("くわしい設定")} />
    </>
  );
}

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

export default function SettingsScreen() {
  const { section, q } = useLocalSearchParams<{ section?: string; q?: string | string[] }>();
  countRender("SettingsScreen");
  const current = SECTIONS.find((s) => s.id === section);
  // メニューの「設定の中をさがす」から渡された言葉（同じ名前が 2 つ書かれると配列で届くので、文字列だけを使う）
  const initialQuery = typeof q === "string" ? q.slice(0, 60) : undefined;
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
  // 編集の土台にするので、署名を確かめたものだけを使う（偽の一覧を土台に、自分の署名で公開しない）
  const relayListEvent = useVerified(useNDKSessionEvent(NDKKind.RelayList), me);
  const dmRelayEvent = useVerified(useNDKSessionEvent(NDKKind.DirectMessageReceiveRelayList), me);
  // ウォレットの残高などは、ウォレットのまとまりを開いているときだけ見る（ほかのまとまりを開いているあいだ、届くたびに描き直さない）
  const wallet = useWallet((st) => (current?.id === "wallet" ? st : IDLE_WALLET));
  const [nwc, setNwc] = useState("");
  const [word, setWord] = useState("");
  const [alertWord, setAlertWord] = useState("");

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

  /** キーワード通知の言葉を足す。上限・重複は知らせる（黙って捨てない） */
  const addAlertWord = () => {
    const w = alertWord.trim();
    if (!w) return;
    if (prefs.alertWords.length >= MAX_ALERT_WORDS) {
      feedback.error();
      toast(t("言葉は {n} 個までです。使っていない言葉を外してから足してください", { n: MAX_ALERT_WORDS }), "error");
      return;
    }
    if (prefs.alertWords.some((x) => x.toLowerCase() === w.toLowerCase())) {
      feedback.error();
      toast(t("「{w}」はもう入っています", { w }), "error");
      return;
    }
    prefs.addAlertWord(w);
    setAlertWord("");
    feedback.tap();
    toast(t("「{w}」を通知する言葉に足しました", { w }));
  };

  const addMutedWord = () => {
    if (!word.trim()) return;
    prefs.addMutedWord(word);
    setWord("");
  };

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
            // 見せたら「控えていない」の札は外す（控えるかどうかは本人に任せる）
            if (me) markTip(me, "keyNotBackedUp", false);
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

  /** おやすみ時間の始まり・終わりの時を選ぶ */
  const chooseQuietHour = (end: "from" | "to") =>
    openSheet({
      title: end === "from" ? t("おやすみ時間の始まり") : t("おやすみ時間の終わり"),
      items: Array.from({ length: 24 }, (_, h) => ({
        label: t("{h} 時", { h }),
        icon: (prefs.quietHours[end] === h ? "check" : "clock") as IconName,
        tone: prefs.quietHours[end] === h ? ("accent" as const) : undefined,
        onPress: () => prefs.setQuietHours({ ...prefs.quietHours, [end]: h }),
      })),
    });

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
    <ScreenFrame tone="page">
      <KeyboardAvoidingView className="flex-1" behavior={scrollKeyboardAvoidBehavior}>
        <Window title={current ? t(current.title) : t("設定")} onClose={goBack}>
          {current ? (
          <GroupTitle.Provider value={false}>
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" className="bg-page" contentContainerStyle={{ paddingTop: 18, paddingBottom: 28 }}>
            {show("look") ? (
              <>
                {/* いちばんよく変える明るさと、色と投稿の見た目（見本を見ながら選ぶ画面 app/look.tsx）を上に */}
                <Card footer={t("見本を見ながら、投稿の並べ方・ボタン・メインの色・プロフィールの形を選べます。")}>
                  <ChoiceRow
                    label={t("明るさ")}
                    title={t("テーマ")}
                    options={THEME_MODES.map((m) => ({ id: m.id, label: t(m.label), desc: m.id === "system" ? t("端末のダークモードに合わせて切り替えます") : undefined }))}
                    value={prefs.themeMode}
                    onChange={(id) => prefs.setThemeMode(id)}
                  />
                  <Row
                    icon="smile"
                    label={t("色と投稿の見た目")}
                    value={lookName}
                    accessibilityLabel={t("色と投稿の見た目（いまは {name}）", { name: lookName })}
                    onPress={() => router.push("/look")}
                  />
                </Card>
                {/* 文字の大きさ（パソコンとブラウザだけ。iPhone・Android は端末の設定に従う） */}
                {isWeb ? <TextSizeChoice /> : null}
                {wide ? (
                  <Card title={t("列の幅")} footer={t("左のメニュー・真ん中・右の列の右の端にあるつまみを、左右に引くと幅を変えられます。")}>
                    <Row
                      icon="sliders"
                      label={t("元の幅に戻す")}
                      value={[prefs.layout.nav, prefs.layout.column, prefs.layout.rail].join(t("・"))}
                      chevron={false}
                      onPress={() => {
                        feedback.tap();
                        prefs.setLayout(DEFAULT_LAYOUT);
                      }}
                    />
                  </Card>
                ) : null}
                {/* かんたん表示（lib/simpleMode.ts）：はじめのうちはメニュー・見出しの機能をしぼる */}
                <Card title={t("かんたん表示")} footer={t("自動では、フォローが 10 人になるまでメニューの機能をしぼり、見出しの表示をすっきりさせます。")}>
                  <ChoiceRow
                    label={t("かんたん表示")}
                    options={[
                      { id: "auto", label: t("自動") },
                      { id: "on", label: t("いつも") },
                      { id: "off", label: t("使わない") },
                    ]}
                    value={prefs.simpleMode}
                    onChange={(id) => prefs.setSimpleMode(id)}
                  />
                </Card>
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
                {/* 投稿の翻訳（本文の下の「翻訳する」・自動で訳す。components/note/TranslateSettings.tsx） */}
                <TranslateSettings />
              </>
            ) : null}

            {show("display") ? (
              <>
                <Card title={t("リアクション")} footer={t("枠つきのボタンでは、＋ の長押しで付きます。")}>
                  <Row
                    label={t("ワンタップで付けるリアクション")}
                    hint={t("ハート・写真のダブルタップで付くもの")}
                    onPress={openQuickReactionChooser}
                    right={
                      <View className="h-[34px] w-[34px] items-center justify-center rounded-full bg-chip">
                        <ReactionGlyph label={prefs.quickReaction.label === "+" ? "❤️" : prefs.quickReaction.label} url={prefs.quickReaction.url} size={18} />
                      </View>
                    }
                  />
                </Card>
                <Card title={t("タイムライン")}>
                  <SwitchRow label={t("フォローの TL に返信も出す")} hint={t("オフにすると、ほかの人あての返信を隠します")} value={prefs.showReplies} onChange={prefs.setShowReplies} />
                </Card>
                {/* Amethyst・動画と写真：通信を減らしたい人向け */}
                <Card title={t("通信を減らす")}>
                  <SwitchRow label={t("画像を押すまで読まない")} hint={t("押した画像だけを読みます")} value={prefs.imagesOnTap} onChange={prefs.setImagesOnTap} />
                  <SwitchRow label={t("動画を押すまで読まない")} hint={t("表紙（サムネイル）も読みません")} value={prefs.videosOnTap} onChange={prefs.setVideosOnTap} />
                  <SwitchRow label={t("リンクのプレビュー")} hint={t("題名と画像を出します（相手のサイトに接続します）")} value={prefs.linkPreviews} onChange={prefs.setLinkPreviews} />
                </Card>
                <Card title={t("相手に知らせること")} footer={t("どちらも、秘密鍵でログインしているときだけです。その人にだけ暗号化して知らせます。")}>
                  <SwitchRow label={t("足あとを残す")} hint={t("プロフィールを 3 秒ほど見ると知らせます")} value={prefs.leaveFootprints} onChange={prefs.setLeaveFootprints} />
                  <SwitchRow label={t("Kemuri を見たことを知らせる")} hint={t("オフにすると「見た人」に出ません")} value={prefs.storyViews} onChange={prefs.setStoryViews} />
                </Card>
              </>
            ) : null}

            {show("effects") ? (
              <>
                <Card title={isWeb ? t("音") : t("音と触覚")} footer={t("マナーモード中は鳴りません。")}>
                  <SwitchRow label={t("効果音")} hint={t("送ったとき・Zap・通知のときだけ鳴ります")} value={prefs.sound} onChange={prefs.setSound} />
                  {isWeb ? null : <HapticChoice />}
                </Card>
                <Card title={t("演出")} footer={t("ホームを開いているあいだだけ動きます。ホームの空を長押しすると、花火と流れ星を試せます。")}>
                  <SwitchRow label={t("Zap で空に花火")} hint={t("金額が大きいほど大きく。朝・昼は紙吹雪")} value={prefs.zapFireworks} onChange={prefs.setZapFireworks} />
                  <SwitchRow label={t("新しいブロックで流れ星")} hint={t("1 分ごとに mempool.space で確かめます")} value={prefs.blockMeteors} onChange={prefs.setBlockMeteors} />
                </Card>
              </>
            ) : null}

            {show("play") ? (
              <PlaySettings extra={<SubSections parent="play" />} />
            ) : null}
            {show("character") ? <CharacterSettings /> : null}
            {show("posting") ? <PostingSettings /> : null}

            {show("account") ? (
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
                          <RowLine inset={66} />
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
            ) : null}

            {show("wallet") ? (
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
            ) : null}

            {show("alerts") ? (
              <>
                <Card title={t("音と振動")} footer={t("この時間は、通知・DM の音と振動、Mac の通知を止めます（「通知」タブには届きます）。")}>
                  <SwitchRow label={t("おやすみ時間")} hint={t("決めた時間は静かにします")} value={prefs.quietHours.on} onChange={(on) => prefs.setQuietHours({ ...prefs.quietHours, on })} />
                  {prefs.quietHours.on ? (
                    <>
                      <Row icon="clock" label={t("始まり")} value={t("{h} 時", { h: prefs.quietHours.from })} accessibilityLabel={t("おやすみ時間の始まり：{h} 時", { h: prefs.quietHours.from })} onPress={() => chooseQuietHour("from")} />
                      <Row icon="clock" label={t("終わり")} value={t("{h} 時", { h: prefs.quietHours.to })} accessibilityLabel={t("おやすみ時間の終わり：{h} 時", { h: prefs.quietHours.to })} onPress={() => chooseQuietHour("to")} />
                    </>
                  ) : null}
                </Card>
                <Card title={t("通知に出す人")} footer={t("Zap・キーワード・投稿の通知は出します。会話ごとの通知は、投稿の「⋯」で切れます。")}>
                  <SwitchRow
                    label={t("フォローしている人からの通知だけ")}
                    hint={t("知らない人の反応を出しません")}
                    value={prefs.alertsFollowingOnly}
                    onChange={prefs.setAlertsFollowingOnly}
                  />
                </Card>
                {/* 切った会話があるときだけ（0 件の、押しても何もできない行を出さない） */}
                {prefs.mutedThreads.length > 0 ? (
                  <Card title={t("通知を切った会話")} footer={t("投稿の「⋯」・通知の長押しの「この会話の通知を切る」で切れます（この端末だけ）。")}>
                    <Row
                      label={t("通知を切った会話：{n} 件", { n: prefs.mutedThreads.length })}
                      right={
                        <Button
                          size="sm"
                          label={t("すべて戻す")}
                          onPress={() => {
                            prefs.setThreadMuted([...prefs.mutedThreads], false);
                            toast(t("会話の通知をすべて戻しました"));
                          }}
                        />
                      }
                    />
                  </Card>
                ) : null}
                <SubSections parent="alerts" title={t("ほかの通知")} />
              </>
            ) : null}

            {show("dm") ? <DmReceiptSettings /> : null}
            {show("dm") ? <PresenceSettings /> : null}
            {show("keyword") ? (
              <Card
                title={t("通知する言葉")}
                footer={t("この言葉を含む投稿を、フォローしていない人のものでも「通知」の「言葉」に出します（{n} / {max} 個）。", { n: prefs.alertWords.length, max: MAX_ALERT_WORDS })}
                more={t("アプリを開いているあいだの新着と、検索リレー（NIP-50）で見つかったこの 1 日の投稿です。")}
              >
                <Block>
                  <View className="flex-row items-center gap-[8px]">
                    <View className="min-w-0 flex-1">
                      <TextField
                        value={alertWord}
                        onChangeText={setAlertWord}
                        placeholder={t("知りたい言葉")}
                        accessibilityLabel={t("通知する言葉")}
                        returnKeyType="done"
                        onSubmitEditing={addAlertWord}
                      />
                    </View>
                    <Button icon="plus" label={t("足す")} variant="accent" disabled={!alertWord.trim()} onPress={addAlertWord} />
                  </View>
                  {prefs.alertWords.length > 0 ? (
                    <ButtonRow>
                      {prefs.alertWords.map((w) => (
                        <Button
                          key={w}
                          label={`${w} ×`}
                          size="sm"
                          icon="bell"
                          accessibilityHint={t("押すと外します")}
                          onPress={() => {
                            feedback.tap();
                            prefs.removeAlertWord(w);
                          }}
                        />
                      ))}
                    </ButtonRow>
                  ) : (
                    <Footnote>{t("まだ言葉はありません。")}</Footnote>
                  )}
                </Block>
              </Card>
            ) : null}

            {show("mute") ? (
              <>
                <Card title={t("ミュートする言葉")} footer={t("この言葉を含む投稿を隠します。")}>
                  <Block>
                    <View className="flex-row items-center gap-[8px]">
                      <View className="min-w-0 flex-1">
                        <TextField value={word} onChangeText={setWord} placeholder={t("隠したい言葉")} accessibilityLabel={t("ミュートする言葉")} returnKeyType="done" onSubmitEditing={addMutedWord} />
                      </View>
                      <Button icon="plus" label={t("足す")} variant="accent" disabled={!word.trim()} onPress={addMutedWord} />
                    </View>
                    {prefs.mutedWords.length > 0 ? (
                      <ButtonRow>
                        {prefs.mutedWords.map((w) => (
                          <Button
                            key={w}
                            label={`${w} ×`}
                            size="sm"
                            accessibilityHint={t("押すと外します")}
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
                <Card title={t("ミュートした人")} footer={t("投稿の「⋯」・プロフィールからミュートできます。NIP-51 のミュート一覧の人も隠します。")}>
                  {prefs.mutedPubkeys.length > 0 ? (
                    prefs.mutedPubkeys.map((p) => <MutedUser key={p} pubkey={p} onUnmute={() => prefs.toggleMutedPubkey(p)} />)
                  ) : (
                    <Row label={t("まだいません")} tone="sub" />
                  )}
                </Card>
                {prefs.hideRepostsOf.length > 0 ? (
                  <Card title={t("リポストを非表示にした人")}>
                    {prefs.hideRepostsOf.map((p) => (
                      <MutedUser key={`rp:${p}`} pubkey={p} what={t("リポストの非表示")} onUnmute={() => prefs.setHideReposts(p, false)} />
                    ))}
                  </Card>
                ) : null}
                <MuteSyncSettings />
              </>
            ) : null}

            {show("lists") ? <ListsSettings /> : null}

            {show("safety") ? <SafetySettings /> : null}
            {show("privacy") ? <PrivacySettings /> : null}

            {show("relays") ? <RelaysSection /> : null}

            {show("nip65") ? (
              <Card
                title={t("自分のリレー一覧（NIP-65）")}
                footer={t("札（read+write）を押すと、read / write を切り替えられます。")}
                more={t("あなたの投稿を読む・書くリレーの一覧です。ほかのクライアントも、この一覧を見てあなたの投稿を探します。")}
              >
                <RelayListEditor initial={nip65} withMarkers canSign={canSign} onPublish={(list) => publishRelayList(list, relayListEvent?.created_at)} />
              </Card>
            ) : null}

            {show("dmRelays") ? (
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
            ) : null}

            {show("tor") ? <TorSettings /> : null}
            {show("blockedRelays") ? <BlockedRelaysSettings /> : null}
            {show("searchRelays") ? <SearchRelaySettings /> : null}

            {show("push") ? (
              pushConfigured() ? (
                <Card title={t("届ける通知")} footer={t("通知サーバー：{url}", { url: NOTIFY_SERVER_URL })}>
                  {NOTIFY_TYPES.map((type) => (
                    <SwitchRow key={type} label={t(NOTIFY_LABEL[type])} value={prefs.notify[type]} onChange={(v) => prefs.setNotify(type, v)} />
                  ))}
                </Card>
              ) : (
                <Card
                  title={t("アプリを閉じているあいだの通知")}
                  footer={
                    isWeb
                      ? t("Web 版は、このページを開いているあいだだけ「通知」に新着が出ます（ブラウザのプッシュ通知は使いません）。")
                      : t("アプリを開いているあいだの通知は「通知」タブで見られます。")
                  }
                  more={t("自分で通知サーバーを動かせる方は、ntfy というアプリで受け取れます（Noroshi のソースコードの server/ フォルダと docs/development.md の 4 章にやり方があります）。")}
                >
                  <Row icon="bell" label={t("プッシュ通知は準備中です")} hint={t("いまは、アプリを開いているあいだだけ届きます")} />
                  {__DEV__ ? <Row icon="external" label={t("ntfy の使い方")} accessibilityRole="link" onPress={() => openUrl("https://docs.ntfy.sh/subscribe/phone/")} /> : null}
                </Card>
              )
            ) : null}

            {show("upload") ? (
              <>
                <Card title={t("アップロード先")} footer={t("アップロードしたものは誰でも見られます。写真は書き出し直すので、撮影場所などの情報は付きません。")} more={t("投稿画面の画像ボタンで選んだ写真・動画を、このサーバー（Blossom）に置いて、URL を本文に入れます。")}>
                  <Block>
                    <MediaServerField />
                  </Block>
                </Card>
                <BlossomListSettings />
              </>
            ) : null}

            {show("perf") ? (
              <Card title={t("重さの記録")} footer={t("重いと感じたら、少し使ってから「記録をコピー」を押して、そのまま貼って送ってください。")} more={t("届いたイベントの数・リレーの名前・画面が止まった時間などです。投稿の本文や相手の公開鍵は入りません。")}>
                <Diagnostics />
              </Card>
            ) : null}

            {show("about") ? (
              <>
                <Card title={t("このアプリ")} footer={t("不具合を伝えるときは、この画面のスクリーンショットを添えてください。")}>
                  <BootLog />
                  {Platform.OS !== "web" ? <CheckUpdate /> : null}
                </Card>
                <Card>
                  <Row icon="article" label={t("利用規約")} onPress={() => router.push({ pathname: "/legal", params: { doc: "terms" } })} />
                  <Row icon="lock" label={t("プライバシーポリシー")} onPress={() => router.push({ pathname: "/legal", params: { doc: "privacy" } })} />
                  {DEVELOPER_PUBKEY ? (
                    <Row icon="user" label={t("開発者に連絡する（Nostr）")} onPress={() => router.push(`/user/${DEVELOPER_PUBKEY}`)} />
                  ) : null}
                  {DEVELOPER_MAIL ? (
                    <Row
                      icon="mail"
                      label={t("開発者に連絡する（メール）")}
                      value={DEVELOPER_MAIL}
                      accessibilityRole="link"
                      onPress={() => openUrl(`mailto:${DEVELOPER_MAIL}?subject=Noroshi`)}
                    />
                  ) : null}
                </Card>
                <SubSections parent="about" />
              </>
            ) : null}
          </ScrollView>
          </GroupTitle.Provider>
          ) : (
            <SettingsMenu key={initialQuery ?? ""} initialQuery={initialQuery} />
          )}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
