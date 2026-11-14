// 設定の「重さの記録」。10 秒ごとの記録の最新を出し、全部をコピーできる（不具合を伝えるときに貼ってもらう）
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { diagnosticsReport, latestLine, onSample } from "@/nostr/diagnostics";
import { Block, Row } from "./parts";

/** 設定のカードの中に置く（いまの記録と「記録をコピー」の行） */
export function Diagnostics() {
  const [text, setText] = useState(latestLine);
  useEffect(() => onSample(() => setText(latestLine())), []);
  return (
    <>
      <Block>
        <View className="rounded-[12px] bg-chip px-[12px] py-[8px]">
          <Txt className="text-[11px] leading-[16px]" selectable>
            {text ?? t("記録中です（10 秒ごと）")}
          </Txt>
        </View>
      </Block>
      <Row
        icon="copy"
        tone="accent"
        label={t("記録をコピー")}
        chevron={false}
        onPress={async () => {
          await Clipboard.setStringAsync(diagnosticsReport());
          toast(t("コピーしました"));
        }}
      />
    </>
  );
}
