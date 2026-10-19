import { Placeholder } from "@/components/Placeholder";
import { Screen } from "@/components/Screen";

export default function AlertsScreen() {
  return (
    <Screen path="alerts.log" right="ESC — Feed" status="⚡ 0 new">
      <Placeholder
        heading="Alerts"
        caption="通知"
        note="いいね・返信・リポスト・Zap の通知はフェーズ3で作ります。"
      />
    </Screen>
  );
}
