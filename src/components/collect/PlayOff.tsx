// 遊び機能がオフのときに、画面の代わりに出す知らせ（リンクで開かれても、中身を読み込まない）
import { playSettingsParams } from "@/lib/play/features";
import { router } from "expo-router";

import { EmptyState } from "@/components/Placeholders";
import { t } from "@/i18n";

/** name は t() を通した機能の名前 */
export function PlayOff({ name }: { name: string }) {
  return (
    <EmptyState
      title={t("「{name}」はオフになっています", { name })}
      body={t("設定 →「遊び機能」でオンにすると、ここで見られます")}
      action={{ label: t("遊び機能の設定を開く"), icon: "gear", onPress: () => router.push({ pathname: "/settings", params: playSettingsParams(name) }) }}
    />
  );
}
