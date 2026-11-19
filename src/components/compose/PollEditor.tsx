// 投稿画面の投票の欄（NIP-88）：選択肢（6 つまで。Enter・次へ で次の欄へ）・選び方・締め切り。
// 値と欄の位置（spot・reveal）は投稿画面が持ち、ここは描くだけ
import type { Dispatch, RefObject, SetStateAction } from "react";
import { type LayoutChangeEvent, Pressable, type TextInput, View } from "react-native";

import { Button } from "@/components/Button";
import { POLL_ENDS } from "@/components/compose/composeHelpers";
import { Icon } from "@/components/icons/Icon";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";

export function PollEditor({
  spot,
  reveal,
  pollOptions,
  setPollOptions,
  pollInputs,
  focusPollAfterAdd,
  pollDupes,
  pollMultiple,
  setPollMultiple,
  pollEnds,
  setPollEnds,
  setPollOn,
}: {
  spot: (key: string) => (e: LayoutChangeEvent) => void;
  reveal: (key: string, inner?: string) => void;
  pollOptions: string[];
  setPollOptions: Dispatch<SetStateAction<string[]>>;
  pollInputs: RefObject<(TextInput | null)[]>;
  focusPollAfterAdd: RefObject<number | null>;
  pollDupes: Set<number>;
  pollMultiple: boolean;
  setPollMultiple: Dispatch<SetStateAction<boolean>>;
  pollEnds: number | null;
  setPollEnds: Dispatch<SetStateAction<number | null>>;
  setPollOn: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <View className="gap-[8px] border-t border-line bg-panel px-[12px] py-[10px]" onLayout={spot("poll")}>
      <View className="flex-row items-center gap-[6px]">
        <Icon name="poll" size={15} tone="accent" />
        <Txt round className="flex-1 text-[13px]">
          {t("投票（本文が問いになります）")}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("投票をやめる")}
          hitSlop={8}
          onPress={() => setPollOn(false)}
        >
          <Icon name="close" size={16} tone="sub" />
        </Pressable>
      </View>
      {pollOptions.map((o, i) => (
        <View key={i} className="flex-row items-center gap-[6px]" onLayout={spot(`poll${i}`)}>
          <View className="flex-1">
            <TextField
              ref={(el) => {
                pollInputs.current[i] = el;
              }}
              onFocus={() => reveal("poll", `poll${i}`)}
              value={o}
              onChangeText={(v) =>
                setPollOptions((list) =>
                  list.map((x, j) => (j === i ? v.slice(0, 80) : x)),
                )
              }
              placeholder={t("選択肢 {n}", { n: i + 1 })}
              accessibilityLabel={t("選択肢 {n}", { n: i + 1 })}
              // Enter（キーボードの「次へ」）で次の選択肢へ。最後の欄なら、1 つ足して移る（6 つまで）
              returnKeyType={i < pollOptions.length - 1 || pollOptions.length < 6 ? "next" : "done"}
              submitBehavior="submit"
              onSubmitEditing={() => {
                if (i < pollOptions.length - 1) return pollInputs.current[i + 1]?.focus();
                if (pollOptions.length >= 6 || !o.trim()) return pollInputs.current[i]?.blur();
                focusPollAfterAdd.current = i + 1;
                setPollOptions((l) => [...l, ""]);
              }}
            />
            {pollDupes.has(i) ? (
              <Txt tone="hot" className="px-[4px] pt-[2px] text-[11.5px]">
                {t("同じ選択肢がほかにもあります")}
              </Txt>
            ) : null}
          </View>
          {pollOptions.length > 2 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("選択肢 {n} を消す", { n: i + 1 })}
              hitSlop={6}
              onPress={() =>
                setPollOptions((list) => list.filter((_, j) => j !== i))
              }
            >
              <Icon name="close" size={15} tone="sub" />
            </Pressable>
          ) : null}
        </View>
      ))}
      <View className="flex-row flex-wrap items-center gap-[6px]">
        {pollOptions.length < 6 ? (
          <Button
            label={t("選択肢を足す")}
            icon="plus"
            size="sm"
            variant="accent"
            onPress={() => setPollOptions((l) => [...l, ""])}
          />
        ) : null}
        <Button
          label={pollMultiple ? t("いくつでも選べる") : t("1 つだけ選ぶ")}
          size="sm"
          variant="outline"
          onPress={() => setPollMultiple((v) => !v)}
        />
      </View>
      <View className="flex-row flex-wrap items-center gap-[6px]">
        <Txt tone="sub" className="text-[12px]">
          {t("締め切り")}
        </Txt>
        {POLL_ENDS.map((c) => (
          <Button
            key={c.label}
            label={t(c.label)}
            size="sm"
            variant={pollEnds === c.sec ? "selected" : "outline"}
            onPress={() => setPollEnds(c.sec)}
          />
        ))}
      </View>
      <Txt tone="sub" className="text-[11px] leading-[16px]">
        {t("投票（NIP-88）に対応していないクライアントでは、投票として見えないことがあります")}
      </Txt>
    </View>
  );
}
