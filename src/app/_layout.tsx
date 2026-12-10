import "@/global.css";

import { MPLUSRounded1c_700Bold, MPLUSRounded1c_800ExtraBold } from "@expo-google-fonts/m-plus-rounded-1c";
import { NDKKind } from "@nostr-dev-kit/ndk";
import { useNDK, useNDKInit } from "@nostr-dev-kit/react";
import { useFonts } from "expo-font";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useLayoutEffect, useState } from "react";
import { LogBox, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { WindowInsetsProvider } from "@/hooks/useWindowInsets";

import { DesktopIntegration } from "@/components/DesktopIntegration";
import { FxLayer } from "@/components/fx/FxLayer";
import { BootSound } from "@/components/scene2/BootSound";
import { ActionSheetHost } from "@/components/overlay/ActionSheet";
import { ToastHost } from "@/components/overlay/Toast";
import { UnlockPrompt } from "@/components/overlay/UnlockPrompt";
import { GlobalKeys } from "@/components/GlobalKeys";
import { ErrorMascot } from "@/components/mascot/ErrorMascot";
import { WideFrame } from "@/components/WideFrame";
import { AppUpdates } from "@/lib/appUpdates";
import { desktop } from "@/lib/desktop";
import { say } from "@/lib/tone";
import { applyLangPref, t, useLang } from "@/i18n";
import { usePrefs } from "@/lib/prefs";
import { accountReady, useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { CONNECT_TIMEOUT_MS, startRelayWatchdog } from "@/nostr/relayHealth";
import { Services } from "@/nostr/Services";
import { useSessionMonitor } from "@/nostr/sessionMonitor";
import { sessionStorage } from "@/nostr/sessionStorage";
import { ThemeProvider, useTheme } from "@/theme/ThemeProvider";
import { THEMES } from "@/theme/themes";
// Amethyst・アカウントと安全：プライバシーロックの覆いと、使わないリレー（NIP-51 kind 10006）をつなぐ前の判断に足す
import { PrivacyLock } from "@/components/privacy/PrivacyLock";
import "@/nostr/blockedRelays";
// 細かい動き：パソコンでアイコンだけのボタンにマウスを乗せると、説明（title）を出す
import "@/lib/webTitles";

SplashScreen.preventAutoHideAsync().catch(() => {});

// NIP-05 が確かめられないのはよくあること（プロフィールでは打ち消し線で示す）。開発中の赤い表示は出さない
LogBox.ignoreLogs(["Failed to fetch NIP05"]);

/** フォントの読み込みがこれ以上かかったら、システムフォントのまま先に画面を出す（起動画面で止まらないように） */
const FONT_TIMEOUT_MS = 4000;

/**
 * 保存済みのログインを読み込み、フォロー（kind 3）・プロフィール（kind 0）・リレー一覧（kind 10002）・
 * DM 用リレー（kind 10050）・ミュート一覧（kind 10000）を購読し続ける
 */
function NostrSession() {
  // 元の useNDKSessionMonitor と同じ見張り。_layout ごと作り直されても、保存したログインを読み直さない（nostr/sessionMonitor.ts）
  useSessionMonitor(sessionStorage, {
    profile: true,
    follows: true,
    monitor: [NDKKind.Contacts, NDKKind.RelayList, NDKKind.DirectMessageReceiveRelayList, NDKKind.MuteList],
  });
  return null;
}

function Shell() {
  const theme = useTheme();
  const pubkey = useAccount((s) => s.pubkey);

  return (
    <View style={{ flex: 1 }}>
      <StatusBar style={theme.light ? "dark" : "light"} />
      <WideFrame nav={!!pubkey}>
        <Stack
          screenOptions={{
            headerShown: false,
            animation: "default",
            gestureEnabled: true,
            contentStyle: { backgroundColor: theme.colors.panel },
            // iPhone・Android：上に別の画面を開いているあいだ、下に残った画面は描き直さない（戻ったときに追いつく）
            freezeOnBlur: Platform.OS !== "web",
          }}
        >
          <Stack.Protected guard={!!pubkey}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="thread/[id]" />
            <Stack.Screen name="user/[pubkey]" />
            <Stack.Screen name="tag/[tag]" />
            <Stack.Screen name="search" />
            <Stack.Screen name="profile-edit" />
            <Stack.Screen name="saved" />
            <Stack.Screen name="footprints" />
            <Stack.Screen name="article/[naddr]" />
            <Stack.Screen name="qr/[pubkey]" />
            <Stack.Screen name="meet/[npub]" />
            <Stack.Screen name="account-add" />
            <Stack.Screen name="reactions/[id]" />
            <Stack.Screen name="spread/[id]" />
            <Stack.Screen name="follows/[pubkey]" />
            <Stack.Screen name="highlights" />
            <Stack.Screen name="constellation" />
            <Stack.Screen name="settings" />
            <Stack.Screen name="look" />
            <Stack.Screen name="compose" options={{ presentation: "modal" }} />
            <Stack.Screen name="dm/[pubkey]" />
            <Stack.Screen name="dm/new-group" />
            <Stack.Screen name="dm/new-poll" />
            <Stack.Screen name="dm/group-settings" />
            <Stack.Screen name="dm-share" />
            <Stack.Screen name="scheduled" />
            <Stack.Screen name="communities" />
            <Stack.Screen name="community/[naddr]" />
            <Stack.Screen name="community-new" />
            <Stack.Screen name="drafts" />
            <Stack.Screen name="live" />
            <Stack.Screen name="live-new" />
            <Stack.Screen name="events" />
            {/* 左の端から右へはらうのは「前の人」（iOS の戻る操作にしない。閉じるのは下へはらう） */}
            <Stack.Screen name="story/[pubkey]" options={{ animation: "fade", gestureEnabled: false, contentStyle: { backgroundColor: "#000" } }} />
            <Stack.Screen name="highlight/[naddr]" options={{ animation: "fade", gestureEnabled: false, contentStyle: { backgroundColor: "#000" } }} />
            <Stack.Screen name="story-new" />
            <Stack.Screen name="story-reshare" />
            <Stack.Screen name="story-archive" />
            <Stack.Screen name="badges" />
            {/* バッジ（NIP-58）：1 つのバッジの画面と、その人のバッジの一覧 */}
            <Stack.Screen name="badge/[naddr]" />
            <Stack.Screen name="user-badges/[pubkey]" />
            <Stack.Screen name="close-friends" />
            <Stack.Screen name="map/[id]" />
            <Stack.Screen name="discover" />
            <Stack.Screen name="web" />
            <Stack.Screen name="site/[id]" />
            <Stack.Screen name="groups" />
            <Stack.Screen name="home-feeds" />
            <Stack.Screen name="stamps" />
            <Stack.Screen name="group/[id]" />
            {/* 絵文字パック・おすすめのフィード（DVM）・公開のチャンネル（Amethyst・絵文字とフィード） */}
            <Stack.Screen name="emoji-packs" />
            <Stack.Screen name="emoji-pack/[naddr]" />
            <Stack.Screen name="dvm-feeds" />
            <Stack.Screen name="dvm-feed/[pubkey]" />
            <Stack.Screen name="channels" />
            <Stack.Screen name="channel/[id]" />
            {/* 季節と行事・神社（まとまり 3・4） */}
            {/* Amethyst・アカウントと安全 */}
            <Stack.Screen name="vanish" />
            <Stack.Screen name="relay-info" />
            <Stack.Screen name="inspect/[id]" />
            {/* Amethyst・動画と写真：ライブ配信をアプリの中で見る（NIP-53） */}
            <Stack.Screen name="stream/[naddr]" />
            {/* 音声ルーム（声で話す部屋。Nostr Nests と同じ形の kind 30312） */}
            <Stack.Screen name="audio-rooms" />
            <Stack.Screen name="audio-room-new" />
            <Stack.Screen name="audio-room/[naddr]" />
            {/* 落書き：描く過程の再生（components/draw） */}
            {/* ショート動画（遊び機能）：黒い地の全画面 */}
            <Stack.Screen name="shorts" options={{ contentStyle: { backgroundColor: "#000" } }} />
            <Stack.Screen
              name="zap"
              options={{ presentation: "formSheet", sheetAllowedDetents: [0.75], sheetCornerRadius: 22 }}
            />
          </Stack.Protected>
          <Stack.Protected guard={!pubkey}>
            <Stack.Screen name="login" />
          </Stack.Protected>
          {/* 利用規約・プライバシーポリシーは、ログインの前にも読む */}
          <Stack.Screen name="legal" />
        </Stack>
      </WideFrame>
      {/* 演出レイヤー（煙・火・紙吹雪・絵文字の雨・コイン）。呼び出し口は components/fx/fxBus.ts の playFx */}
      <FxLayer />
      {/* 遊び機能（初期オフ）：アプリを開いたときの起動音 */}
      <BootSound />
      <ToastHost />
      <ActionSheetHost />
      <UnlockPrompt />
      <PrivacyLock />
      {pubkey ? <GlobalKeys /> : null}
    </View>
  );
}

export default function RootLayout() {
  // Web 版では同梱の TTF（1 つ 3.5MB、2 つで 7MB）を読まず、public/index.html の Google Fonts（必要な文字の分だけ届く woff2）を使う。
  // iPhone 版はアプリに同梱してあるので通信は要らない
  const [fontsLoaded, fontError] = useFonts(Platform.OS === "web" ? {} : { MPLUSRounded1c_800ExtraBold, MPLUSRounded1c_700Bold });
  const [fontTimedOut, setFontTimedOut] = useState(false);
  const initNDK = useNDKInit();
  const ndkReady = useNDK().ndk === ndk;
  // 画面の言葉（src/i18n）。変えたら画面（Shell）を作り直して、すべての文を新しい言葉で描く
  const langPref = usePrefs((s) => s.language);
  useLayoutEffect(() => {
    applyLangPref(langPref);
  }, [langPref]);
  const lang = useLang();

  useEffect(() => {
    initNDK(ndk);
    // 遠いリレー・電波の弱いところでも、最初の接続を待てるように少し長めに。切れたリレーは見張り番がつなぎ直す
    ndk.connect(CONNECT_TIMEOUT_MS).catch(() => {});
    startRelayWatchdog();
  }, [initNDK]);

  useEffect(() => {
    const timer = setTimeout(() => setFontTimedOut(true), FONT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  // Web 版：暗号化して置いたログインの記録を開き終えるまで待つ（NDK がセッションを読み込む前に）
  const [sessionsReady, setSessionsReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void accountReady.then(() => {
      if (alive) setSessionsReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const ready = (fontsLoaded || !!fontError || fontTimedOut) && ndkReady && sessionsReady;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <WindowInsetsProvider>
        <ThemeProvider>
          <NostrSession />
          <Services />
          {desktop() ? <DesktopIntegration /> : null}
          <AppUpdates />
          <Shell key={lang} />
        </ThemeProvider>
      </WindowInsetsProvider>
    </SafeAreaProvider>
  );
}

/**
 * 画面の表示中にエラーが起きたとき、真っ白や強制終了にせず内容を表示する。
 * フォントやテーマが使えない状態でも出せるよう、ここだけは標準の部品で書く。
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const { colors } = THEMES.light;
  const mono = Platform.select({ ios: "Menlo", default: "monospace" });

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.panel, paddingTop: 64, paddingHorizontal: 16, paddingBottom: 32 }}>
      <Text accessibilityRole="header" style={{ color: colors.accent, fontSize: 20, fontWeight: "bold" }}>
        {t("画面を表示できませんでした")}
      </Text>
      {/* のろしくんが土下座してあやまる（設定でオフなら出さない）。文はアプリの口調に合わせる */}
      <ErrorMascot />
      <Text style={{ color: colors.fg, fontSize: 14, marginTop: 12, lineHeight: 22 }}>
        {say("アプリの中でエラーが起きました。「もう一度」を押してください。直らないときは、アプリを開き直してください。")}
      </Text>
      {/* 次にすること（もう一度）は、長いエラーの文より上に */}
      <Pressable
        onPress={retry}
        accessibilityRole="button"
        style={{ marginTop: 12, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent }}
      >
        <Text style={{ color: colors.panel, fontSize: 16, fontWeight: "bold" }}>{t("もう一度")}</Text>
      </Pressable>
      {/* 場所とエラーの文は、スクリーンショット 1 枚に入るよう、すぐ下に残す */}
      <ScrollView style={{ flex: 1, marginTop: 16, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 10 }}>
        {/* どの画面で起きたか（Web 版・Mac アプリ） */}
        {typeof globalThis.location?.pathname === "string" ? (
          <Text selectable style={{ color: colors.sub, fontFamily: mono, fontSize: 11, marginBottom: 6 }}>
            {t("画面：")}{globalThis.location.pathname}
          </Text>
        ) : null}
        <Text selectable style={{ color: colors.fg, fontFamily: mono, fontSize: 12 }}>
          {error.message}
        </Text>
        <Text selectable style={{ color: colors.sub, fontFamily: mono, fontSize: 10, marginTop: 8 }}>
          {error.stack}
        </Text>
      </ScrollView>
    </View>
  );
}
