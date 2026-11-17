// 投げ銭の瓶（遊び機能 zapJar。初期オフ）のプロフィールのカード：瓶の絵に、集まった額がたまる。押すと瓶へ Zap（いまの Zap の画面）。
// 自分のプロフィールでは、瓶がなければ「瓶を置く」（/jar-new）、あれば「瓶をしまう」（NIP-09 の削除依頼）。データは nostr/zapJar.ts
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { formatNumber, fullTime } from "@/lib/format";
import { jarFill } from "@/lib/play/reactMath";
import { removeGoal, useGoalRaised, useOpenGoal } from "@/nostr/zapJar";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { CardBox } from "../CardParts";
import { registerProfileCard, type ProfileCardProps } from "./registry";

function ZapJarCard({ pubkey, isMe }: ProfileCardProps) {
  const [refresh, setRefresh] = useState(0);
  const { goal, event, loading } = useOpenGoal(pubkey, refresh);
  const raised = useGoalRaised(goal);
  const { colors } = useTheme();
  if (loading) return null;
  if (!goal || !event) {
    if (!isMe) return null;
    return (
      <CardBox title={t("投げ銭の瓶")} icon="zap">
        <Txt tone="sub" className="text-[12.5px] leading-[18px]">
          {t("目標の額を決めた瓶を置くと、Zap が瓶にたまっていきます（NIP-75 の Zap ゴール）")}
        </Txt>
        <Button size="sm" icon="plus" label={t("瓶を置く")} onPress={() => router.push("/jar-new")} />
      </CardBox>
    );
  }
  const fill = jarFill(raised.sats, goal.sats);
  const percent = Math.floor(fill * 100);
  const remove = () =>
    Alert.alert(t("瓶をしまいますか？"), t("瓶を消すように頼みます（リレーによっては残ることがあります）。集まった Zap は戻りません"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("瓶をしまう"),
        onPress: () =>
          void removeGoal(event)
            .then(() => {
              feedback.pop(false);
              toast(t("瓶をしまいました"));
              setRefresh((n) => n + 1);
            })
            .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error")),
      },
    ]);
  return (
    <CardBox title={t("投げ銭の瓶")} icon="zap" label={t("投げ銭の瓶「{title}」：{raised} / {target} sats（{percent}%）", { title: goal.title, raised: formatNumber(raised.sats), target: formatNumber(goal.sats), percent })}>
      <View className="flex-row items-center gap-[14px]">
        {/* 瓶の絵：下から、集まった分だけ満ちる（動かさない） */}
        <View testID="zap-jar" className="h-[86px] w-[62px] items-center">
          <View className="h-[10px] w-[36px] rounded-t-[4px]" style={{ backgroundColor: colors.line }} />
          <View
            className="w-[62px] flex-1 justify-end overflow-hidden rounded-b-[18px] rounded-t-[10px]"
            style={{ borderWidth: 2, borderColor: colors.line, backgroundColor: withAlpha(colors.accent, 0.06) }}
          >
            <View testID="zap-jar-fill" style={{ height: `${Math.max(fill > 0 ? 8 : 0, percent)}%`, backgroundColor: withAlpha(colors.accent, 0.75) }} />
          </View>
        </View>
        <View className="flex-1 gap-[4px]">
          <Txt className="text-[15px] font-bold" numberOfLines={2}>
            {goal.title}
          </Txt>
          {goal.summary ? (
            <Txt tone="sub" className="text-[12.5px] leading-[17px]" numberOfLines={3}>
              {goal.summary}
            </Txt>
          ) : null}
          <Txt tone="accent" className="text-[14px] font-bold" testID="zap-jar-raised">
            {t("{raised} / {target} sats（{percent}%）", { raised: formatNumber(raised.sats), target: formatNumber(goal.sats), percent })}
          </Txt>
          <Txt tone="sub" className="text-[11.5px]">
            {raised.count > 0 ? t("{n} 回の Zap", { n: raised.count }) : t("まだ Zap はありません")}
            {goal.closedAt ? ` · ${t("{time} まで", { time: fullTime(goal.closedAt) })}` : ""}
          </Txt>
        </View>
      </View>
      <View className="flex-row flex-wrap gap-[8px]">
        <Button size="sm" icon="zap" variant="primary" label={t("瓶に Zap する")} onPress={() => router.push({ pathname: "/zap", params: { event: goal.id } })} />
        {isMe ? <Button size="sm" icon="trash" label={t("瓶をしまう")} onPress={remove} /> : null}
      </View>
    </CardBox>
  );
}

registerProfileCard({ id: "zapJar", flag: "zapJar", order: 40, Card: ZapJarCard });
