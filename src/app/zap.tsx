import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { DashedLine } from "@/components/DashedLine";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { toast } from "@/components/overlay/Toast";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber, snippet } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useNote } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { loadWallet, sendZap, useWallet } from "@/nostr/wallet";
import { useTheme } from "@/theme/ThemeProvider";

const PRESETS = [21, 210, 2100, 21000];

/** Zap のシート。金額のプリセット、コメント、送信 */
export default function ZapSheet() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ event?: string; pubkey?: string }>();
  const note = useNote(params.event);
  const recipient = note?.pubkey ?? params.pubkey;
  const profile = useProfileValue(recipient);
  const wallet = useWallet();
  // 設定の「既定の金額」を最初から選んでおく
  const [amount, setAmount] = useState(() => {
    const d = usePrefs.getState().zapAmount;
    return PRESETS.includes(d) ? d : PRESETS[0];
  });
  const [custom, setCustom] = useState(() => {
    const d = usePrefs.getState().zapAmount;
    return PRESETS.includes(d) ? "" : String(d);
  });
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    loadWallet();
  }, []);

  const sats = custom ? Number(custom.replace(/[^0-9]/g, "")) : amount;
  const lightning = typeof profile?.lud16 === "string" || typeof profile?.lud06 === "string";

  const send = async () => {
    if (!recipient || !sats || sending) return;
    setSending(true);
    try {
      const target = note ?? ndk.getUser({ pubkey: recipient });
      await sendZap(target, sats, comment);
      feedback.zap();
      toast(`⚡ ${formatNumber(sats)} sats を送りました`);
      router.back();
    } catch (e) {
      feedback.error();
      Alert.alert("Zap を送れませんでした", e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1, backgroundColor: colors.papier, borderTopWidth: 3, borderColor: colors.encre }}
    >
      <View className="h-[30px] flex-row items-center border-b-[3px] border-encre px-[10px]">
        <View className="flex-1 flex-row items-center gap-[4px]">
          <Icon name="zap" size={12} tone="braise" />
          <Txt tone="braise" className="text-[12px]">
            NIP-57
          </Txt>
        </View>
        <Txt className="flex-1 text-center text-[14px]">zap.sh</Txt>
        <Txt tone="dim" className="flex-1 text-right text-[12px]" onPress={() => router.back()} accessibilityRole="button">
          ESC — 閉じる
        </Txt>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + 12 }}>
        <View className="gap-[6px] p-[12px]">
          <Txt className="text-[14px]">
            <Txt tone="encre">{recipient ? displayName(profile, recipient) : "…"}</Txt> に Zap
          </Txt>
          {note ? (
            <Txt tone="dim" className="text-[12px]" numberOfLines={2}>
              「{snippet(note.content, 60)}」
            </Txt>
          ) : null}
          {profile && !lightning ? (
            <Txt tone="braise" className="text-[12px]">
              この人はライトニングアドレスを登録していないため、Zap を受け取れないかもしれません
            </Txt>
          ) : null}
        </View>
        <DashedLine />

        <View className="gap-[10px] p-[12px]">
          <View className="flex-row flex-wrap gap-[6px]">
            {PRESETS.map((p) => (
              <Button
                key={p}
                icon="zap"
                label={formatNumber(p)}
                variant={!custom && amount === p ? "selected" : "outline"}
                accessibilityState={{ selected: !custom && amount === p }}
                onPress={() => {
                  setCustom("");
                  setAmount(p);
                }}
              />
            ))}
          </View>
          <TextField
            value={custom}
            onChangeText={setCustom}
            placeholder="ほかの金額（sats）_"
            accessibilityLabel="金額（sats）"
            keyboardType="number-pad"
          />
          <TextField value={comment} onChangeText={setComment} placeholder="comment_" accessibilityLabel="コメント" />
        </View>
        <DashedLine />

        <View className="flex-row items-center justify-between gap-[8px] p-[12px]">
          <View className="shrink flex-row items-baseline gap-[6px]">
            <Txt
              pixel
              tone="encre"
              className="shrink text-[64px] leading-[60px]"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ textShadowColor: colors.rouille, textShadowOffset: { width: 4, height: 4 }, textShadowRadius: 0 }}
            >
              {formatNumber(sats || 0)}
            </Txt>
            <Txt tone="dim" className="text-[13px]">
              sats
            </Txt>
          </View>
          <Button
            icon="zap"
            label={sending ? "sending…" : "send"}
            variant="primary"
            size="lg"
            disabled={sending || !sats || !recipient || wallet.status !== "ready"}
            onPress={send}
          />
        </View>
        <View className="px-[12px]">
          <Txt tone={wallet.status === "error" ? "braise" : "dim"} className="text-[11px]">
            {wallet.status === "ready"
              ? `wallet: ${wallet.alias ?? "NWC"}${wallet.balance !== undefined ? ` · 残高 ${formatNumber(wallet.balance)} sats` : ""}`
              : wallet.status === "loading"
                ? "> ウォレットに接続中_"
                : wallet.status === "error"
                  ? `ウォレットにつながりません：${wallet.error ?? ""}`
                  : "ウォレットがつながっていません。Me → settings.cfg → ウォレットで NWC をつないでください"}
          </Txt>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
