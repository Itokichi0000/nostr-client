// 設定の小さな部品（Amethyst・細かい動き（書く））：文字の大きさ（Web・Mac アプリ）と、Zap の金額の並び
import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { TextField } from "@/components/TextField";
import { BodyText, Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { formatNumber } from "@/lib/format";
import { usePrefs, type HapticLevel } from "@/lib/prefs";
import { cleanZapPresets, DEFAULT_ZAP_PRESETS, MAX_ZAP_PRESETS, MAX_ZAP_SATS, TEXT_SCALES, useUxPrefs } from "@/lib/uxPrefs";
import { Block, Card, ChoiceRow } from "./parts";

/** 訳す文の印（ここでは訳さず、出すところで t() を通す） */
const tr = (ja: string) => ja;

/** 触覚の強さ（iPhone・Android だけ。Web・Mac は触覚がない）。選ぶと、その強さで試しに震わせる */
const HAPTIC_CHOICES: { id: HapticLevel; label: string; desc: string }[] = [
  { id: "off", label: tr("オフ"), desc: tr("震わせません（通知の振動は端末の設定に従います）") },
  { id: "gentle", label: tr("ひかえめ"), desc: tr("いいね・長押し・送れたときだけ、そっと震えます") },
  { id: "normal", label: tr("ふつう"), desc: tr("タブやスイッチの切り替えにも、軽い手ごたえを返します") },
  { id: "strong", label: tr("しっかり"), desc: tr("どれも一段強く震えます") },
];

export function HapticChoice() {
  const level = usePrefs((s) => s.haptics);
  const setLevel = usePrefs((s) => s.setHaptics);
  return (
    <ChoiceRow
      label={t("触覚")}
      options={HAPTIC_CHOICES.map((c) => ({ ...c, label: t(c.label), desc: t(c.desc) }))}
      value={level}
      onChange={(id) => {
        setLevel(id);
        feedback.preview();
      }}
    />
  );
}

/** 文字の大きさ（小・ふつう・大・特大）。選ぶと、下の見本がその大きさになる。投稿・DM・自己紹介の文に効く */
export function TextSizeChoice() {
  const id = useUxPrefs((s) => s.textScale);
  const setId = useUxPrefs((s) => s.setTextScale);
  return (
    <Card title={t("文字の大きさ")} footer={t("投稿・返信・DM・自己紹介の文の大きさです（パソコンとブラウザだけ。iPhone・Android は端末の設定に従います）。")}>
      <ChoiceRow label={t("読む文の大きさ")} title={t("文字の大きさ")} options={TEXT_SCALES.map((s) => ({ id: s.id, label: t(s.label) }))} value={id} onChange={setId} />
      <Block>
        <View className="rounded-[12px] bg-chip px-[12px] py-[10px]">
          <BodyText accessibilityLabel={t("文字の大きさの見本")}>{t("見本：のろしが丘から丘へ、リレーに運ばれて届きます。")}</BodyText>
        </View>
      </Block>
    </Card>
  );
}

/**
 * Zap の金額の並び（6 つまで）。Zap の画面の札と、⚡ の長押しで出す金額になる。
 * 打っているあいだは並べ替えず、欄から離れたときに残す（小さい順・重なりを除いて残す）。空の欄は使わない
 */
export function ZapPresetEditor() {
  const presets = useUxPrefs((s) => s.zapPresets);
  const setPresets = useUxPrefs((s) => s.setZapPresets);
  const fill = (list: number[]) => Array.from({ length: MAX_ZAP_PRESETS }, (_, i) => (list[i] ? String(list[i]) : ""));
  const [texts, setTexts] = useState(() => fill(presets));
  const commit = (next = texts) => {
    const nums = next.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n >= 1 && n <= MAX_ZAP_SATS);
    // 全部を空にしたときは、前の並びのまま（初めの並びに戻すのは「初めに戻す」で）
    if (nums.length === 0) return setTexts(fill(presets));
    const clean = cleanZapPresets(nums);
    if (clean.join() !== presets.join()) feedback.tap();
    setPresets(clean);
  };
  const changed = presets.join() !== DEFAULT_ZAP_PRESETS.join();
  return (
    <Card title={t("Zap の金額の並び")} footer={t("Zap の画面の金額の札と、⚡ の長押しで選ぶ金額です（{n} つまで。空の欄は使いません）。", { n: MAX_ZAP_PRESETS })}>
      <Block>
        <View className="flex-row flex-wrap gap-[6px]">
          {texts.map((text, i) => (
            <View key={i} style={{ width: "31%", minWidth: 90, flexGrow: 1 }}>
              <TextField
                value={text}
                onChangeText={(v) => setTexts((list) => list.map((x, j) => (j === i ? v.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "").slice(0, 9) : x)))}
                onBlur={() => commit()}
                onSubmitEditing={() => commit()}
                placeholder="—"
                keyboardType="number-pad"
                returnKeyType="done"
                accessibilityLabel={t("Zap の金額 {n}", { n: i + 1 })}
              />
            </View>
          ))}
        </View>
        <View className="flex-row flex-wrap items-center gap-[8px]">
          <Txt tone="sub" className="shrink text-[12.5px]" numberOfLines={2}>
            {t("いまの並び：{list} sats", { list: presets.map((n) => formatNumber(n)).join(t("・")) })}
          </Txt>
          {changed ? (
            <Button
              size="sm"
              label={t("初めに戻す")}
              onPress={() => {
                setPresets(DEFAULT_ZAP_PRESETS);
                setTexts(fill(DEFAULT_ZAP_PRESETS));
                feedback.tap();
              }}
            />
          ) : null}
        </View>
      </Block>
    </Card>
  );
}
