import { ScrollView } from "react-native";

import { BootLog } from "@/components/BootLog";
import { Screen } from "@/components/Screen";
import { Heading, Txt } from "@/components/Txt";

export default function FeedScreen() {
  return (
    <Screen path="home.feed" status="● ready">
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }}>
        <Heading>Feed</Heading>
        <Txt style={{ lineHeight: 23 }}>起動できました。この画面が出ていれば、アプリの土台は iPhone で動いています。</Txt>
        <BootLog />
        <Txt size={12} color="dim" style={{ lineHeight: 20 }}>
          フォローのタイムラインはフェーズ1で表示します。
        </Txt>
      </ScrollView>
    </Screen>
  );
}
