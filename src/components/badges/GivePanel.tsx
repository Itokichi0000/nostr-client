// 自分のバッジを贈る（kind 8）：フォローの人から選ぶか、npub を入れる。まとめの画面とバッジの画面で使う
import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { PeoplePicker } from "@/components/story/PeoplePicker";
import { TextField } from "@/components/TextField";
import { feedback } from "@/lib/feedback";
import { pubkeyFromInput } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { forgetBadgeAwards } from "@/nostr/badgeAwards";
import { awardBadge, type Badge } from "@/nostr/badges";
import { t } from "@/i18n";

/** 一度に贈れる人数（1 つの kind 8 の p タグ） */
export const MAX_AWARD = 50;

export function GivePanel({ badge, onGiven }: { badge: Badge; onGiven?: (people: string[]) => void }) {
  const me = useAccount((s) => s.pubkey);
  const [picking, setPicking] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const give = async (people: string[]) => {
    if (people.length === 0 || busy) return;
    setBusy(true);
    try {
      await awardBadge(badge, people);
      feedback.sent();
      toast(t("{n} 人に「{name}」を贈りました", { n: people.length, name: badge.name }));
      forgetBadgeAwards(badge.coord, me ?? undefined);
      setInput("");
      onGiven?.(people);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="gap-[8px] rounded-[14px] bg-soft p-[10px]">
      <Button variant="primary" icon="users" label={busy ? t("贈っています…") : t("フォローの人から選ぶ")} disabled={busy} onPress={() => setPicking(true)} />
      <View className="flex-row items-center gap-[8px]">
        <View className="flex-1">
          <TextField value={input} onChangeText={setInput} placeholder={t("npub（いくつかは空白で区切る）")} accessibilityLabel={t("贈る人の npub")} autoCapitalize="none" autoCorrect={false} />
        </View>
        <Button
          label={t("贈る")}
          disabled={busy}
          accessibilityLabel={t("npub の人に贈る")}
          onPress={() => {
            const pks = [...new Set(input.split(/[\s,、]+/).map((x) => pubkeyFromInput(x)).filter((x): x is string => !!x))];
            if (pks.length === 0) return toast(t("npub の形で入れてください"), "error");
            void give(pks.slice(0, MAX_AWARD));
          }}
        />
      </View>
      <PeoplePicker
        visible={picking}
        initial={[]}
        title={t("バッジを贈る人を選ぶ")}
        searchLabel={t("贈る人を名前でさがす")}
        max={MAX_AWARD}
        doneLabel={(n) => t("{n} 人に贈る", { n })}
        onClose={() => setPicking(false)}
        onDone={(people) => {
          setPicking(false);
          void give(people);
        }}
      />
    </View>
  );
}
