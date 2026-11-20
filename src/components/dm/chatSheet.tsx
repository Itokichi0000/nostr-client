// 「今ひま」を出すメニュー（DM の上の列の自分を押したとき）。長さ（30 分・1 時間・3 時間・今日いっぱい）とひとことを選んで出す。
// 出している今ひまは下ろせる。オンラインを出す設定もここから切り替えられる（nostr/presence.ts）
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { runAction } from "@/components/note/noteMenu";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { stopIfSecret } from "@/lib/secretGuard";
import { signsWithoutAsking } from "@/nostr/footprints";
import { CHAT_DURATIONS, MAX_CHAT_TEXT, presenceAlive, type ChatDuration } from "@/nostr/presenceMath";
import { clearChat, setChat, useStatusStore } from "@/nostr/status";
import { t } from "@/i18n";

/** 長さの名前 */
export function chatDurationLabel(d: ChatDuration): string {
  return d === "30m" ? t("30 分") : d === "1h" ? t("1 時間") : d === "3h" ? t("3 時間") : t("今日いっぱい");
}

function ChatPicker({ me }: { me: string }) {
  const [text, setText] = useState("");
  const [choice, setChoice] = useState<ChatDuration>("1h");
  const raise = () => {
    const body = text.trim() || t("💬 話しかけて OK");
    // 秘密鍵をまちがえて貼っていたら、出さずに知らせる
    if (stopIfSecret(body)) return;
    closeSheet();
    feedback.pop();
    runAction(() => setChat(me, body, choice), t("今ひまを出しました（{d}）", { d: chatDurationLabel(choice) }));
  };
  return (
    <View className="gap-[10px] px-[8px] pb-[6px]">
      <Txt tone="sub" className="px-[4px] text-[12px] leading-[18px]">
        {t("あなたをフォローしている人の DM の上に、あなたの顔が「話しかけて」と並びます。決めた時間がたつと消えます。だれでも読める公開の合図です。")}
      </Txt>
      <View className="flex-row flex-wrap gap-[8px]" accessibilityRole="radiogroup">
        {CHAT_DURATIONS.map((d) => {
          const on = d === choice;
          return (
            <Pressable
              key={d}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              aria-checked={on}
              accessibilityLabel={t("今ひまの長さ：{d}", { d: chatDurationLabel(d) })}
              onPress={() => {
                feedback.tap();
                setChoice(d);
              }}
              className={`rounded-full px-[14px] py-[8px] ${on ? "bg-accent" : "bg-chip"}`}
            >
              <Txt tone={on ? "panel" : "fg"} className="text-[13.5px] font-bold">
                {chatDurationLabel(d)}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      <View className="flex-row items-center gap-[8px]">
        <TextField
          className="flex-1"
          value={text}
          onChangeText={setText}
          placeholder={t("ひとこと（なくてもよい。例：だれか雑談しよ）")}
          accessibilityLabel={t("今ひまのひとこと")}
          maxLength={MAX_CHAT_TEXT}
          returnKeyType="send"
          onSubmitEditing={raise}
        />
        <Button label={t("出す")} variant="primary" onPress={raise} accessibilityLabel={t("この内容で今ひまを出す")} />
      </View>
    </View>
  );
}

export function openChatSheet(me: string) {
  const mine = useStatusStore.getState().chatByPubkey[me];
  const active = presenceAlive(mine, Math.floor(Date.now() / 1000));
  const prefs = usePrefs.getState();
  const online = prefs.showOnline;
  openSheet({
    title: active ? t("今ひま：{text}", { text: mine!.text }) : t("今ひまを出す"),
    header: <ChatPicker me={me} />,
    items: [
      ...(active
        ? [{ label: t("今ひまを下ろす"), icon: "close" as const, tone: "hot" as const, onPress: () => runAction(() => clearChat(me), t("今ひまを下ろしました")) }]
        : []),
      {
        label: online ? t("オンラインを出すのをやめる") : t("オンラインを出す"),
        icon: online ? ("eye-off" as const) : ("eye" as const),
        hint: online
          ? t("アプリを閉じると、10 分ほどでオフラインになります")
          : signsWithoutAsking()
            ? t("アプリを開いているあいだ、あなたをフォローしている人の DM の上に緑の点で出ます（だれでも読める公開の合図）")
            : t("秘密鍵をこの端末に保存したログインのときだけ使えます（署名アプリでは 5 分ごとに確認が出るため）"),
        onPress: () => usePrefs.getState().setShowOnline(!online),
      },
    ],
  });
}
