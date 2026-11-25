// 遊び機能がオフのときに、画面の代わりに出す知らせ（リンクで開かれても、中身を読み込まない）

import { EmptyState } from "@/components/Placeholders";
import { t } from "@/i18n";

/** name は t() を通した機能の名前 */
export function PlayOff({ name }: { name: string }) {
  return (
    <EmptyState
      title={t("「{name}」はいまは使えません", { name })}
    />
  );
}
