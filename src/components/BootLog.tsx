import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform, View } from "react-native";

import { useFontsReady, useTheme } from "@/theme/ThemeProvider";
import { DashedLine } from "./DashedLine";
import { Txt } from "./Txt";

function runtimeLabel(): string {
  if (Platform.OS === "web") return "web（見た目の確認用）";
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return "Expo Go";
  return __DEV__ ? "開発ビルド（Mac の Metro に接続中）" : "単体ビルド（Mac なしで動く）";
}

/** 起動確認用：いま動いているビルドの情報。不具合の報告にこの画面のスクリーンショットを使う */
export function BootLog() {
  const { colors } = useTheme();
  const fontsReady = useFontsReady();
  const config = Constants.expoConfig;

  const rows: [string, string][] = [
    ["app", `${config?.name ?? "?"} ${config?.version ?? "?"}`],
    ["expo sdk", config?.sdkVersion ?? "?"],
    ["os", `${Platform.OS} ${Platform.Version}`],
    ["runtime", runtimeLabel()],
    ["fonts", fontsReady ? "ok" : "読み込み失敗（システムフォントで表示中）"],
  ];

  return (
    <View style={{ borderWidth: 2, borderColor: colors.line, backgroundColor: colors.bgLo }}>
      <Txt size={12} color="encre" style={{ paddingHorizontal: 10, paddingTop: 8 }}>
        &gt; boot.log
      </Txt>
      {rows.map(([key, value], i) => (
        <View key={key}>
          {i > 0 ? <DashedLine /> : null}
          <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 10, paddingVertical: 6 }}>
            <Txt size={12} color="dim" style={{ width: 70 }}>
              {key}
            </Txt>
            <Txt size={12} style={{ flex: 1 }}>
              {value}
            </Txt>
          </View>
        </View>
      ))}
    </View>
  );
}
