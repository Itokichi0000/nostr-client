// 年賀状を送る（DM）。見出しと定型の文を選び、ひとことを足して送る。画像にせず、本文＋["noroshi-card","nengajo","<干支>","<年>"]
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { NENGAJO_HEADLINES, NENGAJO_MESSAGES, NengajoCard, nengajoText } from "@/components/dm/Nengajo";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { etoOf, ETO_INFO, nengajoYear } from "@/lib/eto";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { nengajoTags } from "@/nostr/dm/extras";
import { sendDm } from "@/nostr/dm/store";
import { t } from "@/i18n";

const MAX_EXTRA = 60;

function Choice({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={label}
      onPress={() => {
        if (!on) feedback.tap();
        onPress();
      }}
      className={`rounded-[14px] border px-[12px] py-[9px] ${on ? "border-accent bg-soft" : "border-line bg-chip"}`}
    >
      <Txt className={`text-[13.5px] leading-[19px] ${on ? "font-bold" : ""}`} tone={on ? "accent" : "fg"}>
        {label}
      </Txt>
    </Pressable>
  );
}

export default function NengajoScreen() {
  const { conv = "" } = useLocalSearchParams<{ conv: string }>();
  const year = useMemo(() => nengajoYear(), []);
  const eto = etoOf(year);
  const [headline, setHeadline] = useState<string>(NENGAJO_HEADLINES[0]);
  const [message, setMessage] = useState<string>(NENGAJO_MESSAGES[0]);
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const body = nengajoText(headline, message, eto, year, extra);

  const send = async () => {
    if (!conv || busy) return;
    // 秘密鍵（nsec1…）が入っていたら送らない（DM のメッセージと同じ）
    if (stopIfSecret(extra)) return;
    setBusy(true);
    feedback.send();
    try {
      await sendDm(conv, body, nengajoTags(eto, year));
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
      <Window title={t("年賀状")} onClose={goBack}>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 16 }}>
          <View className="items-center">
            <NengajoCard content={body} eto={eto} year={year} />
          </View>
          <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
            {t("{year}年は{eto}年（{yomi}どし）。Noroshi ではこのカードで、ほかのアプリでは文として届きます", { year, eto, yomi: ETO_INFO[eto].yomi, animal: t(eto) })}
          </Txt>
          <View className="gap-[8px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("見出し")}
            </Txt>
            <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-[8px]">
              {NENGAJO_HEADLINES.map((h) => (
                <Choice key={h} label={h} on={headline === h} onPress={() => setHeadline(h)} />
              ))}
            </View>
          </View>
          <View className="gap-[8px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("文")}
            </Txt>
            <View accessibilityRole="radiogroup" className="gap-[8px]">
              {NENGAJO_MESSAGES.map((m) => (
                <Choice key={m} label={m} on={message === m} onPress={() => setMessage(m)} />
              ))}
            </View>
          </View>
          <View className="gap-[6px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("ひとこと（なくても大丈夫・{n} 文字まで）", { n: MAX_EXTRA })}
            </Txt>
            <TextField
              value={extra}
              // 字数で切る前に秘密鍵を見る（切ると秘密鍵の形でなくなり、見つけられない）
              onChangeText={(t) => {
                if (!stopIfSecret(t)) setExtra(t.slice(0, MAX_EXTRA));
              }}
              placeholder={t("例：今年もお茶しましょう")}
              accessibilityLabel={t("年賀状のひとこと")}
            />
          </View>
          <Button variant="primary" size="lg" icon="send" label={t("年賀状を送る")} disabled={busy} onPress={() => void send()} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
