// 空の合図を上げるメニュー。よく使う合図を押すか、自由に書いて上げる。上げている合図は下ろせる
import { useState } from "react";
import { Pressable, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { setStatus, STATUS_PRESETS, useStatusStore } from "@/nostr/status";
import { Button } from "./Button";
import { closeSheet, openSheet } from "./overlay/ActionSheet";
import { runAction } from "./note/noteMenu";
import { TextField } from "./TextField";
import { Txt } from "./Txt";

const hoursLabel = (h: number) => (h < 1 ? `${Math.round(h * 60)} 分` : `${h} 時間`);

function StatusPicker({ me }: { me: string }) {
  const [text, setText] = useState("");
  const raise = (label: string, hours: number) => {
    closeSheet();
    feedback.pop();
    runAction(() => setStatus(me, label, hours), `合図を上げました：${label}`);
  };
  return (
    <View className="gap-[10px] px-[8px] pb-[6px]">
      <Txt tone="sub" className="px-[4px] text-[12px] leading-[18px]">
        フォローしている人のホームの空に、小さな狼煙として灯ります。決まった時間がたつと消えます。
      </Txt>
      <View className="flex-row flex-wrap gap-[8px]">
        {STATUS_PRESETS.map((p) => (
          <Pressable
            key={p.text}
            accessibilityRole="button"
            accessibilityLabel={`${p.text}（${hoursLabel(p.hours)}）`}
            onPress={() => {
              feedback.tap();
              raise(p.text, p.hours);
            }}
            className="rounded-[16px] rounded-bl-[6px] bg-soft px-[12px] py-[8px]"
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
          >
            <Txt className="text-[14px] font-bold">{p.text}</Txt>
            <Txt tone="sub" className="text-[10.5px]">
              {hoursLabel(p.hours)}
            </Txt>
          </Pressable>
        ))}
      </View>
      <View className="flex-row items-center gap-[8px]">
        <TextField
          className="flex-1"
          value={text}
          onChangeText={setText}
          placeholder="自由に書く（3 時間）"
          accessibilityLabel="合図の言葉"
          maxLength={60}
          returnKeyType="send"
          onSubmitEditing={() => text.trim() && raise(text.trim(), 3)}
        />
        <Button label="上げる" variant="primary" disabled={!text.trim()} onPress={() => raise(text.trim(), 3)} />
      </View>
    </View>
  );
}

export function openStatusSheet(me: string) {
  const mine = useStatusStore.getState().byPubkey[me];
  const active = !!mine?.text && (!mine.expires || mine.expires > Date.now() / 1000);
  openSheet({
    title: active ? `いまの合図：${mine!.text}` : "空に合図を上げる",
    header: <StatusPicker me={me} />,
    items: active
      ? [{ label: "合図を下ろす", icon: "close", tone: "hot", onPress: () => runAction(() => setStatus(me, ""), "合図を下ろしました") }]
      : [],
  });
}
