// 名刺の交換の NFC のカード・シール（2026-11-19）。自分の QR の「名刺を交換」の下に出す。
// NFC のある iPhone・Android の新しいビルドだけ（lib/nfc.ts の nfcAvailable）。Web・Mac・前のビルドでは何も出さない
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { nfcAvailable, readMeetCard, writeMeetCard } from "@/lib/nfc";

function Action({ icon, label, busy, onPress }: { icon: IconName; label: string; busy: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={onPress}
      className="flex-1 flex-row items-center justify-center gap-[6px] rounded-[18px] bg-white/90 px-[8px] py-[11px]"
      style={({ pressed }) => ({ opacity: busy ? 0.5 : pressed ? 0.75 : 1 })}
    >
      <Icon name={icon} size={18} color="#2f2a3b" />
      <Txt className="shrink text-[12px] font-bold" style={{ color: "#2f2a3b" }} numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** 自分の名刺を NFC のカードに書き込む・相手の NFC のカードを読む */
export function NfcCardActions({ npub, width }: { npub: string; width: number }) {
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void nfcAvailable().then((ok) => live && setAvailable(ok));
    return () => {
      live = false;
    };
  }, []);
  if (!available) return null;

  const write = async () => {
    feedback.tap();
    setBusy(true);
    const r = await writeMeetCard(npub);
    setBusy(false);
    if (r.ok) {
      feedback.sent();
      toast(t("NFC のカードに名刺を書き込みました。相手がスマホをかざすと、名刺の交換が開きます"));
    } else if (!r.cancelled && r.message) toast(r.message, "error");
  };
  const read = async () => {
    feedback.tap();
    setBusy(true);
    const r = await readMeetCard();
    setBusy(false);
    if (r.ok) router.push(`/meet/${r.npub}`);
    else if (!r.cancelled && r.message) toast(r.message, "error");
  };

  return (
    <View className="gap-[8px] self-stretch" style={{ maxWidth: width, alignSelf: "center", width: "100%" }}>
      <View className="flex-row gap-[10px]">
        <Action icon="live" label={t("NFC カードに書き込む")} busy={busy} onPress={() => void write()} />
        <Action icon="live" label={t("相手のカードを読む")} busy={busy} onPress={() => void read()} />
      </View>
      <Txt className="text-center text-[11px] leading-[16px]" style={{ color: "rgba(255,255,255,0.9)" }}>
        {t("NFC のカード・シールに名刺を書き込んでおくと、スマホをかざすだけで交換できます（カードの前の中身は上書きされます）")}
      </Txt>
    </View>
  );
}
