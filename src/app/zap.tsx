import { useProfileValue } from "@nostr-dev-kit/react";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { Avatar } from "@/components/Avatar";
import { Kick } from "@/components/Flair";
import { Enter, SwitchFace } from "@/components/motion";
import { ZapCharge } from "@/components/zap/ZapCharge";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { SAISEN_PRESETS, SaisenBox, SaisenThanks, SaisenToggle } from "@/components/zap/Saisen";
import { ZapInvoices } from "@/components/zap/ZapInvoices";
import { ZapSplitList } from "@/components/zap/ZapSplitList";
import { ScreenOverlays } from "@/components/overlay/ScreenOverlays";
import { toast } from "@/components/overlay/Toast";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber, snippet } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { emitPlazaFx } from "@/lib/plazaFx";
import { usePrefs } from "@/lib/prefs";
import { markReacted, markZapped } from "@/lib/reactionFx";
import { stopIfSecret } from "@/lib/secretGuard";
import { useNote } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { verified } from "@/nostr/sigQueue";
import { loadWallet, prefetchZap, requestZapInvoices, sendZap, useWallet, type ZapInvoice, type ZapStep } from "@/nostr/wallet";
import { watchZapReceipts } from "@/nostr/zapWatch";
import { useTheme } from "@/theme/ThemeProvider";
// Zap の金額の並び（設定 → ウォレット で変えられる。Amethyst・細かい動き（書く））
import { useUxPrefs } from "@/lib/uxPrefs";

/** ウォレットのアプリで払う Zap の受領を、これだけ待って届かなければ「払えたかわかりません」と出す（そのあとも待ち続ける） */
const RECEIPT_WAIT_MS = 3 * 60_000;

/** Zap のシート。金額のプリセット、コメント、送信 */
export default function ZapSheet() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ event?: string; pubkey?: string }>();
  const note = useNote(params.event);
  // 投稿への Zap は、宛先を投稿の作者だけから決める（アプリの中からは、投稿か人のどちらか一方しか渡さない）。
  // 両方を書いたリンクだと、投稿が読み込めるまで別の人の名前を出し、読み込めたとたんに宛先が投稿の作者に替わっていた
  const recipient = params.event ? note?.pubkey : typeof params.pubkey === "string" ? params.pubkey : undefined;
  const profile = useProfileValue(recipient);
  const wallet = useWallet();
  // お賽銭の見た目（設定「Zap を賽銭箱にする」。払い方は同じで、絵と金額の札だけ変わる）
  const saisen = usePrefs((p) => p.saisenZap);
  const [thanks, setThanks] = useState(false);
  // 金額の札の並び（設定で変えられる）
  const presets = useUxPrefs((s) => s.zapPresets);
  // 設定の「既定の金額」を最初から選んでおく
  const [amount, setAmount] = useState(() => {
    // お賽銭のときは「ご縁（5）」から
    if (usePrefs.getState().saisenZap) return SAISEN_PRESETS[0].sats;
    const d = usePrefs.getState().zapAmount;
    const list = useUxPrefs.getState().zapPresets;
    return list.includes(d) ? d : list[0];
  });
  const [custom, setCustom] = useState(() => {
    if (usePrefs.getState().saisenZap) return "";
    const d = usePrefs.getState().zapAmount;
    return useUxPrefs.getState().zapPresets.includes(d) ? "" : String(d);
  });
  const [comment, setComment] = useState("");
  // 名前を出さずに送る（NIP-57 の匿名の Zap。使い捨ての鍵で署名する）
  const [anon, setAnon] = useState(false);
  const [step, setStep] = useState<ZapStep | null>(null);
  const sending = step !== null && step !== "done";
  // 払えなかった回数（金額の札を小さく横に揺らして、元に戻ったことを見せる。わけはダイアログで出す）
  const [fails, setFails] = useState(0);
  // ウォレットなしで払うとき：受け取った請求書・払われたもの・待ちすぎ・受け取れなかった分
  const [invoices, setInvoices] = useState<ZapInvoice[] | null>(null);
  const [paid, setPaid] = useState<Set<string>>(() => new Set());
  const [late, setLate] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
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
  // 投稿の署名を確かめる（受け取る人は投稿の中身で決まる。偽の投稿なら、受け取る人も偽物が決めたもの）。送るときにも確かめる
  const [genuine, setGenuine] = useState<{ id: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!note) return;
    let alive = true;
    void verified(note).then((ok) => {
      if (alive) setGenuine({ id: note.id, ok });
    });
    return () => {
      alive = false;
    };
  }, [note]);
  const checked = !!note && genuine?.id === note.id;
  const forged = checked && !genuine?.ok;
  // 相手の LNURL を先に取りに行っておく（押してから待たないように）
  const lud16 = typeof profile?.lud16 === "string" ? profile.lud16 : null;
  useEffect(() => prefetchZap(lud16), [lud16]);

  const sats = custom ? Number(custom) : amount;
  const lightning = typeof profile?.lud16 === "string" || typeof profile?.lud06 === "string";
  const walletReady = wallet.status === "ready";

  /** 払えたあと：ビリビリッ、お賽銭なら五円玉が落ちるのを見せてから閉じる */
  const finish = (total: number) => {
    feedback.zap(total);
    if (saisen) {
      toast(`🪙 ${formatNumber(total)} sats を納めました`);
      setThanks(true);
      setTimeout(() => {
        if (alive.current) goBack();
      }, 1700);
      return;
    }
    toast(`⚡ ${formatNumber(total)} sats を送りました`);
    if (alive.current) goBack();
  };

  // 渡した請求書が払われたか、届いた受領で知る（ウォレットのアプリから戻ってきたときも作り直す）
  useEffect(() => {
    if (!invoices) return;
    const stop = watchZapReceipts(invoices, (id) => setPaid((prev) => new Set(prev).add(id)));
    const timer = setTimeout(() => setLate(true), RECEIPT_WAIT_MS);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [invoices]);
  const allPaid = !!invoices && invoices.length > 0 && invoices.every((i) => paid.has(i.requestId));
  const finished = useRef(false);
  useEffect(() => {
    if (!allPaid || !invoices || finished.current) return;
    finished.current = true;
    const total = invoices.reduce((n, i) => n + i.sats, 0);
    if (note) {
      markReacted(note.id);
      // 受領が届いた（払えた）ので、⚡ のボタンから「+21」を浮かべる
      markZapped(note.id, total);
    }
    emitPlazaFx({ kind: "zap", eventId: note?.id, pubkey: recipient ?? "", sats: total, at: Date.now() });
    // 「送りました」を少し見せてから閉じる
    setTimeout(() => {
      if (alive.current) finish(total);
    }, 900);
    // 払い終わったときに 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allPaid]);

  /** ウォレットをつないでいないとき（またはウォレットのアプリで払うとき）：請求書を受け取る */
  const makeInvoices = async () => {
    if (!recipient || sending) return;
    if (!sats) return toast("1 sats 以上の金額を入れてください", "error");
    // ひとことは Zap のリクエスト（kind 9734）に入り、相手のサーバーと受領（kind 9735）で公開される
    if (stopIfSecret(comment)) return;
    setStep("invoice");
    feedback.press();
    try {
      const target = note ?? ndk.getUser({ pubkey: recipient });
      const got = await requestZapInvoices(target, sats, comment, { anon });
      if (!alive.current) return;
      setStep(null);
      setPaid(new Set());
      setLate(false);
      setFailed(got.failed);
      finished.current = false;
      setInvoices(got.invoices);
    } catch (e) {
      setStep(null);
      setFails((n) => n + 1);
      feedback.error();
      Alert.alert("請求書を受け取れませんでした", e instanceof Error ? e.message : String(e));
    }
  };

  const send = async () => {
    if (!recipient || sending) return;
    // 押せない理由は、押したときに知らせる（黙って押せないままにしない）
    if (!sats) return toast("1 sats 以上の金額を入れてください", "error");
    if (wallet.status === "loading") return toast("ウォレットに接続中です。少し待ってください", "error");
    // ウォレットをつないでいなければ、請求書を受け取ってウォレットのアプリで払う
    if (!walletReady) return makeInvoices();
    if (stopIfSecret(comment)) return;
    setStep("invoice");
    feedback.press();
    try {
      const target = note ?? ndk.getUser({ pubkey: recipient });
      await sendZap(target, sats, comment, setStep, { anon });
      // 払えたら、金額に合わせた長さでビリビリッ
      finish(sats);
    } catch (e) {
      setStep(null);
      setFails((n) => n + 1);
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
        {invoices ? (
          <>
            {saisen && thanks ? (
              <View className="items-center pt-[8px]">
                <View>
                  <SaisenBox />
                  <SaisenThanks sats={sats} />
                </View>
              </View>
            ) : null}
            <ZapInvoices invoices={invoices} paid={paid} late={late} failed={failed} onRetry={() => setInvoices(null)} />
          </>
        ) : (
          <>
            {/* はじめての人に：sats が何か・取り消せないこと（お金を動かす画面なので、いつも 1 行だけ出す） */}
            <Txt tone="sub" className="px-[16px] pt-[8px] text-[12px] leading-[18px]">
              Zap は、ビットコインの小さな単位（sats）で送る投げ銭です。送ると取り消せません。
            </Txt>
            {profile && !lightning ? (
              <Txt tone="hot" className="px-[16px] pt-[6px] text-[12px] leading-[18px]">
                この人は Zap の受け取り先（ライトニングアドレス）を登録していないようです。登録がないと送れません
              </Txt>
            ) : null}
            {forged ? (
              <Txt tone="hot" className="px-[16px] pt-[6px] text-[12px] leading-[18px]">
                この投稿の署名が確かめられません（偽の投稿かもしれません）。Zap は送れません
              </Txt>
            ) : null}
            {/* Zap を分ける投稿は、だれにいくら払うかを先に見せる（署名を確かめてから） */}
            {note && checked && !forged ? <ZapSplitList note={note} sats={sats || 0} /> : null}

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
                {presets.map((p) => (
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
              {/* 名前を出さずに送る（NIP-57 の匿名の Zap） */}
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel="名前を出さずに送る"
                accessibilityHint="相手には、だれが送ったかわかりません。ひとことは見えます"
                accessibilityState={{ checked: anon }}
                aria-checked={anon}
                onPress={() => {
                  feedback.tap();
                  setAnon((v) => !v);
                }}
                className="min-h-[36px] flex-row items-center gap-[12px]"
              >
                <View className="flex-1 gap-[2px]">
                  <Txt className="text-[14px]">名前を出さずに送る</Txt>
                  <Txt tone="sub" className="text-[11.5px] leading-[16px]">
                    相手には、だれが送ったかわかりません（ひとことは見えます）
                  </Txt>
                </View>
                <SwitchFace on={anon} />
              </Pressable>
            </View>

            {!walletReady ? (
              <View className="mx-[16px] mb-[10px] flex-row items-center gap-[10px] rounded-[16px] rounded-bl-[6px] bg-chip px-[12px] py-[10px]">
                <Icon name="zap" size={16} tone={wallet.status === "error" ? "hot" : "sub"} />
                <Txt tone={wallet.status === "error" ? "hot" : "sub"} className="flex-1 text-[12px] leading-[18px]">
                  {wallet.status === "loading"
                    ? "ウォレットに接続中…"
                    : wallet.status === "error"
                      ? `ウォレットにつながりません：${wallet.error ?? ""}。請求書を作って、ウォレットのアプリで払うこともできます`
                      : "ウォレットをつないでいません。請求書を作って、ウォレットのアプリで払えます"}
                </Txt>
                {wallet.status !== "loading" ? (
                  <Button size="sm" icon="gear" label="つなぐ" onPress={() => router.push({ pathname: "/settings", params: { section: "wallet" } })} />
                ) : null}
              </View>
            ) : null}
            {/* 払えなかったら、この札が小さく横に首を振って元に戻る（払えたときの演出は出さない） */}
            <Kick fire={fails} kind="shake">
            <View className="mx-[16px] flex-row items-center justify-between gap-[8px] rounded-[18px] bg-soft px-[16px] py-[12px]">
              <View className="shrink flex-row items-center gap-[6px]">
                {/* 払っているあいだだけ、稲妻がためるように明るくなる（ZapCharge） */}
                {sending ? (
                  <Enter playKey="charge" kind="pop">
                    <ZapCharge size={24} />
                  </Enter>
                ) : null}
                <View className="shrink flex-row items-baseline gap-[6px]">
                  <Txt round tone="accent" className="shrink text-[48px] leading-[54px]" numberOfLines={1} adjustsFontSizeToFit>
                    {formatNumber(sats || 0)}
                  </Txt>
                  <Txt tone="sub" className="text-[13px]">
                    sats
                  </Txt>
                </View>
              </View>
              <Button
                icon="zap"
                label={
                  step === "invoice"
                    ? "請求書を取得中…"
                    : step === "pay"
                      ? "支払い中…"
                      : step === "done"
                        ? saisen
                          ? "納めました"
                          : "送りました"
                        : saisen
                          ? "お賽銭を入れる"
                          : "Zap する"
                }
                variant="primary"
                size="lg"
                disabled={sending || !recipient}
                onPress={send}
              />
            </View>
            </Kick>
            {walletReady ? (
              <View className="flex-row flex-wrap items-center justify-between gap-[8px] px-[16px] pt-[10px]">
                <Txt tone="sub" className="shrink text-[12px] leading-[18px]">
                  {`ウォレット：${wallet.alias ?? "NWC"}${wallet.balance !== undefined ? ` · 残高 ${formatNumber(wallet.balance)} sats` : ""}`}
                </Txt>
                {/* つないだウォレットのほかで払うとき（請求書を受け取って、ほかのウォレットのアプリで払う） */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="ほかのウォレットで払う（請求書を作る）"
                  hitSlop={8}
                  disabled={sending}
                  onPress={() => void makeInvoices()}
                >
                  <Txt tone="accent" className="text-[12px] font-bold">
                    ほかのウォレットで払う
                  </Txt>
                </Pressable>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
      {/* iPhone ではこの画面がシートになるので、知らせをこの中にも置く（hostStack.ts） */}
      <ScreenOverlays />
    </View>
  );
}
