import { useProfileValue } from "@nostr-dev-kit/react";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { Avatar } from "@/components/Avatar";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { SAISEN_PRESETS, SaisenBox, SaisenThanks, SaisenToggle } from "@/components/zap/Saisen";
import { ScreenOverlays } from "@/components/overlay/ScreenOverlays";
import { toast } from "@/components/overlay/Toast";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber, snippet } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { useNote } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { loadWallet, prefetchZap, sendZap, useWallet, type ZapStep } from "@/nostr/wallet";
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
  // お賽銭の見た目（設定「Zap を賽銭箱にする」。払い方は同じで、絵と金額の札だけ変わる）
  const saisen = usePrefs((p) => p.saisenZap);
  const [thanks, setThanks] = useState(false);
  // 設定の「既定の金額」を最初から選んでおく
  const [amount, setAmount] = useState(() => {
    // お賽銭のときは「ご縁（5）」から
    if (usePrefs.getState().saisenZap) return SAISEN_PRESETS[0].sats;
    const d = usePrefs.getState().zapAmount;
    return PRESETS.includes(d) ? d : PRESETS[0];
  });
  const [custom, setCustom] = useState(() => {
    if (usePrefs.getState().saisenZap) return "";
    const d = usePrefs.getState().zapAmount;
    return PRESETS.includes(d) ? "" : String(d);
  });
  const [comment, setComment] = useState("");
  const [step, setStep] = useState<ZapStep | null>(null);
  const sending = step !== null && step !== "done";
  // この画面がまだあるか。払っているあいだに閉じたら、払い終わっても前の画面まで戻さない
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    loadWallet();
  }, []);
  // 相手の LNURL を先に取りに行っておく（押してから待たないように）
  const lud16 = typeof profile?.lud16 === "string" ? profile.lud16 : null;
  useEffect(() => prefetchZap(lud16), [lud16]);

  const sats = custom ? Number(custom) : amount;
  const lightning = typeof profile?.lud16 === "string" || typeof profile?.lud06 === "string";
  const walletReady = wallet.status === "ready";

  const send = async () => {
    if (!recipient || sending) return;
    // 押せない理由は、押したときに知らせる（黙って押せないままにしない）
    if (!sats) return toast("1 sats 以上の金額を入れてください", "error");
    if (!walletReady) return toast(wallet.status === "loading" ? "ウォレットに接続中です。少し待ってください" : "ウォレットがつながっていません。設定 → ウォレットで NWC をつないでください", "error");
    setStep("invoice");
    feedback.press();
    try {
      const target = note ?? ndk.getUser({ pubkey: recipient });
      await sendZap(target, sats, comment, setStep);
      // 払えたら、金額に合わせた長さでビリビリッ
      feedback.zap(sats);
      if (saisen) {
        // 五円玉が落ちて「チャリン」を見せてから閉じる
        toast(`🪙 ${formatNumber(sats)} sats を納めました`);
        setThanks(true);
        setTimeout(() => {
          if (alive.current) goBack();
        }, 1700);
        return;
      }
      toast(`⚡ ${formatNumber(sats)} sats を送りました`);
      if (alive.current) goBack();
    } catch (e) {
      setStep(null);
      feedback.error();
      Alert.alert("Zap を送れませんでした", e instanceof Error ? e.message : String(e));
    }
  };

  const keyboardInset = useKeyboardInset();
  return (
    // iOS のシートの中では KeyboardAvoidingView が効かないので、キーボードの高さだけ下をあける
    <View style={{ flex: 1, backgroundColor: colors.panel, paddingBottom: keyboardInset }}>
      {/* 払っているあいだは、下へはらってシートを閉じられないようにする */}
      <Stack.Screen options={{ gestureEnabled: !sending }} />
      <View className="items-center pt-[8px]">
        <View className="h-[5px] w-[40px] rounded-full bg-line" />
      </View>
      <View className="flex-row items-center gap-[10px] px-[16px] pb-[4px] pt-[10px]">
        {recipient ? <Avatar pubkey={recipient} size={40} /> : null}
        <View className="flex-1">
          <Txt round accessibilityRole="header" className="text-[17px]" numberOfLines={1}>
            {recipient ? displayName(profile, recipient) : "…"} に{saisen ? "お賽銭" : " Zap"}
          </Txt>
          {note ? (
            <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
              {snippet(note.content, 60)}
            </Txt>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="閉じる"
          hitSlop={12}
          onPress={goBack}
          className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip"
        >
          <Icon name="close" size={16} tone="sub" />
        </Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + 12 }}>
        {profile && !lightning ? (
          <Txt tone="hot" className="px-[16px] pt-[6px] text-[12px] leading-[18px]">
            この人はライトニングアドレスを登録していないため、Zap を受け取れないかもしれません
          </Txt>
        ) : null}

        <View className="gap-[10px] px-[16px] py-[12px]">
          {/* お賽銭：賽銭箱の絵と、ご縁の金額の札 */}
          <View className="flex-row justify-end">
            <SaisenToggle />
          </View>
          {saisen ? (
            <View className="items-center">
              <View>
                <SaisenBox />
                {thanks ? <SaisenThanks sats={sats} /> : null}
              </View>
            </View>
          ) : null}
          {saisen ? (
            <View className="flex-row flex-wrap gap-[6px]">
              {SAISEN_PRESETS.map(({ sats: p, label }) => (
                <Button
                  key={p}
                  label={`${label} ${p}`}
                  variant={!custom && amount === p ? "selected" : "outline"}
                  accessibilityState={{ selected: !custom && amount === p }}
                  onPress={() => {
                    if (custom || amount !== p) feedback.tap();
                    setCustom("");
                    setAmount(p);
                  }}
                />
              ))}
            </View>
          ) : null}
          <View className="flex-row flex-wrap gap-[6px]">
            {PRESETS.map((p) => (
              <Button
                key={p}
                icon="zap"
                label={formatNumber(p)}
                variant={!custom && amount === p ? "selected" : "outline"}
                accessibilityState={{ selected: !custom && amount === p }}
                onPress={() => {
                  // 金額を替えるたびに、カチッ
                  if (custom || amount !== p) feedback.tap();
                  setCustom("");
                  setAmount(p);
                }}
              />
            ))}
          </View>
          <TextField
            value={custom}
            onChangeText={(t) => setCustom(t.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, ""))}
            placeholder="ほかの金額（sats）"
            accessibilityLabel="金額（sats）"
            keyboardType="number-pad"
            maxLength={9}
          />
          {custom && !sats ? (
            <Txt tone="hot" className="text-[12px]">
              1 sats 以上を入れてください
            </Txt>
          ) : null}
          <TextField value={comment} onChangeText={setComment} placeholder="ひとこと（なくても大丈夫）" accessibilityLabel="コメント" />
        </View>

        {!walletReady ? (
          <View className="mx-[16px] mb-[10px] flex-row items-center gap-[10px] rounded-[16px] rounded-bl-[6px] bg-chip px-[12px] py-[10px]">
            <Icon name="zap" size={16} tone={wallet.status === "error" ? "hot" : "sub"} />
            <Txt tone={wallet.status === "error" ? "hot" : "sub"} className="flex-1 text-[12px] leading-[18px]">
              {wallet.status === "loading"
                ? "ウォレットに接続中…"
                : wallet.status === "error"
                  ? `ウォレットにつながりません：${wallet.error ?? ""}`
                  : "ウォレットがつながっていません。NWC をつなぐと Zap を送れます"}
            </Txt>
            {wallet.status !== "loading" ? <Button size="sm" icon="gear" label="設定" onPress={() => router.push({ pathname: "/settings", params: { section: "wallet" } })} /> : null}
          </View>
        ) : null}
        <View className="mx-[16px] flex-row items-center justify-between gap-[8px] rounded-[18px] bg-soft px-[16px] py-[12px]">
          <View className="shrink flex-row items-baseline gap-[6px]">
            <Txt
              round
              tone="accent"
              className="shrink text-[48px] leading-[54px]"
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {formatNumber(sats || 0)}
            </Txt>
            <Txt tone="sub" className="text-[13px]">
              sats
            </Txt>
          </View>
          <Button
            icon="zap"
            label={step === "invoice" ? "請求書を取得中…" : step === "pay" ? "支払い中…" : step === "done" ? (saisen ? "納めました" : "送りました") : saisen ? "お賽銭を入れる" : "Zap する"}
            variant="primary"
            size="lg"
            disabled={sending || !recipient}
            onPress={send}
          />
        </View>
        {walletReady ? (
          <View className="px-[16px] pt-[10px]">
            <Txt tone="sub" className="text-[12px] leading-[18px]">
              {`ウォレット：${wallet.alias ?? "NWC"}${wallet.balance !== undefined ? ` · 残高 ${formatNumber(wallet.balance)} sats` : ""}`}
            </Txt>
          </View>
        ) : null}
      </ScrollView>
      {/* iPhone ではこの画面がシートになるので、知らせをこの中にも置く（hostStack.ts） */}
      <ScreenOverlays />
    </View>
  );
}
