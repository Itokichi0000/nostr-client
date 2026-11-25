// 設定 →「音と演出」：演出を出す・効果音・触覚。
// 2026-11-25 から、遊び機能のスイッチの一覧は出さない（本人の「設定の項目が多すぎる。遊び場の項目は全て削除」）。
// 遊び機能は lib/play/features.ts の初期値のまま動く（オンにする口は prefs・フラグの置き場だけ）
import type { ReactNode } from "react";
import { Platform } from "react-native";

import { t } from "@/i18n";
import { usePlayFlags } from "@/lib/play/flags";
import { usePrefs } from "@/lib/prefs";
import { Card, SwitchRow } from "./parts";
import { HapticChoice } from "./UxSettings";

/** 設定 →「音と演出」。extra：音と演出のすぐ下に置くもの（のろしくんの行など） */
export function PlaySettings({ extra }: { extra?: ReactNode }) {
  const fxOff = usePlayFlags((s) => s.fxOff);
  const setFxOff = usePlayFlags((s) => s.setFxOff);
  const sound = usePrefs((s) => s.sound);
  const setSound = usePrefs((s) => s.setSound);
  const zapFireworks = usePrefs((s) => s.zapFireworks);
  const setZapFireworks = usePrefs((s) => s.setZapFireworks);
  const blockMeteors = usePrefs((s) => s.blockMeteors);
  const setBlockMeteors = usePrefs((s) => s.setBlockMeteors);

  return (
    <>
      <Card title={t("音と演出")} footer={t("端末の「視差効果を減らす」がオンのときも、演出は出しません。")}>
        <SwitchRow label={t("演出を出す")} hint={t("オフにすると、花火・粒などの演出を全部止めます")} value={!fxOff} onChange={(on) => setFxOff(!on)} />
        <SwitchRow label={t("効果音")} hint={t("送ったとき・Zap・通知のときだけ鳴ります")} value={sound} onChange={setSound} />
        {Platform.OS === "web" ? null : <HapticChoice />}
        <SwitchRow label={t("Zap で空に花火")} hint={t("金額が大きいほど大きく。朝・昼は紙吹雪")} value={zapFireworks} onChange={setZapFireworks} disabled={fxOff} />
        <SwitchRow label={t("新しいブロックで流れ星")} hint={t("1 分ごとに mempool.space で確かめます")} value={blockMeteors} onChange={setBlockMeteors} disabled={fxOff} />
      </Card>
      {extra}
    </>
  );
}
