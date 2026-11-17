// 反応と通知の演出（react4）の細かい設定：
// - 合いの手（chimeIn）：リアクションを選ぶところに出す文字の並び（読点・カンマで区切る。12 個・1 つ 12 文字まで）
// - 今日の焚き火（dailyFire）：夜の知らせの時と、端末の通知で知らせるか（iPhone・Android。許可はここで変えたときにだけ聞く）
import { useState } from "react";
import { Platform } from "react-native";

import type { IconName } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { t } from "@/i18n";
import { syncDailyFireNotice } from "@/lib/play/dailyFire";
import { setPlayOpt, usePlayOpt } from "@/lib/play/opts";
import { cleanChimes, DAILY_HOUR, DEFAULT_CHIMES, MAX_CHIME_CHARS, MAX_CHIMES, parseChimes } from "@/lib/play/reactMath";
import { stopIfSecret } from "@/lib/secretGuard";
import { Button } from "@/components/Button";
import { Block, Footnote, Row, SwitchRow } from "../parts";
import { registerPlayDetail } from "./registry";

function ChimeDetail() {
  const saved = usePlayOpt<string[]>("chimeIn", "list", DEFAULT_CHIMES);
  const list = cleanChimes(saved);
  const [text, setText] = useState(() => (list.length > 0 ? list : DEFAULT_CHIMES).join("、"));
  const save = () => {
    // 合いの手はリアクションとしてリレーに出る。秘密鍵をまちがえて貼っていたら、覚えずに知らせる
    if (stopIfSecret(text)) return;
    const next = parseChimes(text);
    if (next.length === 0) return toast(t("合いの手を 1 つ以上入れてください"), "error");
    setPlayOpt("chimeIn", "list", next);
    setText(next.join("、"));
    toast(t("合いの手の並びを覚えました（{n} 個）", { n: next.length }), "ok");
  };
  return (
    <Block>
      <TextField value={text} onChangeText={setText} placeholder={DEFAULT_CHIMES.join("、")} accessibilityLabel={t("合いの手の並び")} multiline />
      <Footnote>{t("読点（、）かカンマで区切ります。{max} 個まで、1 つ {chars} 文字まで", { max: MAX_CHIMES, chars: MAX_CHIME_CHARS })}</Footnote>
      <Button size="sm" icon="check" label={t("合いの手を覚える")} onPress={save} />
      <Button
        size="sm"
        icon="close"
        label={t("はじめの並びに戻す")}
        onPress={() => {
          setPlayOpt("chimeIn", "list", DEFAULT_CHIMES);
          setText(DEFAULT_CHIMES.join("、"));
        }}
      />
    </Block>
  );
}

function DailyFireDetail() {
  const hour = usePlayOpt("dailyFire", "hour", DAILY_HOUR);
  const notify = usePlayOpt("dailyFire", "notify", true);
  const native = Platform.OS === "ios" || Platform.OS === "android";
  // 本人が変えたときだけ、通知の許可を聞いて次の知らせを頼む
  const resync = () =>
    void syncDailyFireNotice(true).then((ok) => {
      if (!ok && native && notify) toast(t("通知が許可されていないため、夜の知らせは出せません（端末の設定で Noroshi の通知を許可してください）"), "error");
    });
  const choose = () =>
    openSheet({
      title: t("今日の焚き火を知らせる時"),
      items: Array.from({ length: 24 }, (_, h) => {
        const on = hour === h;
        return {
          label: t("{h} 時", { h }),
          icon: (on ? "check" : "clock") as IconName,
          tone: on ? ("accent" as const) : undefined,
          onPress: () => {
            setPlayOpt("dailyFire", "hour", h);
            resync();
          },
        };
      }),
    });
  if (!native) return null;
  return (
    <>
      <SwitchRow
        label={t("夜に端末の通知で知らせる")}
        value={notify}
        onChange={(v) => {
          setPlayOpt("dailyFire", "notify", v);
          void syncDailyFireNotice(v);
        }}
      />
      {notify ? <Row icon="clock" label={t("知らせる時")} value={t("{h} 時", { h: hour })} accessibilityLabel={t("今日の焚き火を知らせる時：{h} 時", { h: hour })} onPress={choose} /> : null}
    </>
  );
}

registerPlayDetail("chimeIn", ChimeDetail);
registerPlayDetail("dailyFire", DailyFireDetail);
