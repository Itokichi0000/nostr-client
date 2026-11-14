// Marmot のグループを作る：名前を付け、Marmot に対応したアプリを使っている人を選んで招待する
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { InvitePicker, type Invitable } from "@/components/marmot/InvitePicker";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useCanSign } from "@/nostr/account";
import { createMarmotGroup, MAX_MARMOT_MEMBERS } from "@/nostr/marmot/engine";
import { useMarmot } from "@/nostr/marmot/state";
import { t } from "@/i18n";

export default function NewMarmotGroupScreen() {
  const canSign = useCanSign();
  const ready = useMarmot((s) => s.phase === "ready");
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [states, setStates] = useState<Record<string, Invitable>>({});
  const [busy, setBusy] = useState(false);

  const blocked = picked.filter((p) => states[p] !== "yes");
  const cannot = busy || !name.trim() || picked.length === 0 || blocked.length > 0;
  const label = busy
    ? t("作っています…")
    : !name.trim()
      ? t("グループの名前を入れてください")
      : picked.length === 0
        ? t("招待する人を選んでください")
        : blocked.length > 0
          ? t("招待できない人を外してください")
          : t("{n} 人ではじめる", { n: picked.length + 1 });

  const create = async () => {
    if (!canSign) return explainReadonly();
    if (cannot || stopIfSecret(name, about)) return;
    setBusy(true);
    try {
      const id = await createMarmotGroup(name, about, picked);
      feedback.send();
      router.replace({ pathname: "/marmot/[id]", params: { id } });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("Marmot のグループを作る")} onClose={goBack}>
        {!ready ? (
          <EmptyState title={t("Marmot を読み込んでいます…")} />
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14 }}>
            <View className="flex-row items-start gap-[8px] rounded-[16px] bg-soft px-[12px] py-[10px]">
              <Icon name="shield" size={14} tone="accent" />
              <Txt className="flex-1 text-[12.5px] leading-[19px]">
                {t("招待できるのは、Marmot に対応したアプリ（White Noise など）を使っている人だけです。あとから人を足したり外したりできます")}
              </Txt>
            </View>
            <View className="gap-[6px]">
              <Txt tone="sub" className="text-[12px] font-bold">
                {t("グループの名前")}
              </Txt>
              <TextField value={name} onChangeText={setName} placeholder={t("例：週末ののろし会")} accessibilityLabel={t("グループの名前")} maxLength={60} />
            </View>
            <View className="gap-[6px]">
              <Txt tone="sub" className="text-[12px] font-bold">
                {t("どんなグループか（なくてもよい）")}
              </Txt>
              <TextField value={about} onChangeText={setAbout} placeholder={t("参加者にだけ見えます")} accessibilityLabel={t("グループの説明")} maxLength={200} />
            </View>
            <View className="gap-[6px]">
              <Txt tone="sub" className="text-[12px] font-bold">
                {t("招待する人（{n} 人）", { n: picked.length })}
              </Txt>
              <InvitePicker picked={picked} onChange={setPicked} states={states} onStates={setStates} max={Math.min(20, MAX_MARMOT_MEMBERS - 1)} />
            </View>
            <Button label={label} icon="users" variant="primary" size="lg" disabled={cannot} onPress={() => void create()} />
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
