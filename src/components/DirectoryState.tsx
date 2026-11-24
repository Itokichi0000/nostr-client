import type { ReactNode } from "react";

import { useAnyRelayConnected } from "@/hooks/useRelayCount";
import { t } from "@/i18n";
import { NoRelayState } from "./NoteList";
import { EmptyState, SkeletonRows } from "./Placeholders";

/** 一覧の取得中・未接続・取得失敗を、取得できた空の一覧と分ける。 */
export function DirectoryState({ loading, failed, reload, children }: { loading: boolean; failed: boolean; reload: () => void; children?: ReactNode }) {
  const connected = useAnyRelayConnected();
  if (loading) return <SkeletonRows count={3} />;
  if (!connected) return <NoRelayState onReconnect={reload} />;
  if (failed) return <EmptyState title={t("一覧を取得できませんでした")} body={t("リレーにつながらないか、返事がありません")} action={{ label: t("もう一度"), icon: "repost", onPress: reload }} />;
  return children;
}
