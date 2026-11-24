// DM の投票を作る（LINE の投票）。質問と選択肢（2〜10）を入れて送る。答えは会話の中の投票のカードに数える
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { sendPoll } from "@/nostr/dm/chatActions";
import { MAX_POLL_OPTIONS } from "@/nostr/dm/extras";
import { isGroupKey } from "@/nostr/dm/wrap";
import { t } from "@/i18n";

export default function NewPollScreen() {
  const { conv = "" } = useLocalSearchParams<{ conv: string }>();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multi, setMulti] = useState(false);
  const [busy, setBusy] = useState(false);
  const filled = options.map((o) => o.trim()).filter(Boolean);
  const ready = !!question.trim() && filled.length >= 2;

  const send = async () => {
    if (!ready) {
      toast(question.trim() ? t("選択肢を 2 つ以上入れてください") : t("質問を入れてください"), "error");
      return;
    }
    // 秘密鍵（nsec1…）が入っていたら送らない（DM のメッセージと同じ）
    if (stopIfSecret(question, ...filled)) return;
    setBusy(true);
    feedback.send();
    try {
      await sendPoll(conv, { question, options: filled, multi });
      router.back();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("投票を作る")} onClose={goBack}>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14 }}>
          <View className="gap-[6px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("質問")}
            </Txt>
            <TextField value={question} onChangeText={(t) => setQuestion(t.slice(0, 200))} placeholder={t("例：次の集まりはいつにする？")} accessibilityLabel={t("投票の質問")} autoFocus />
          </View>
          <View className="gap-[8px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("選択肢（{n} / {max}）", { n: options.length, max: MAX_POLL_OPTIONS })}
            </Txt>
            {options.map((o, i) => (
              <View key={i} className="flex-row items-center gap-[8px]">
                <View className="flex-1">
                  <TextField
                    value={o}
                    onChangeText={(t) => setOptions((list) => list.map((x, j) => (j === i ? t.slice(0, 80) : x)))}
                    placeholder={t("選択肢 {n}", { n: i + 1 })}
                    accessibilityLabel={t("選択肢 {n}", { n: i + 1 })}
                  />
                </View>
                {options.length > 2 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("選択肢 {n} を消す", { n: i + 1 })}
                    hitSlop={6}
                    onPress={() => setOptions((list) => list.filter((_, j) => j !== i))}
                    className="h-[32px] w-[32px] items-center justify-center"
                  >
                    <Icon name="close" size={16} tone="sub" />
                  </Pressable>
                ) : null}
              </View>
            ))}
            {options.length < MAX_POLL_OPTIONS ? (
              <View className="flex-row">
                <Button size="sm" variant="accent" icon="plus" label={t("選択肢を足す")} onPress={() => setOptions((l) => [...l, ""])} />
              </View>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: multi }}
            aria-checked={multi}
            accessibilityLabel={t("いくつでも選べるようにする")}
            onPress={() => setMulti((v) => !v)}
            className="flex-row items-center gap-[10px] rounded-[16px] bg-chip px-[14px] py-[11px]"
          >
            <View className="flex-1">
              <Txt className="text-[14px] font-bold">{t("いくつでも選べるようにする")}</Txt>
              <Txt tone="sub" className="text-[12px]">
                {t("オフのときは 1 つだけ選べます")}
              </Txt>
            </View>
            <View className={`h-[24px] w-[42px] justify-center rounded-full px-[2px] ${multi ? "bg-accent" : "bg-line"}`}>
              <View className={`h-[20px] w-[20px] rounded-full bg-panel ${multi ? "self-end" : "self-start"}`} />
            </View>
          </Pressable>
          <Txt tone="sub" className="text-[11.5px] leading-[17px]">
            {isGroupKey(conv) ? t("参加者みんなが答えられ、答えはその場で数に出ます。") : t("相手が答えると、その場で数に出ます。")}
            {t("ほかのアプリでは、質問と選択肢の文として見えます（答えは Noroshi だけで数えます）")}
          </Txt>
          <Button variant="primary" size="lg" icon="poll" label={t("投票を送る")} disabled={busy} onPress={() => void send()} style={{ height: 50 }} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
