import "@/global.css";

import { DotGothic16_400Regular } from "@expo-google-fonts/dotgothic16";
import { Jacquard12_400Regular } from "@expo-google-fonts/jacquard-12";
import { NDKKind } from "@nostr-dev-kit/ndk";
import { useNDK, useNDKInit, useNDKSessionMonitor } from "@nostr-dev-kit/react";
import { useFonts } from "expo-font";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { LogBox, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { CrtOverlay } from "@/components/CrtOverlay";
import { MenuBar } from "@/components/MenuBar";
import { ActionSheetHost } from "@/components/overlay/ActionSheet";
import { ToastHost } from "@/components/overlay/Toast";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { Services } from "@/nostr/Services";
import { sessionStorage } from "@/nostr/sessionStorage";
import { ThemeProvider, useTheme } from "@/theme/ThemeProvider";
import { THEMES } from "@/theme/themes";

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
  useNDKSessionMonitor(sessionStorage, {
    profile: true,
    follows: true,
    monitor: [NDKKind.Contacts, NDKKind.RelayList, NDKKind.DirectMessageReceiveRelayList, NDKKind.MuteList],
  });
  return null;
}

function Shell() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const pubkey = useAccount((s) => s.pubkey);
  const nativeTransitions = usePrefs((s) => s.nativeTransitions);

  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <StatusBar style={theme.light ? "dark" : "light"} />
      <MenuBar />
      <Stack
        screenOptions={{
          headerShown: false,
          // 画面の切り替えはなめらかにせず、ウィンドウ側のコマ送りで見せる（設定で iOS 標準の動きにもできる）
          animation: nativeTransitions ? "default" : "none",
          gestureEnabled: true,
          contentStyle: { backgroundColor: theme.colors.papier },
        }}
      >
        <Stack.Protected guard={!!pubkey}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="thread/[id]" />
          <Stack.Screen name="user/[pubkey]" />
          <Stack.Screen name="tag/[tag]" />
          <Stack.Screen name="search" />
          <Stack.Screen name="profile-edit" />
          <Stack.Screen name="bookmarks" />
          <Stack.Screen name="article/[naddr]" />
          <Stack.Screen name="qr/[pubkey]" />
          <Stack.Screen name="account-add" />
          <Stack.Screen name="reactions/[id]" />
          <Stack.Screen name="follows/[pubkey]" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="compose" />
          <Stack.Screen name="dm/[pubkey]" />
          <Stack.Screen
            name="zap"
            options={{ presentation: "formSheet", sheetAllowedDetents: [0.75], sheetCornerRadius: 0 }}
          />
        </Stack.Protected>
        <Stack.Protected guard={!pubkey}>
          <Stack.Screen name="login" />
        </Stack.Protected>
      </Stack>
      <ToastHost />
      <ActionSheetHost />
      <CrtOverlay />
    </View>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ Jacquard12_400Regular, DotGothic16_400Regular });
  const [fontTimedOut, setFontTimedOut] = useState(false);
  const initNDK = useNDKInit();
  const ndkReady = useNDK().ndk === ndk;

  useEffect(() => {
    initNDK(ndk);
    ndk.connect(2500).catch(() => {});
  }, [initNDK]);

  useEffect(() => {
    const timer = setTimeout(() => setFontTimedOut(true), FONT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  const ready = (fontsLoaded || !!fontError || fontTimedOut) && ndkReady;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <NostrSession />
        <Services />
        <Shell />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

/**
 * 画面の表示中にエラーが起きたとき、真っ白や強制終了にせず内容を表示する。
 * フォントやテーマが使えない状態でも出せるよう、ここだけは標準の部品で書く。
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const { colors } = THEMES.genesis;
  const mono = Platform.select({ ios: "Menlo", default: "monospace" });

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.papier, paddingTop: 64, paddingHorizontal: 16, paddingBottom: 32 }}>
      <Text style={{ color: colors.encre, fontSize: 20, fontWeight: "bold" }}>₿ Sats-OS / noroshi — error</Text>
      <Text style={{ color: colors.creme, fontSize: 14, marginTop: 12, lineHeight: 22 }}>
        アプリの中でエラーが起きました。この画面のスクリーンショットを送ってください。
      </Text>
      <ScrollView style={{ flex: 1, marginTop: 12, borderWidth: 2, borderColor: colors.line, padding: 8 }}>
        <Text selectable style={{ color: colors.creme, fontFamily: mono, fontSize: 12 }}>
          {error.message}
        </Text>
        <Text selectable style={{ color: colors.dim, fontFamily: mono, fontSize: 10, marginTop: 8 }}>
          {error.stack}
        </Text>
      </ScrollView>
      <Pressable
        onPress={retry}
        accessibilityRole="button"
        style={{ marginTop: 12, height: 44, alignItems: "center", justifyContent: "center", backgroundColor: colors.encre }}
      >
        <Text style={{ color: colors.papier, fontSize: 16 }}>retry</Text>
      </Pressable>
    </View>
  );
}
