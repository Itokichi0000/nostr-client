import { ComingSoon } from "@/components/ComingSoon";

export default function AlertsScreen() {
  return (
    <ComingSoon
      file="alerts.log"
      status="⚡ 0 new"
      title="Alerts"
      sub="通知"
      phase={3}
      note="いいね・返信・メンション・リポスト・Zap の通知と、プッシュ通知は、フェーズ3で追加します。"
    />
  );
}
