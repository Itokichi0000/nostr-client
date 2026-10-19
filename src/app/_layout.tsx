import "@/global.css";

import { DotGothic16_400Regular } from "@expo-google-fonts/dotgothic16";
import { Jacquard12_400Regular } from "@expo-google-fonts/jacquard-12";
import { NDKKind } from "@nostr-dev-kit/ndk";
import { useNDK, useNDKInit, useNDKSessionMonitor } from "@nostr-dev-kit/react";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { CrtOverlay } from "@/components/CrtOverlay";
import { MenuBar } from "@/components/MenuBar";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { Services } from "@/nostr/Services";
import { sessionStorage } from "@/nostr/sessionStorage";
import { ThemeProvider, useTheme } from "@/theme/ThemeProvider";

SplashScreen.preventAutoHideAsync().catch(() => {});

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

  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <StatusBar style={theme.light ? "dark" : "light"} />
      <MenuBar />
      <Stack
        screenOptions={{
          headerShown: false,
          // 画面の切り替えはなめらかにせず、ウィンドウ側のコマ送りで見せる
          animation: "none",
          contentStyle: { backgroundColor: theme.colors.papier },
        }}
      >
        <Stack.Protected guard={!!pubkey}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="thread/[id]" />
          <Stack.Screen name="user/[pubkey]" />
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
      <CrtOverlay />
    </View>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ Jacquard12_400Regular, DotGothic16_400Regular });
  const initNDK = useNDKInit();
  const ndkReady = useNDK().ndk === ndk;

  useEffect(() => {
    initNDK(ndk);
    ndk.connect(2500).catch(() => {});
  }, [initNDK]);

  const ready = (fontsLoaded || !!fontError) && ndkReady;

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
