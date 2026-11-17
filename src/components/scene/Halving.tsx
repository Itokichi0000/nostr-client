// 遊び機能「半減期カウントダウン」（初期オフ）：次の半減期までの残りのブロック数と、目安の日数。
// パソコンは右の列のカード（HalvingCard）、スマホはメニューの「遊び場」→ /halving の画面（中身は HalvingBody）。
// ブロック高は lib/chain.ts（mempool.space）。オンのあいだだけ読む。読めていなければ「読み込んでいます」のまま（数を作らない）
import { router } from "expo-router";
import { useEffect } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { useChain, watchChain } from "@/lib/chain";
import { blockSubsidySats, HALVING_INTERVAL, halvingCountdown } from "@/lib/chainMath";
import { useMinuteNow } from "@/lib/clock";
import { formatNumber } from "@/lib/format";
import { usePlay } from "@/lib/play/flags";
import { btcText, daysUntil, halvingProgress } from "@/lib/sceneMath";

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-baseline justify-between gap-[10px]">
      <Txt tone="sub" className="shrink text-[12.5px]">
        {label}
      </Txt>
      <Txt className="text-[13px] font-bold" numberOfLines={1}>
        {value}
      </Txt>
    </View>
  );
}

/** カウントダウンの中身。small：右の列（小さく・細かい行は出さない） */
export function HalvingBody({ small = false }: { small?: boolean }) {
  const height = useChain((s) => s.height);
  const now = useMinuteNow();
  const count = height === null ? null : halvingCountdown(height, now);
  const progress = height === null ? null : halvingProgress(height);
  if (height === null || !count || !progress) {
    return (
      <Txt tone="sub" className={small ? "px-[14px] pb-[14px] text-[12px] leading-[18px]" : "text-[13px] leading-[20px]"} testID="halving-loading">
        {t("ブロック高を読み込んでいます…（読めないときは、何も出しません）")}
      </Txt>
    );
  }
  const days = daysUntil(count.eta, now);
  const eta = new Date(count.eta * 1000);
  const percent = Math.floor(progress.ratio * 1000) / 10;
  return (
    <View className={small ? "gap-[8px] px-[14px] pb-[14px]" : "gap-[14px]"} testID="halving-body">
      <View className="gap-[2px]">
        <Txt tone="sub" className="text-[12px]">
          {t("次の半減期まで、あと")}
        </Txt>
        <Txt round className={small ? "text-[24px]" : "text-[38px]"} numberOfLines={1} adjustsFontSizeToFit testID="halving-left">
          {t("{n} ブロック", { n: formatNumber(count.blocksLeft) })}
        </Txt>
        <Txt className={small ? "text-[12.5px]" : "text-[14px]"}>
          {t("目安：あと約 {days} 日（{y} 年 {m} 月ごろ）", { days: formatNumber(days), y: eta.getFullYear(), m: eta.getMonth() + 1 })}
        </Txt>
      </View>
      {/* いまの区間（210,000 ブロック）の進みぐあい */}
      <View className="gap-[4px]">
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={t("いまの区間の進みぐあい：{p}%", { p: percent.toFixed(1) })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.floor(percent)}
          testID="halving-bar"
          className="overflow-hidden rounded-full bg-chip"
          style={{ height: small ? 8 : 12 }}
        >
          <View className="h-full rounded-full bg-accent" style={{ width: `${Math.max(1, percent)}%` }} />
        </View>
        <Txt tone="sub" className="text-[11.5px]">
          {t("いまの区間の {p}%（{done} / {all} ブロック）", { p: percent.toFixed(1), done: formatNumber(progress.done), all: formatNumber(HALVING_INTERVAL) })}
        </Txt>
      </View>
      {small ? null : (
        <View className="gap-[8px] rounded-[14px] bg-chip px-[14px] py-[12px]">
          <Fact label={t("いまのブロック高")} value={`#${formatNumber(height)}`} />
          <Fact label={t("次の半減期のブロック高")} value={`#${formatNumber(count.at)}`} />
          <Fact label={t("ブロックの報酬")} value={`${btcText(blockSubsidySats(height))} BTC → ${btcText(blockSubsidySats(count.at))} BTC`} />
        </View>
      )}
      <Txt tone="sub" className="text-[11px] leading-[17px]">
        {small ? t("目安は 10 分に 1 ブロックで数えています") : t("目安は、10 分に 1 ブロックで数えたものです（実際は前後します）。ブロック高は mempool.space から、1 分ごとに読みます。")}
      </Txt>
    </View>
  );
}

/** 右の列（パソコン）のカード。オフなら何も出さない。右の列はいつも見えているので、オンのあいだ見張る（アプリが裏のあいだは止まる） */
export function HalvingCard() {
  const on = usePlay("halving");
  useEffect(() => (on ? watchChain("tip") : undefined), [on]);
  if (!on) return null;
  return (
    <View className="overflow-hidden rounded-[20px] border border-line bg-panel" testID="halving-card">
      <View className="flex-row items-center gap-[8px] px-[14px] pb-[6px] pt-[12px]">
        <Icon name="hourglass" size={17} tone="accent" weight={2.2} />
        <Txt round className="flex-1 text-[15px]">
          {t("半減期カウントダウン")}
        </Txt>
        <Pressable accessibilityRole="link" accessibilityLabel={t("半減期カウントダウン：くわしく")} hitSlop={6} onPress={() => router.push("/halving")}>
          <Txt tone="accent" className="text-[12px] font-bold">
            {t("くわしく")} ›
          </Txt>
        </Pressable>
      </View>
      <HalvingBody small />
    </View>
  );
}
