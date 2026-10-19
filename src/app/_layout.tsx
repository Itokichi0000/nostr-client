import { useFonts } from "expo-font";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { MenuBar } from "@/components/MenuBar";
import { FONT_SOURCES } from "@/theme/fonts";
import { ThemeProvider, useTheme } from "@/theme/ThemeProvider";
import { THEMES } from "@/theme/themes";

SplashScreen.preventAutoHideAsync().catch(() => {});

/** フォントの読み込みがこれ以上かかったら、システムフォントのまま先に画面を出す（起動画面で止まらないように） */
const FONT_TIMEOUT_MS = 4000;

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_SOURCES);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), FONT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  const ready = fontsLoaded || !!fontError || timedOut;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider fontsReady={fontsLoaded}>
        <Shell />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Shell() {
  const { colors, light } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.papier }}>
      <StatusBar style={light ? "dark" : "light"} />
      <MenuBar />
      <Stack
        screenOptions={{
          headerShown: false,
          // 画面の切り替えはなめらかにせず、コマ送りの動き（フェーズ1）で見せる
          animation: "none",
          contentStyle: { backgroundColor: colors.papier },
        }}
      />
    </View>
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
      <Text style={{ color: colors.encre, fontSize: 20, fontWeight: "bold" }}>₿ Sats-OS / nostr — error</Text>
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
