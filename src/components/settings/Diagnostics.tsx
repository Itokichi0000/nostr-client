// 設定の「重さの記録」。10 秒ごとの記録の最新を出し、全部をコピーできる（不具合を伝えるときに貼ってもらう）
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { diagnosticsReport, latestLine, onSample } from "@/nostr/diagnostics";

export function Diagnostics() {
  const [text, setText] = useState(latestLine);
  useEffect(() => onSample(() => setText(latestLine())), []);
  return (
    <View className="gap-[8px]">
      <View className="rounded-[12px] bg-chip px-[12px] py-[8px]">
        <Txt className="text-[11px] leading-[16px]" selectable>
          {text ?? "記録中です（10 秒ごと）"}
        </Txt>
      </View>
      <Button
        icon="copy"
        label="記録をコピー"
        onPress={async () => {
          await Clipboard.setStringAsync(diagnosticsReport());
          toast("コピーしました");
        }}
      />
    </View>
  );
}
