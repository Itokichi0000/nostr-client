// 音声ルームを作る（kind 30312。Nests と同じ形で、声のサーバーは Nests）。作った人がホスト。
// 音声ルームの一覧の「部屋を作る」から開く。作ったら、その部屋を開く（入るのは「入る」を押したとき）
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount, useCanSign } from "@/nostr/account";
import { MAX_SUMMARY, MAX_TITLE } from "@/nostr/audioRooms/model";
import { createAudioRoom } from "@/nostr/audioRooms/rooms";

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

export default function NewAudioRoomScreen() {
  const canSign = useCanSign();
  const me = useAccount((s) => s.pubkey);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!canSign || !me) return explainReadonly();
    // 題・説明は公開される。秘密鍵が入っていたら出さない
    if (stopIfSecret(title, summary)) return;
    if (!title.trim()) return toast(t("部屋の名前を入れてください"), "error");
    setBusy(true);
    try {
      const { naddr } = await createAudioRoom({ title, summary }, me);
      feedback.sent();
      toast(t("部屋を作りました"));
      if (naddr) router.replace(`/audio-room/${naddr}`);
      else goBack();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("部屋を作る")} onClose={goBack}>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14 }}>
          <View className="flex-row items-start gap-[8px] rounded-[16px] bg-soft px-[12px] py-[10px]">
            <Icon name="mic" size={14} tone="accent" />
            <Txt className="flex-1 text-[12.5px] leading-[19px]">
              {t("声で話す部屋を作ります。部屋の名前と説明は公開され、だれでも見られます。声は Nostr Nests のサーバーが運びます（Nests のアプリ・サイトからも入れます）")}
            </Txt>
          </View>
          <Field label={t("部屋の名前")}>
            <TextField value={title} onChangeText={(v) => setTitle(v.slice(0, MAX_TITLE * 2))} placeholder={t("例：夜のビットコイン雑談")} accessibilityLabel={t("部屋の名前")} />
          </Field>
          <Field label={t("説明（なくてもよい）")}>
            <TextField value={summary} onChangeText={(v) => setSummary(v.slice(0, MAX_SUMMARY * 2))} placeholder={t("どんな話をするか")} accessibilityLabel={t("部屋の説明")} multiline />
          </Field>
          <Button variant="primary" size="lg" icon="mic" label={busy ? t("作っています…") : t("部屋を作る")} disabled={busy} onPress={() => void create()} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
