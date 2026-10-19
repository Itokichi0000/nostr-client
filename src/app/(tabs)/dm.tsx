import { Placeholder } from "@/components/Placeholder";
import { Screen } from "@/components/Screen";

export default function DmScreen() {
  return (
    <Screen path="dm.inbox" right="ESC — Feed" status="■ NIP-17">
      <Placeholder heading="DM" caption="メッセージ" note="会話の一覧と会話画面はフェーズ3で作ります。" />
    </Screen>
  );
}
