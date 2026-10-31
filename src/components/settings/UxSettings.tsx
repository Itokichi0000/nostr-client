// 設定の小さな部品（Amethyst・細かい動き（書く））：文字の大きさ（Web・Mac アプリ）と、Zap の金額の並び
import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { TextField } from "@/components/TextField";
import { BodyText, Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { formatNumber } from "@/lib/format";
import { cleanZapPresets, DEFAULT_ZAP_PRESETS, MAX_ZAP_PRESETS, MAX_ZAP_SATS, TEXT_SCALES, useUxPrefs } from "@/lib/uxPrefs";
import { Note } from "./parts";

/** 文字の大きさ（小・ふつう・大・特大）。選ぶと、下の見本がその大きさになる。投稿・DM・自己紹介の文に効く */
export function TextSizeChoice() {
  const id = useUxPrefs((s) => s.textScale);
  const setId = useUxPrefs((s) => s.setTextScale);
  return (
    <View className="gap-[6px] pt-[6px]">
      <Txt className="text-[14px] font-bold">文字の大きさ</Txt>
      <View className="flex-row flex-wrap gap-[6px]">
        {TEXT_SCALES.map((s) => (
          <Button
            key={s.id}
            size="sm"
            label={s.label}
            variant={id === s.id ? "selected" : "outline"}
            accessibilityRole="radio"
            accessibilityLabel={`文字の大きさ：${s.label}`}
            accessibilityState={{ checked: id === s.id }}
            aria-checked={id === s.id}
            onPress={() => {
              if (id !== s.id) feedback.tap();
              setId(s.id);
            }}
          />
        ))}
      </View>
      <View className="rounded-[14px] bg-chip px-[12px] py-[10px]">
        <BodyText accessibilityLabel="文字の大きさの見本">見本：のろしが丘から丘へ、リレーに運ばれて届きます。</BodyText>
      </View>
      <Note>投稿・返信・DM・自己紹介の文の大きさです（パソコンとブラウザだけ。iPhone・Android は端末の文字の大きさの設定に従います）</Note>
    </View>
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
    const nums = next.map((t) => Number(t)).filter((n) => Number.isInteger(n) && n >= 1 && n <= MAX_ZAP_SATS);
    // 全部を空にしたときは、前の並びのまま（初めの並びに戻すのは「初めに戻す」で）
    if (nums.length === 0) return setTexts(fill(presets));
    const clean = cleanZapPresets(nums);
    if (clean.join() !== presets.join()) feedback.tap();
    setPresets(clean);
  };
  const changed = presets.join() !== DEFAULT_ZAP_PRESETS.join();
  return (
    <View className="gap-[6px] pt-[6px]">
      <Txt className="text-[14px] font-bold">Zap の金額の並び</Txt>
      <View className="flex-row flex-wrap gap-[6px]">
        {texts.map((t, i) => (
          <View key={i} style={{ width: "31%", minWidth: 90 }}>
            <TextField
              value={t}
              onChangeText={(v) => setTexts((list) => list.map((x, j) => (j === i ? v.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "").slice(0, 9) : x)))}
              onBlur={() => commit()}
              onSubmitEditing={() => commit()}
              placeholder="—"
              keyboardType="number-pad"
              returnKeyType="done"
              accessibilityLabel={`Zap の金額 ${i + 1}`}
            />
          </View>
        ))}
      </View>
      <View className="flex-row flex-wrap items-center gap-[6px]">
        <Txt tone="sub" className="shrink text-[12px]" numberOfLines={2}>
          {`いまの並び：${presets.map((n) => formatNumber(n)).join("・")} sats`}
        </Txt>
        {changed ? (
          <Button
            size="sm"
            label="初めに戻す"
            onPress={() => {
              setPresets(DEFAULT_ZAP_PRESETS);
              setTexts(fill(DEFAULT_ZAP_PRESETS));
              feedback.tap();
            }}
          />
        ) : null}
      </View>
      <Note>{`Zap の画面の金額の札と、⚡ の長押しで選ぶ金額です（${MAX_ZAP_PRESETS} つまで。空の欄は使いません）`}</Note>
    </View>
  );
}
