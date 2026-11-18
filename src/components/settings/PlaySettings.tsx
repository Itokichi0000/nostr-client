// 設定 →「遊び機能」：演出・遊びの機能を、ひとつずつオン・オフする（機能フラグ）。
// 機能の表は lib/play/features.ts。ここは表から行を作るだけ（機能を足しても、この画面は直さなくてよい）
import { useEffect } from "react";
import { Platform, Pressable, View, type GestureResponderEvent } from "react-native";

import { playFx } from "@/components/fx/fxBus";
import type { FxKind } from "@/components/fx/particles";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback, type Sound } from "@/lib/feedback";
import { formatNumber } from "@/lib/format";
import { forgetLocalStats, loadLocalStats, todayKey, useLocalStats } from "@/lib/localStats";
import { PLAY_FEATURES, PLAY_GROUPS, playSupported, type PlayFeature } from "@/lib/play/features";
import { usePlayFlags } from "@/lib/play/flags";
import { usePrefs } from "@/lib/prefs";
import { currentStreak, emptyDay } from "@/lib/statsMath";
import { useAccount } from "@/nostr/account";
import { Block, Card, Row, SwitchRow } from "./parts";
import "./play/index";
import { hasPlayDetail, PlayDetailSlot } from "./play/registry";

/** 機能 1 つの行。値は、自分で選んだもの（なければ初期値）。前からある設定に値があるものは、そちらを読み書きする */
function FeatureRow({ feature, fxOff }: { feature: PlayFeature; fxOff: boolean }) {
  const stored = usePlayFlags((s) => s.on[feature.id]);
  const legacy = usePrefs((s) => (feature.pref ? s[feature.pref] : undefined));
  const setOn = usePlayFlags((s) => s.setOn);
  const value = (feature.pref ? legacy : stored) ?? feature.defaultOn;
  const hint = feature.net ? t("{desc}（{host} に接続します）", { desc: t(feature.desc), host: feature.net }) : t(feature.desc);
  // 「演出を出す」がオフのあいだ、演出の行は押せない（選んだ値は残る）
  // 細かい設定（時間帯・音など）は、その機能がオンのあいだだけ、スイッチの下に出す（components/settings/play）
  const detail = value && !(fxOff && feature.kind === "fx") && hasPlayDetail(feature.id);
  return (
    <>
      <SwitchRow label={t(feature.label)} hint={hint} value={value} onChange={(on) => setOn(feature.id, on)} disabled={fxOff && feature.kind === "fx"} />
      {detail ? <PlayDetailSlot id={feature.id} /> : null}
    </>
  );
}

const FX_TRIALS: { kind: FxKind; label: string; sound?: Sound }[] = [
  { kind: "smoke", label: "煙", sound: "puff" }, // i18n-ignore
  { kind: "fire", label: "火", sound: "crackle" }, // i18n-ignore
  { kind: "confetti", label: "紙吹雪", sound: "pop" }, // i18n-ignore
  { kind: "emojiRain", label: "絵文字の雨" }, // i18n-ignore
  { kind: "coins", label: "コイン", sound: "coin" }, // i18n-ignore
];

/** 演出をためす札（押したところから粒が出る） */
function FxTrials({ fxOff }: { fxOff: boolean }) {
  const press = (trial: (typeof FX_TRIALS)[number], e: GestureResponderEvent) => {
    feedback.tap();
    const { pageX, pageY } = e.nativeEvent;
    const at = Number.isFinite(pageX) && Number.isFinite(pageY) && (pageX > 0 || pageY > 0) ? { x: pageX, y: pageY } : undefined;
    playFx({ kind: trial.kind, at, sound: trial.sound, emoji: trial.kind === "emojiRain" ? ["🔥", "👏", "🎉", "⚡"] : undefined });
  };
  return (
    <Block>
      <View className="flex-row flex-wrap gap-[8px]" style={{ opacity: fxOff ? 0.45 : 1 }}>
        {FX_TRIALS.map((trial) => (
          <Pressable
            key={trial.kind}
            accessibilityRole="button"
            accessibilityLabel={t("演出をためす：{name}", { name: t(trial.label) })}
            onPress={(e) => press(trial, e)}
            className="h-[36px] items-center justify-center rounded-full bg-chip px-[14px]"
          >
            <Txt round className="text-[14px]">
              {t(trial.label)}
            </Txt>
          </Pressable>
        ))}
      </View>
    </Block>
  );
}

/** この端末で数えた記録（lib/localStats.ts）。フェーズ 7 の実績・焚き火が使うもとの数 */
function LocalStatsCard() {
  const pubkey = useAccount((s) => s.pubkey);
  // 保存してある記録を読み込む（まだ何も数えていないアカウントでも、今日から数えはじめる）
  useEffect(() => loadLocalStats(pubkey), [pubkey]);
  const stats = useLocalStats((s) => (pubkey ? s.byOwner[pubkey] : undefined));
  if (!pubkey) return null;
  const today = todayKey();
  const day = stats?.days[today] ?? emptyDay();
  const streak = currentStreak(stats?.days ?? {}, today);
  const clear = () =>
    Alert.alert(t("この端末の記録を消しますか？"), t("投稿数・もらった反応・連続投稿日数を、今日から数え直します。投稿そのものは消えません。"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("消す"), style: "destructive", onPress: () => forgetLocalStats(pubkey) },
    ]);
  return (
    <Card
      title={t("この端末の記録")}
      footer={t("この端末の Noroshi で数えたものだけです。端末の中にだけ置き、リレーには出しません。")}
      testID="play-local-stats"
    >
      <Row testID="play-stat-posts" label={t("今日の投稿")} value={formatNumber(day.posts)} chevron={false} />
      <Row testID="play-stat-reactions" label={t("今日もらった反応")} value={formatNumber(day.reactions + day.replies)} chevron={false} />
      <Row testID="play-stat-zaps" label={t("今日もらった Zap")} value={t("{n} sats", { n: formatNumber(day.satsIn) })} chevron={false} />
      <Row testID="play-stat-streak" label={t("連続投稿")} value={t("{n} 日", { n: streak.days })} chevron={false} />
      <Row label={t("記録を消す")} tone="hot" onPress={clear} chevron={false} />
    </Card>
  );
}

export function PlaySettings() {
  const fxOff = usePlayFlags((s) => s.fxOff);
  const setFxOff = usePlayFlags((s) => s.setFxOff);
  const sound = usePrefs((s) => s.sound);
  const setSound = usePrefs((s) => s.setSound);
  const groups = PLAY_GROUPS.map((g) => ({ ...g, features: PLAY_FEATURES.filter((f) => f.group === g.id && playSupported(f, Platform.OS)) })).filter((g) => g.features.length > 0);

  return (
    <>
      <Card title={t("まとめて")} footer={t("端末の「視差効果を減らす」がオンのときも、演出は出しません。")}>
        <SwitchRow label={t("演出を出す")} hint={t("オフにすると、花火・粒などの演出を全部止めます")} value={!fxOff} onChange={(on) => setFxOff(!on)} />
        <SwitchRow label={t("効果音")} hint={t("演出の音も、ここに従います")} value={sound} onChange={setSound} />
      </Card>
      {groups.map((g) => (
        <Card key={g.id} title={t(g.label)} testID={`play-group-${g.id}`}>
          {g.features.map((f) => (
            <FeatureRow key={f.id} feature={f} fxOff={fxOff} />
          ))}
        </Card>
      ))}
      <Card title={t("演出をためす")} footer={t("押したところから出ます。これから足す遊び機能が、この演出を使います。")}>
        <FxTrials fxOff={fxOff} />
      </Card>
      <LocalStatsCard />
    </>
  );
}
