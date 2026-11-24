// ライブ配信を始める（NIP-53 のお知らせを出す）。映像は OBS・zap.stream・YouTube などで流し、その URL を入れる。
// 投稿画面の「ライブ配信」から開く
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { SwitchFace } from "@/components/motion";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { chooseSendTime, formatSendTime, untilText } from "@/components/SendTimePicker";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useCanSign } from "@/nostr/account";
import { startLive } from "@/nostr/live";
import { t } from "@/i18n";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="gap-[6px]">
      <Txt tone="sub" className="text-[12px] font-bold">
        {label}
      </Txt>
      {children}
    </View>
  );
}

export default function NewLiveScreen() {
  const canSign = useCanSign();
  const [title, setTitle] = useState("");
  const [streaming, setStreaming] = useState("");
  const [summary, setSummary] = useState("");
  const [starts, setStarts] = useState<number | null>(null);
  const [announce, setAnnounce] = useState(true);
  const [busy, setBusy] = useState(false);

  const start = async () => {
    if (!canSign) return explainReadonly();
    // 題・説明は公開される（お知らせの投稿にも入る）。秘密鍵が入っていたら出さない
    if (stopIfSecret(title, summary, streaming)) return;
    setBusy(true);
    try {
      await startLive({ title, streaming, summary, starts: starts ?? undefined }, announce);
      feedback.sent();
      toast(starts ? t("配信の予定を出しました") : t("ライブ配信を始めました"));
      router.replace("/live");
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("ライブ配信")} onClose={goBack}>
        {/* iPhone：打っている欄と下のボタンがキーボードに隠れないよう、その分だけ下をあけて欄まで動かす */}
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14 }}>
          <View className="flex-row items-start gap-[8px] rounded-[16px] bg-soft px-[12px] py-[10px]">
            <Icon name="live" size={14} tone="accent" />
            <Txt className="flex-1 text-[12.5px] leading-[19px]">
              {t("映像は OBS・zap.stream・YouTube などで流し、その URL をここで知らせます")}
            </Txt>
          </View>
          <Field label={t("題")}>
            <TextField value={title} onChangeText={setTitle} placeholder={t("例：ノードを立てながら雑談")} accessibilityLabel={t("配信の題")} maxLength={120} />
          </Field>
          <Field label={t("配信の URL（.m3u8 なら、その場で見られます）")}>
            <TextField
              value={streaming}
              onChangeText={setStreaming}
              placeholder="https://…/live.m3u8"
              accessibilityLabel={t("配信の URL")}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <Txt tone="sub" className="text-[11.5px] leading-[17px]">
              {t("フォローの人の一覧と zap.stream などに出ます。アプリを開いているあいだ、ライブ中の印を出し直します")}
            </Txt>
          </Field>
          <Field label={t("説明（なくてもよい）")}>
            <TextField value={summary} onChangeText={setSummary} placeholder={t("どんな配信か")} accessibilityLabel={t("配信の説明")} multiline maxLength={300} />
          </Field>
          <Field label={t("始める時刻")}>
            <View className="flex-row flex-wrap gap-[8px]">
              <Button
                size="sm"
                icon="live"
                label={t("いますぐ")}
                variant={starts === null ? "selected" : "outline"}
                accessibilityState={{ selected: starts === null }}
                onPress={() => setStarts(null)}
              />
              <Button
                size="sm"
                icon="clock"
                label={starts ? t("{when}（{until}）", { when: formatSendTime(starts), until: untilText(starts) }) : t("時刻を決める")}
                variant={starts !== null ? "selected" : "outline"}
                accessibilityState={{ selected: starts !== null }}
                onPress={() => chooseSendTime({ title: t("配信を始める時刻"), initial: starts ?? undefined }, (at) => setStarts(at))}
              />
            </View>
          </Field>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: announce }}
            aria-checked={announce}
            accessibilityLabel={t("タイムラインにも投稿で知らせる")}
            onPress={() => {
              feedback.tap();
              setAnnounce((a) => !a);
            }}
            className="min-h-[44px] flex-row items-center gap-[10px] rounded-[16px] border border-line bg-panel px-[12px] py-[8px]"
          >
            <View className="flex-1 gap-[1px]">
              <Txt className="text-[13px]">{t("タイムラインにも投稿で知らせる")}</Txt>
              <Txt tone="sub" className="text-[11.5px] leading-[16px]">
                {t("配信のカードが付きます")}
              </Txt>
            </View>
            <SwitchFace on={announce} />
          </Pressable>
          <Button
            label={starts ? t("配信の予定を出す") : t("配信を始める")}
            icon="live"
            variant="primary"
            size="lg"
            disabled={busy}
            onPress={() => void start()}
          />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
