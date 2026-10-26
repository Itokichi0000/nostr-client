// Zap ゴール（NIP-75）を作る：何のために、いくら集めたいか、いつまでに
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { formatNumber } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { createGoal } from "@/nostr/goals";

const AMOUNTS = [10_000, 50_000, 100_000, 1_000_000];
const DAYS = [0, 7, 30, 90];

export default function GoalNewScreen() {
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [sats, setSats] = useState(AMOUNTS[1]);
  const [custom, setCustom] = useState("");
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const amount = custom ? Number(custom.replace(/[^\d]/g, "")) : sats;
  const create = async () => {
    setBusy(true);
    try {
      const ev = await createGoal({ title, summary, sats: amount, closedAt: days ? Math.floor(Date.now() / 1000) + days * 86400 : undefined });
      feedback.sent();
      toast("Zap ゴールを作りました");
      router.replace(`/thread/${ev.id}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScreenFrame>
      <Window title="Zap ゴール" onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
          <Txt tone="sub" className="text-[12.5px] leading-[19px]">
            みんなに応援（Zap）を呼びかけて、目標の額まで集めます（NIP-75）。集まった額はゴールのカードに出ます
          </Txt>
          <TextField value={title} onChangeText={setTitle} placeholder="何のため？（例：勉強会の会場代）" accessibilityLabel="ゴールの目的" maxLength={200} />
          <TextField value={summary} onChangeText={setSummary} placeholder="くわしく（なくてもよい）" accessibilityLabel="ゴールの説明" maxLength={400} multiline className="min-h-[60px]" />
          <Txt className="text-[13px] font-bold">目標の額（sats）</Txt>
          <View className="flex-row flex-wrap gap-[6px]">
            {AMOUNTS.map((a) => (
              <Button
                key={a}
                size="sm"
                icon="zap"
                label={formatNumber(a)}
                variant={!custom && sats === a ? "selected" : "outline"}
                accessibilityState={{ selected: !custom && sats === a }}
                onPress={() => {
                  setCustom("");
                  setSats(a);
                }}
              />
            ))}
          </View>
          <TextField value={custom} onChangeText={setCustom} placeholder="ほかの額" accessibilityLabel="目標の額" keyboardType="number-pad" />
          <Txt className="text-[13px] font-bold">締め切り</Txt>
          <View className="flex-row flex-wrap gap-[6px]">
            {DAYS.map((d) => (
              <Button key={d} size="sm" label={d ? `${d} 日後` : "なし"} variant={days === d ? "selected" : "outline"} accessibilityState={{ selected: days === d }} onPress={() => setDays(d)} />
            ))}
          </View>
          <Button variant="primary" size="lg" icon="target" label={busy ? "作っています…" : `${formatNumber(amount || 0)} sats のゴールを作る`} disabled={busy} onPress={() => void create()} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
