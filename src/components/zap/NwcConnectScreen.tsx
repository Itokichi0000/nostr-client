// ウォレットのアプリから戻ってきたとき（satsosnostr://nwc-connect?state=<合言葉>&value=nostr+walletconnect://…）の画面。
// このアプリから頼んだ返事（合言葉が合う）なら、すぐにつなぐ。合言葉のない・合わない返事（だれかが送ったリンク）は、
// どのウォレットかを見せて「つなぐ」を押したときだけつなぐ。つなぐときの確かめは、貼り付けたときと同じ（connectWallet）
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { hostLabel } from "@/lib/urlParts";
import { parseNwcUri } from "@/nostr/nwc";
import { forgetPairing, isMyPairing, pairingValue, splitState } from "@/nostr/nwcPairing";
import { connectWallet, loadWallet, useWallet } from "@/nostr/wallet";

type Phase = "invalid" | "ask" | "connecting" | "failed";

const openWalletSettings = () => router.replace({ pathname: "/settings", params: { section: "wallet" } });

export function NwcConnectScreen() {
  const params = useLocalSearchParams();
  const wallet = useWallet();
  // 開いたときに 1 回だけ読む。受け取った接続文字列は、画面の中（メモリ）にだけ置き、URL からはすぐ消す（Web 版の履歴に残さない）
  const [got] = useState(() => {
    const value = pairingValue(params);
    const state = splitState(params).state;
    const parsed = value ? parseNwcUri(value) : null;
    return { value: parsed ? value : null, parsed, state, mine: !!parsed && isMyPairing(state) };
  });
  const uri = useRef<string | null>(got.value);
  const info = got.parsed;
  const [phase, setPhase] = useState<Phase>(!got.parsed ? "invalid" : got.mine ? "connecting" : "ask");
  const [error, setError] = useState("");

  const connect = async () => {
    const value = uri.current;
    if (!value) return;
    try {
      await connectWallet(value);
      uri.current = null;
      feedback.sent();
      toast("ウォレットをつなぎました");
      openWalletSettings();
    } catch (e) {
      feedback.error();
      setError(e instanceof Error ? e.message : String(e));
      setPhase("failed");
    }
  };
  const connectNow = () => {
    setPhase("connecting");
    void connect();
  };

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // 受け取った接続文字列を URL から消す（Web 版はブラウザの履歴に残さない。iPhone・Android は画面の中の値からも消す）
    // 画面の値から消すと、URL（Web 版）も書き直される。画面の準備が整ってから（すぐだと間に合わず、URL を元に戻される）
    const clear = Object.fromEntries(["value", "relay", "secret", "state"].filter((k) => k in params).map((k) => [k, ""]));
    setTimeout(() => {
      try {
        router.setParams(clear);
      } catch {
        // 画面を閉じたあとなど
      }
    }, 0);
    // 合言葉は 1 回だけ使える
    if (got.mine) forgetPairing();
    // このアプリから頼んだ返事なら、すぐにつなぐ。そうでなければ、いまつないでいるウォレットを読んで「入れ替わります」を出す
    if (got.mine) void Promise.resolve().then(connect);
    else void loadWallet();
    // 開いたときに 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const replacing = wallet.status === "ready";

  return (
    <ScreenFrame>
      <Window title="ウォレットをつなぐ" onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
          <View className="items-center gap-[10px] rounded-[24px] border border-line bg-panel px-[18px] py-[20px]">
            <View className="h-[56px] w-[56px] items-center justify-center rounded-full bg-soft">
              <Icon name="zap-filled" size={28} tone="accent" />
            </View>
            {phase === "invalid" ? (
              <>
                <Txt round className="text-center text-[17px]">
                  受け取った接続を読み取れませんでした
                </Txt>
                <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
                  ウォレットのアプリでもう一度つなぐか、接続文字列（nostr+walletconnect://…）を設定に貼り付けてください
                </Txt>
              </>
            ) : phase === "ask" ? (
              <>
                <Txt round className="text-center text-[17px]">
                  ウォレットから接続が届きました
                </Txt>
                <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
                  つなぐと、Zap とライトニングの請求書をこのウォレットで払います。自分でつなごうとしていないときは、つながないでください
                </Txt>
                {info ? (
                  <View className="w-full gap-[4px] rounded-[14px] bg-chip px-[12px] py-[10px]">
                    <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
                      {`ウォレットの鍵：${info.pubkey.slice(0, 8)}…${info.pubkey.slice(-6)}`}
                    </Txt>
                    <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
                      {`リレー：${info.relays.map((r) => hostLabel(r)).join("、")}`}
                    </Txt>
                  </View>
                ) : null}
                {replacing ? (
                  <Txt tone="hot" className="text-center text-[12.5px] leading-[19px]">
                    {`いまつないでいるウォレット（${wallet.alias ?? "NWC"}）と入れ替わります`}
                  </Txt>
                ) : null}
              </>
            ) : phase === "failed" ? (
              <>
                <Txt round className="text-center text-[17px]">
                  ウォレットにつながりませんでした
                </Txt>
                <Txt tone="hot" className="text-center text-[13px] leading-[20px]">
                  {error}
                </Txt>
              </>
            ) : (
              <Txt round className="text-center text-[17px]">
                ウォレットにつないでいます…
              </Txt>
            )}
          </View>
          {phase === "ask" || phase === "failed" ? (
            <View className="flex-row flex-wrap justify-center gap-[8px]">
              <Button variant="primary" icon="zap" label={phase === "failed" ? "もう一度つなぐ" : "つなぐ"} onPress={connectNow} />
              <Button label="やめる" onPress={goBack} />
            </View>
          ) : phase === "invalid" ? (
            <View className="flex-row justify-center">
              <Button icon="gear" label="ウォレットの設定を開く" onPress={openWalletSettings} />
            </View>
          ) : null}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
