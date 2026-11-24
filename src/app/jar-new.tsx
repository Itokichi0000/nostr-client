// 投げ銭の瓶を置く画面（遊び機能 zapJar。初期オフ）：題・目標の額・締め切り（なし・1 日・1 週間・30 日）・ひとことを決めて、
// NIP-75 の Zap ゴール（kind 9041）を上げる。入り口は自分のプロフィールのカード（components/profile/play/zapJar.tsx）
import { playSettingsParams } from "@/lib/play/features";
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { MAX_GOAL_TITLE } from "@/lib/play/reactMath";
import { stopIfSecret } from "@/lib/secretGuard";
import { useCanSign } from "@/nostr/account";
import { createGoal } from "@/nostr/zapJar";

const DEADLINES: { label: string; days: number }[] = [
  { label: "締め切りなし", days: 0 }, // i18n-ignore
  { label: "1 日", days: 1 }, // i18n-ignore
  { label: "1 週間", days: 7 }, // i18n-ignore
  { label: "30 日", days: 30 }, // i18n-ignore
];

export default function JarNewScreen() {
  const on = usePlay("zapJar");
  const canSign = useCanSign();
  return (
    <ScreenFrame>
      <Window title={t("投げ銭の瓶を置く")} onClose={goBack}>
        {!on ? (
          <EmptyState
            title={t("投げ銭の瓶はオフになっています")}
            body={t("設定 →「遊び機能」でオンにすると、ここで見られます")}
            action={{ label: t("遊び機能の設定を開く"), icon: "gear", onPress: () => router.push({ pathname: "/settings", params: playSettingsParams("zapJar") }) }}
          />
        ) : !canSign ? (
          <EmptyState title={t("署名方式でログインすると使えます")} />
        ) : (
          <JarForm />
        )}
      </Window>
    </ScreenFrame>
  );
}

function JarForm() {
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("21000");
  const [summary, setSummary] = useState("");
  const [days, setDays] = useState(0);
  const [busy, setBusy] = useState(false);
  const submit = () => {
    if (busy) return;
    const sats = Number(amount) || 0;
    if (!title.trim()) return toast(t("瓶の題を入れてください"), "error");
    if (sats < 1) return toast(t("目標の額を 1 sats 以上で入れてください"), "error");
    // 題とひとことは公開される
    if (stopIfSecret(title, summary)) return;
    setBusy(true);
    feedback.press();
    const closedAt = days > 0 ? Math.floor(Date.now() / 1000) + days * 86400 : undefined;
    createGoal({ title, sats, closedAt, summary: summary.trim() || undefined })
      .then(() => {
        feedback.pop(true);
        toast(t("瓶を置きました"), "ok");
        goBack();
      })
      .catch((e: unknown) => {
        setBusy(false);
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      });
  };
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 560, width: "100%", alignSelf: "center" }}>
      <Txt tone="sub" className="text-[12.5px] leading-[18px]">
        {t("瓶はだれでも見られる公開のイベントです（NIP-75 の Zap ゴール）。Zap はあなたのライトニングアドレスに直接届きます")}
      </Txt>
      <TextField value={title} onChangeText={setTitle} placeholder={t("たとえば：新しいマイク")} accessibilityLabel={t("瓶の題")} maxLength={MAX_GOAL_TITLE} />
      <TextField value={amount} onChangeText={(v) => setAmount(v.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, ""))} placeholder="21000" accessibilityLabel={t("目標の額（sats）")} keyboardType="number-pad" maxLength={10} />
      <TextField value={summary} onChangeText={setSummary} placeholder={t("ひとこと（なくても大丈夫）")} accessibilityLabel={t("瓶のひとこと")} maxLength={300} />
      <View className="flex-row flex-wrap gap-[6px]">
        {DEADLINES.map((d) => (
          <Button
            key={d.days}
            size="sm"
            label={t(d.label)}
            variant={days === d.days ? "selected" : "outline"}
            accessibilityState={{ selected: days === d.days }}
            onPress={() => {
              feedback.tap();
              setDays(d.days);
            }}
          />
        ))}
      </View>
      <Button icon="zap" variant="primary" size="lg" label={busy ? t("置いています…") : t("瓶を置く")} disabled={busy} onPress={submit} />
    </ScrollView>
  );
}
