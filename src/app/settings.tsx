// 設定の画面。section がなければ一覧（components/settings/SettingsMenu.tsx）、あればそのまとまりだけを開く。
// まとまりの表は components/settings/settingsSections.ts、中身は components/settings/sections/ など
import { useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { KeyboardAvoidingView, ScrollView } from "react-native";

import { ScreenFrame } from "@/components/ScreenFrame";
import { CharacterSettings } from "@/components/settings/CharacterSettings";
import { GroupTitle } from "@/components/settings/parts";
import { PlaySettings } from "@/components/settings/PlaySettings";
import { PostingSettings } from "@/components/settings/PostingSettings";
import { SafetySettings } from "@/components/settings/SafetySettings";
import { SECTIONS } from "@/components/settings/settingsSections";
import { SettingsMenu } from "@/components/settings/SettingsMenu";
import { AboutSection, PerfSection } from "@/components/settings/sections/AboutSection";
import { AccountSection } from "@/components/settings/sections/AccountSection";
import { DisplaySection, EffectsSection, LookSection } from "@/components/settings/sections/LookSection";
import { MuteSection } from "@/components/settings/sections/MuteSection";
import { AlertsSection, KeywordSection, PushSection } from "@/components/settings/sections/NotifySection";
import { DmRelaysSection, Nip65Section, RelaysSection, UploadSection } from "@/components/settings/sections/RelaysSection";
import { WalletSection } from "@/components/settings/sections/WalletSection";
import { Window } from "@/components/Window";
import { scrollKeyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { t } from "@/i18n";
import { goBack } from "@/lib/nav";
import { loadWallet } from "@/nostr/wallet";
// Amethyst・アカウントと安全：プライバシーロック・使わないリレー（NIP-51 kind 10006）
import { PrivacySettings } from "@/components/privacy/PrivacySettings";
import { BlockedRelaysSettings } from "@/components/settings/BlockedRelays";
// Amethyst・リスト：非公開のブックマーク・人のリスト・検索のリレー
import { ListsSettings, SearchRelaySettings } from "@/components/settings/ListSyncSettings";

export default function SettingsScreen() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const current = SECTIONS.find((s) => s.id === section);
  const show = (id: string) => current?.id === id;

  useEffect(() => {
    loadWallet();
  }, []);

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={scrollKeyboardAvoidBehavior}>
        <Window title={current ? t(current.title) : t("設定")} onClose={goBack}>
          {current ? (
          <GroupTitle.Provider value={false}>
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" className="bg-page" contentContainerStyle={{ paddingTop: 18, paddingBottom: 28 }}>
            {show("look") ? <LookSection /> : null}
            {show("display") ? <DisplaySection /> : null}
            {show("effects") ? <EffectsSection /> : null}
            {show("play") ? <PlaySettings /> : null}
            {show("character") ? <CharacterSettings /> : null}
            {show("posting") ? <PostingSettings /> : null}
            {show("account") ? <AccountSection /> : null}
            {show("wallet") ? <WalletSection /> : null}
            {show("alerts") ? <AlertsSection /> : null}
            {show("keyword") ? <KeywordSection /> : null}
            {show("mute") ? <MuteSection /> : null}
            {show("lists") ? <ListsSettings /> : null}
            {show("safety") ? <SafetySettings /> : null}
            {show("privacy") ? <PrivacySettings /> : null}
            {show("relays") ? <RelaysSection /> : null}
            {show("nip65") ? <Nip65Section /> : null}
            {show("dmRelays") ? <DmRelaysSection /> : null}
            {show("blockedRelays") ? <BlockedRelaysSettings /> : null}
            {show("searchRelays") ? <SearchRelaySettings /> : null}
            {show("push") ? <PushSection /> : null}
            {show("upload") ? <UploadSection /> : null}
            {show("perf") ? <PerfSection /> : null}
            {show("about") ? <AboutSection /> : null}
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
