// アプリの更新（EAS Update）：ビルドし直さずに、新しい JavaScript を届ける（iPhone・Android の TestFlight・EAS のビルドだけ）。
// 届けるのは EAS Update。ネイティブの部品が変わったときは届かない（runtimeVersion の fingerprint が違う）。
// 開いたときに expo-updates が裏で取りに行き（app.json の updates.checkAutomatically）、次に開いたときに切り替わる。
// 取り終えたら知らせを出し、「いま切り替える」で読み込み直せる。30 分以上裏にいて戻ったときにも確かめる。
// Web 版・Mac アプリは appUpdates.web.ts（何もしない。Web は Vercel、Mac はアプリの作り直しで新しくなる）
import * as Updates from "expo-updates";
import { useEffect } from "react";
import { AppState } from "react-native";

import { toast } from "@/components/overlay/Toast";
import { getLang, t } from "@/i18n";

/** 裏から戻ったときに確かめるのは、前に確かめてからこれだけたったとき */
const RECHECK_MS = 30 * 60_000;

/** 使えるのは EAS のビルド（channel があるもの）だけ。開発ビルド・手元で作ったものは使わない */
const usable = () => Updates.isEnabled && !__DEV__ && !!Updates.channel;

/** 新しい版があれば取ってくる（切り替えは知らせのボタンか、次に開いたとき） */
export async function checkForAppUpdate(): Promise<"none" | "fetched" | "unavailable"> {
  if (!usable()) return "unavailable";
  try {
    const found = await Updates.checkForUpdateAsync();
    if (!found.isAvailable) return "none";
    await Updates.fetchUpdateAsync();
    return "fetched";
  } catch {
    return "unavailable";
  }
}

/** いま動いているコード（設定 → アプリの情報 の「update」） */
export function appUpdateLabel(): string {
  if (!Updates.isEnabled) return "—";
  const when = Updates.createdAt;
  if (Updates.isEmbeddedLaunch || !when) return Updates.channel ? t("ビルドのまま（{channel}）", { channel: Updates.channel }) : t("ビルドのまま");
  const label = t("{when} の更新（{id}）", { when: when.toLocaleString(getLang() === "en" ? "en-US" : "ja-JP"), id: Updates.updateId?.slice(0, 8) ?? "?" });
  // 自分用（preview）とみんな用（production）のビルドを見分けるため、channel も出す
  return Updates.channel ? `${label} · ${Updates.channel}` : label;
}

/** 根元（_layout.tsx）に 1 つ置く。取り終えたら知らせを出す */
export function AppUpdates() {
  const { isUpdatePending } = Updates.useUpdates();

  useEffect(() => {
    if (!isUpdatePending || !usable()) return;
    toast(t("新しい版を読み込みました。次に開いたときに切り替わります"), "ok", {
      action: { label: t("いま切り替える"), onPress: () => void Updates.reloadAsync().catch(() => {}) },
      ms: 10_000,
    });
  }, [isUpdatePending]);

  useEffect(() => {
    if (!usable()) return;
    let checkedAt = Date.now();
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" || Date.now() - checkedAt < RECHECK_MS) return;
      checkedAt = Date.now();
      void checkForAppUpdate();
    });
    return () => sub.remove();
  }, []);

  return null;
}
