import { Placeholder } from "@/components/Placeholder";
import { Screen } from "@/components/Screen";

export default function MeScreen() {
  return (
    <Screen path="me.profile" right="ESC — Feed" status="● offline">
      <Placeholder
        heading="Me"
        caption="プロフィール"
        note="自分の投稿一覧と設定（settings.cfg）はフェーズ1で作ります。"
      />
    </Screen>
  );
}
