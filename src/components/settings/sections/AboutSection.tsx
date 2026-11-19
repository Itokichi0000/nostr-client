// 設定 → そのほかのまとまり：重さの記録・アプリの情報（ビルドの情報・新しい版を確かめる・利用規約）
import Constants, { ExecutionEnvironment } from "expo-constants";
import { router } from "expo-router";
import { useState } from "react";
import { Platform, View } from "react-native";

import { toast } from "@/components/overlay/Toast";
import { Diagnostics } from "@/components/settings/Diagnostics";
import { Card, Row, RowLine } from "@/components/settings/parts";
import { Txt } from "@/components/Txt";
import { useConnectedRelays } from "@/hooks/useRelayCount";
import { t } from "@/i18n";
import { appUpdateLabel, checkForAppUpdate } from "@/lib/appUpdates";
import { usePrefs } from "@/lib/prefs";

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
    ["relays", t("{mode} · {n} 接続中", { mode: relayMode === "dev" ? t("開発リレー") : t("公開リレー"), n: connected })],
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

/** 重さの記録 */
export function PerfSection() {
  return (
    <Card title={t("重さの記録")} footer={t("重いと感じたら、少し使ってから「記録をコピー」を押して、そのまま貼って送ってください。")} more={t("届いたイベントの数・リレーの名前・画面が止まった時間などです。投稿の本文や相手の公開鍵は入りません。")}>
      <Diagnostics />
    </Card>
  );
}

/** アプリの情報 */
export function AboutSection() {
  return (
    <>
      <Card title={t("このアプリ")} footer={t("不具合を伝えるときは、この画面のスクリーンショットを添えてください。")}>
        <BootLog />
        {Platform.OS !== "web" ? <CheckUpdate /> : null}
      </Card>
      <Card>
        <Row icon="article" label={t("利用規約")} onPress={() => router.push({ pathname: "/legal", params: { doc: "terms" } })} />
        <Row icon="lock" label={t("プライバシーポリシー")} onPress={() => router.push({ pathname: "/legal", params: { doc: "privacy" } })} />
      </Card>
    </>
  );
}
