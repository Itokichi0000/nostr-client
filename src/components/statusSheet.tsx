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
import { t } from "@/i18n";

const hoursLabel = (h: number) => (h < 1 ? t("{n} 分", { n: Math.round(h * 60) }) : t("{n} 時間", { n: h }));

function StatusPicker({ me }: { me: string }) {
  const [text, setText] = useState("");
  const raise = (label: string, hours: number) => {
    closeSheet();
    feedback.pop();
    runAction(() => setStatus(me, label, hours), t("合図を上げました：{label}", { label }));
  };
  return (
    <View className="gap-[10px] px-[8px] pb-[6px]">
      <Txt tone="sub" className="px-[4px] text-[12px] leading-[18px]">
        {t("フォローしている人のホームの空に、小さな狼煙として灯ります。決まった時間がたつと消えます。")}
      </Txt>
      <View className="flex-row flex-wrap gap-[8px]">
        {STATUS_PRESETS.map((p) => (
          // 合図の言葉は、選んだ人の言葉で上げる（英語の画面なら英語の合図）
          <Pressable
            key={p.text}
            accessibilityRole="button"
            accessibilityLabel={t("{text}（{hours}）", { text: t(p.text), hours: hoursLabel(p.hours) })}
            onPress={() => {
              feedback.tap();
              raise(t(p.text), p.hours);
            }}
            className="rounded-[16px] rounded-bl-[6px] bg-soft px-[12px] py-[8px]"
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
          >
            <Txt className="text-[14px] font-bold">{t(p.text)}</Txt>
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
          placeholder={t("自由に書く（3 時間）")}
          accessibilityLabel={t("合図の言葉")}
          maxLength={60}
          returnKeyType="send"
          onSubmitEditing={() => text.trim() && raise(text.trim(), 3)}
        />
        <Button label={t("上げる")} variant="primary" disabled={!text.trim()} onPress={() => raise(text.trim(), 3)} />
      </View>
    </View>
  );
}

export function openStatusSheet(me: string) {
  const mine = useStatusStore.getState().byPubkey[me];
  const active = !!mine?.text && (!mine.expires || mine.expires > Date.now() / 1000);
  openSheet({
    title: active ? t("いまの合図：{text}", { text: mine!.text }) : t("空に合図を上げる"),
    header: <StatusPicker me={me} />,
    items: active
      ? [{ label: t("合図を下ろす"), icon: "close", tone: "hot", onPress: () => runAction(() => setStatus(me, ""), t("合図を下ろしました")) }]
      : [],
  });
}
