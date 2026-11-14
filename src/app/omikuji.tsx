// 1 日 1 回のおみくじ（lib/omikuji.ts）。筒を振る → 棒が出る → 結果の紙。結果はそのまま投稿にできる
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { Button } from "@/components/Button";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { japanDay, kanjiDate, kanjiNumber } from "@/lib/japanDate";
import { goBack } from "@/lib/nav";
import { drawnToday, drawOmikuji, markDrawn, omikujiPost, type Omikuji } from "@/lib/omikuji";
import { useAccount } from "@/nostr/account";
import { isEnglish, t } from "@/i18n";

type Phase = "idle" | "shake" | "stick" | "result";

/** おみくじの筒（六角の木の筒に、赤い帯と「御神籤」） */
function Tsutsu({ phase }: { phase: Phase }) {
  const reduced = useReducedMotion();
  const rot = useSharedValue(0);
  const stick = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    if (phase === "shake") stick.set(0);
    if (phase === "shake")
      rot.set(
        withSequence(
          withTiming(-14, { duration: 110 }),
          withTiming(14, { duration: 160 }),
          withTiming(-12, { duration: 150 }),
          withTiming(12, { duration: 150 }),
          withTiming(-6, { duration: 130 }),
          withTiming(0, { duration: 120 }),
        ),
      );
    if (phase === "stick" || phase === "result") stick.set(withTiming(1, { duration: 420, easing: Easing.out(Easing.back(1.6)) }));
  }, [phase, reduced, rot, stick]);
  const body = useAnimatedStyle(() => ({ transform: [{ rotate: `${rot.value}deg` }] }));
  const stickStyle = useAnimatedStyle(() => ({ transform: [{ translateY: 46 - stick.value * 52 }], opacity: stick.value > 0.02 ? 1 : 0 }));
  const out = phase === "stick" || phase === "result";
  return (
    <Animated.View style={[{ width: 120, height: 190, alignItems: "center", transformOrigin: "bottom" }, body]}>
      {/* 出てくる棒（番号が書いてある） */}
      <Animated.View style={[{ position: "absolute", top: 0, width: 14, height: 70, alignItems: "center" }, reduced && out ? { transform: [{ translateY: -6 }] } : stickStyle]}>
        <View style={{ width: 12, height: 70, borderRadius: 3, backgroundColor: "#f3dfb4", borderWidth: 1, borderColor: "#c9a86a" }} />
      </Animated.View>
      <View style={{ position: "absolute", top: 50, width: 100, height: 140 }}>
        <Svg width={100} height={140} viewBox="0 0 100 140">
          <Path d="M10 8 L50 0 L90 8 L90 132 L50 140 L10 132 Z" fill="#b5803f" />
          <Path d="M50 0 L90 8 L90 132 L50 140 Z" fill="#9a6a30" />
          <Path d="M10 8 L50 0 L90 8 L50 16 Z" fill="#6e4a1e" />
          <Path d="M10 30 L50 38 L90 30 L90 44 L50 52 L10 44 Z" fill="#d9342b" />
          <Path d="M10 112 L50 120 L90 112 L90 122 L50 130 L10 122 Z" fill="#d9342b" />
        </Svg>
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 60, alignItems: "center" }}>
          {["御", "神", "籤"].map((c) => ( // i18n-ignore（筒の絵の文字）
            <Txt key={c} round className="text-[17px] leading-[19px]" style={{ color: "#fff7e6" }} maxFontSizeMultiplier={1}>
              {c}
            </Txt>
          ))}
        </View>
      </View>
    </Animated.View>
  );
}

/** 結果の紙 */
function Paper({ o }: { o: Omikuji }) {
  const [y, m, d] = o.day.split("-").map(Number);
  return (
    <View
      accessibilityLabel={t("おみくじの結果：{rank}（第{n}番）。{words}", { rank: t(o.rank), n: o.number, words: t(o.words) })}
      className="w-full gap-[12px] rounded-[18px] px-[18px] py-[16px]"
      style={{ backgroundColor: "#fffaf0", borderWidth: 1.5, borderColor: "#e8d9b8" }}
    >
      <View className="flex-row items-center justify-between">
        <Txt className="text-[12px]" style={{ color: "#8a6d3b" }}>
          {isEnglish() ? `No. ${o.number}` : t("第{n}番", { n: kanjiNumber(o.number) })}
        </Txt>
        <Txt className="text-[12px]" style={{ color: "#8a6d3b" }}>
          {kanjiDate({ y, m, d })}
        </Txt>
      </View>
      <View className="items-center gap-[4px]">
        <View className="h-[3px] w-[60%] rounded-full" style={{ backgroundColor: o.color, opacity: 0.6 }} />
        <Txt round className="text-[56px] leading-[66px]" style={{ color: o.color }} maxFontSizeMultiplier={1.1}>
          {t(o.rank)}
        </Txt>
        <View className="h-[3px] w-[60%] rounded-full" style={{ backgroundColor: o.color, opacity: 0.6 }} />
      </View>
      <Txt className="text-center text-[15px] leading-[24px]" style={{ color: "#3a2c1c" }}>
        {t(o.words)}
      </Txt>
      <View className="gap-[6px] rounded-[12px] px-[12px] py-[10px]" style={{ backgroundColor: "#f6ecd6" }}>
        {o.lines.map((l) => (
          <View key={l.label} className="flex-row gap-[10px]">
            <Txt className="w-[64px] text-[13px] font-bold" style={{ color: o.color }}>
              {t(l.label)}
            </Txt>
            <Txt className="flex-1 text-[13px] leading-[19px]" style={{ color: "#3a2c1c" }}>
              {t(l.text)}
            </Txt>
          </View>
        ))}
      </View>
      <View className="flex-row flex-wrap gap-[8px]">
        {[
          [t("ラッキー sats"), `${o.luckySats} sats`],
          [t("ラッキーなリレー"), o.luckyRelay],
          [t("ラッキーなもの"), o.luckyEmoji],
        ].map(([k, v]) => (
          <View key={k} className="min-w-[30%] flex-1 items-center gap-[2px] rounded-[12px] px-[8px] py-[8px]" style={{ backgroundColor: "#fff1ea" }}>
            <Txt className="text-[11px]" style={{ color: "#8a6d3b" }}>
              {k}
            </Txt>
            <Txt className="text-[14px] font-bold" style={{ color: "#3a2c1c" }} numberOfLines={1}>
              {v}
            </Txt>
          </View>
        ))}
      </View>
    </View>
  );
}

export default function OmikujiScreen() {
  const me = useAccount((s) => s.pubkey);
  const reduced = useReducedMotion();
  const today = useMemo(() => japanDay(), []);
  const result = useMemo(() => (me ? drawOmikuji(me, today) : null), [me, today]);
  // 今日もう引いていれば、はじめから結果を出す（引き直しても同じ）
  const [already] = useState(() => !!me && drawnToday(me, today));
  const [phase, setPhase] = useState<Phase>(already ? "result" : "idle");

  useEffect(() => {
    if (phase === "shake") {
      const t = setTimeout(() => {
        feedback.snap();
        setPhase("stick");
      }, reduced ? 0 : 900);
      return () => clearTimeout(t);
    }
    if (phase === "stick") {
      const t = setTimeout(() => {
        feedback.pop(true);
        setPhase("result");
      }, reduced ? 0 : 700);
      return () => clearTimeout(t);
    }
  }, [phase, reduced]);

  const draw = () => {
    if (!me || phase === "shake" || phase === "stick") return;
    feedback.press();
    markDrawn(me, today);
    setPhase("shake");
  };

  return (
    <ScreenFrame>
      <Window title={t("おみくじ")} onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 18, gap: 16, alignItems: "center" }}>
          <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
            {t("1 日 1 回。今日の運勢を占います（同じ日なら、何度引いても同じ結果です）")}
          </Txt>
          {phase === "result" && result ? (
            <Animated.View entering={reduced ? undefined : FadeInDown.duration(380)} style={{ width: "100%", gap: 14 }}>
              <Paper o={result} />
              {already ? (
                <Txt tone="sub" className="text-center text-[12px]">
                  {t("今日のおみくじはもう引きました。また明日（日本時間の 0 時に変わります）")}
                </Txt>
              ) : null}
              <Button
                variant="primary"
                icon="send"
                label={t("結果を投稿する")}
                onPress={() => router.push({ pathname: "/compose", params: { text: omikujiPost(result) } })}
              />
              <Button icon="repost" label={t("もう一度振る")} onPress={() => setPhase("shake")} />
            </Animated.View>
          ) : (
            <>
              <View className="items-center justify-center" style={{ height: 210 }}>
                <Tsutsu phase={phase} />
              </View>
              <Button variant="primary" size="lg" label={phase === "idle" ? t("おみくじを引く") : "…"} disabled={phase !== "idle"} onPress={draw} />
            </>
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
