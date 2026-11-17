// 酔っ払いガード（遊び機能 drunkGuard）の細かい設定：計算問題を出す時間帯（はじめ・おわりの時）。
// 値は lib/play/opts.ts（端末ごと）。判定は lib/play/drunkGuard.ts の inGuardHours（日をまたいでよい。同じ時にすると出さない）
import type { IconName } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { t } from "@/i18n";
import { GUARD_FROM, GUARD_TO } from "@/lib/play/drunkGuard";
import { setPlayOpt, usePlayOpt } from "@/lib/play/opts";
import { Block, Footnote, Row } from "../parts";
import { registerPlayDetail } from "./registry";

function DrunkGuardDetail() {
  const from = usePlayOpt("drunkGuard", "from", GUARD_FROM);
  const to = usePlayOpt("drunkGuard", "to", GUARD_TO);
  const choose = (end: "from" | "to") =>
    openSheet({
      title: end === "from" ? t("酔っ払いガードのはじまり") : t("酔っ払いガードのおわり"),
      items: Array.from({ length: 24 }, (_, h) => {
        const on = (end === "from" ? from : to) === h;
        return { label: t("{h} 時", { h }), icon: (on ? "check" : "clock") as IconName, tone: on ? ("accent" as const) : undefined, onPress: () => setPlayOpt("drunkGuard", end, h) };
      }),
    });
  return (
    <>
      <Row icon="clock" label={t("はじまり")} value={t("{h} 時", { h: from })} accessibilityLabel={t("酔っ払いガードのはじまり：{h} 時", { h: from })} onPress={() => choose("from")} />
      <Row icon="clock" label={t("おわり")} value={t("{h} 時", { h: to })} accessibilityLabel={t("酔っ払いガードのおわり：{h} 時", { h: to })} onPress={() => choose("to")} />
      {from === to ? (
        <Block>
          <Footnote tone="hot">{t("はじまりとおわりが同じ時なので、計算問題は出ません。")}</Footnote>
        </Block>
      ) : null}
    </>
  );
}

registerPlayDetail("drunkGuard", DrunkGuardDetail);
