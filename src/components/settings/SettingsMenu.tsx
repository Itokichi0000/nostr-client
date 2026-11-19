// 設定のはじめの画面：いまのアカウント・よく使うまとまり・まとまりごとのカード（行の右にいまの値）。
// まとまりの表は settingsSections.ts
import { useProfileValue } from "@nostr-dev-kit/react";
import Constants from "expo-constants";
import { router } from "expo-router";
import { useMemo, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { MOTION, Squish } from "@/components/motion";
import { useFortressLeft } from "@/components/settings/SafetySettings";
import { Card, IconTile, Row, useIsConnected } from "@/components/settings/parts";
import { GROUPS, QUICK, SECTIONS } from "@/components/settings/settingsSections";
// Amethyst・細かい動き（書く）：設定の中を探す
import { SectionRow, SettingsSearch } from "@/components/settings/SettingsSearch";
import { Txt } from "@/components/Txt";
import { t, useLang } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { usePlayFlags } from "@/lib/play/flags";
import { usePrefs } from "@/lib/prefs";
import { usePrivacyLock } from "@/lib/privacyLock";
import { APP_TONES } from "@/lib/tone";
import { SIGNER_LABEL, useAccount, useSignerMode } from "@/nostr/account";
import { useBlockedRelays } from "@/nostr/blockedRelays";
import { useWallet } from "@/nostr/wallet";
import { useTheme } from "@/theme/ThemeProvider";
import { THEME_MODES } from "@/theme/themes";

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
  const label = THEME_MODES.find((m) => m.id === mode)?.label;
  return <ValueText text={label ? t(label) : null} />;
}
function AlertsValue() {
  const on = usePrefs((s) => s.quietHours.on);
  const from = usePrefs((s) => s.quietHours.from);
  const to = usePrefs((s) => s.quietHours.to);
  return <ValueText text={on ? t("おやすみ {from}〜{to} 時", { from, to }) : null} />;
}
function PlayValue() {
  const fxOff = usePlayFlags((s) => s.fxOff);
  return <ValueText text={fxOff ? t("演出オフ") : null} />;
}
function KeywordValue() {
  const n = usePrefs((s) => s.alertWords.length);
  return <ValueText text={n > 0 ? t("{n} 個", { n }) : null} />;
}
function MuteValue() {
  const n = usePrefs((s) => s.mutedPubkeys.length + s.mutedWords.length);
  return <ValueText text={n > 0 ? `${n}` : null} />;
}
function CharacterValue() {
  const tone = usePrefs((s) => s.appTone);
  const english = useLang() === "en";
  const label = APP_TONES.find((x) => x.id === tone)?.label;
  // 口調は日本語の画面だけなので、英語のときは出さない
  return <ValueText text={english || tone === "normal" || !label ? null : t(label)} />;
}
function PrivacyValue() {
  const lock = usePrivacyLock((s) => s.mode);
  return <ValueText text={lock === "app" ? t("開くとき") : lock === "dm" ? t("DM だけ") : t("オフ")} />;
}
function SafetyValue() {
  const fortress = useFortressLeft();
  return <ValueText text={fortress > 0 ? t("籠城中") : null} />;
}
function WalletValue() {
  const wallet = useWallet();
  return <ValueText text={wallet.status === "ready" ? (wallet.alias ?? t("つないでいます")) : t("なし")} />;
}
function RelaysValue() {
  const relayMode = usePrefs((s) => s.relayMode);
  const relays = usePrefs((s) => s.relays);
  const isConnected = useIsConnected();
  return <ValueText text={relayMode === "dev" ? t("開発リレー") : `${relays.filter(isConnected).length} / ${relays.length}`} />;
}
function BlockedValue() {
  const n = useBlockedRelays((s) => s.urls.length);
  return <ValueText text={n > 0 ? t("{n} 個", { n }) : null} />;
}
function AboutValue() {
  return <ValueText text={Constants.expoConfig?.version} />;
}

const SECTION_VALUES: Record<string, () => ReactNode> = {
  look: LookValue,
  alerts: AlertsValue,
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

const QUICK_TILE = { flex: 1, minWidth: 0 } as const;

/** よく使うまとまり：横に 4 つ並べた大きな四角 */
function QuickTiles() {
  const { colors } = useTheme();
  const english = useLang() === "en";
  return (
    <View className="mx-[16px] mb-[22px] flex-row gap-[8px]">
      {QUICK.map((q) => {
        const sec = SECTIONS.find((s) => s.id === q.id);
        if (!sec) return null;
        return (
          <Squish
            key={q.id}
            accessibilityRole="button"
            accessibilityLabel={t("{label}（よく使う設定）", { label: t(q.label) })}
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
              {english && q.en ? q.en : t(q.label)}
            </Txt>
          </Squish>
        );
      })}
    </View>
  );
}

/** 設定のはじめの画面：いまのアカウント・よく使うもの・まとまりごとのカード */
export function SettingsMenu() {
  // 名前・説明はここで訳す（探すときも、訳した名前で当たるように）
  const sections = useMemo(() => SECTIONS.map((s) => ({ ...s, title: t(s.title), hint: t(s.hint) })), []);
  return (
    <ScrollView className="bg-page" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: 32 }}>
      {/* 設定の中を探す：打っているあいだは、一覧の代わりに当たったまとまりを出す（components/settings/SettingsSearch.tsx） */}
      <SettingsSearch sections={sections}>
        <AccountCard />
        <QuickTiles />
        {GROUPS.map((g) => (
          <Card key={g.id} title={t(g.title)} testID={`settings-group-${g.id}`}>
            {sections.filter((s) => s.group === g.id).map((s) => {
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
