// サイコロ投稿・おみくじ投稿の表示：本文の下に、結果の札を出す。結果は投稿の id から決める（lib/play/fortune.ts）。
// だれが見ても同じ結果になる。書き直し（kind 1010）があっても、もとの投稿の id で決める。動くものは置かない
import { useMemo } from "react";
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { diceOf, diceRoll, hasOmikuji, omikujiFromId } from "@/lib/play/fortune";
import { useTheme } from "@/theme/ThemeProvider";
import { registerNotePlay, type NotePlayProps } from "./registry";

/** 6 面のサイコロの目の位置（3 × 3 のマスの番号。左上が 0） */
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

/** 6 面のサイコロの絵 */
function DieFace({ n }: { n: number }) {
  const { colors } = useTheme();
  const on = PIPS[n] ?? [];
  return (
    <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 1.5, borderColor: colors.fg, backgroundColor: colors.panel, padding: 3, flexDirection: "row", flexWrap: "wrap" }}>
      {Array.from({ length: 9 }, (_x, i) => (
        <View key={i} style={{ width: "33.33%", height: "33.33%", alignItems: "center", justifyContent: "center" }}>
          {on.includes(i) ? <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: colors.fg }} /> : null}
        </View>
      ))}
    </View>
  );
}

function DiceBadge({ event }: NotePlayProps) {
  const result = useMemo(() => {
    const kind = diceOf(event.tags);
    const roll = kind ? diceRoll(event.id, kind) : null;
    return kind && roll !== null ? { kind, roll } : null;
  }, [event]);
  if (!result) return null;
  return (
    <View
      testID="dice-badge"
      accessible
      accessibilityLabel={t("サイコロ（{kind}）の目は {n}", { kind: result.kind, n: result.roll })}
      className="flex-row items-center gap-[8px] self-start rounded-[12px] border border-line bg-chip px-[10px] py-[6px]"
    >
      {result.kind === "d6" ? <DieFace n={result.roll} /> : <Icon name="grid" size={16} tone="sub" />}
      <Txt tone="sub" className="text-[11.5px] font-bold">
        {result.kind}
      </Txt>
      <Txt className="text-[17px] font-bold" round maxFontSizeMultiplier={1.3}>
        {result.roll}
      </Txt>
    </View>
  );
}

function OmikujiBadge({ event }: NotePlayProps) {
  const result = useMemo(() => (hasOmikuji(event.tags) ? omikujiFromId(event.id) : null), [event]);
  if (!result) return null;
  const rank = t(result.rank.label);
  const word = t(result.word);
  const tone = result.rank.tone === "good" ? "accent" : result.rank.tone === "bad" ? "hot" : "fg";
  return (
    <View
      testID="omikuji-badge"
      accessible
      accessibilityLabel={t("おみくじは {rank}。{word}", { rank, word })}
      className="gap-[3px] self-start rounded-[12px] border border-line bg-chip px-[12px] py-[8px]"
      style={{ maxWidth: "100%" }}
    >
      <View className="flex-row items-center gap-[7px]">
        <Icon name="flag" size={13} tone="sub" />
        <Txt tone="sub" className="text-[11.5px] font-bold">
          {t("おみくじ")}
        </Txt>
        <Txt tone={tone} className="text-[17px] font-bold" round maxFontSizeMultiplier={1.3}>
          {rank}
        </Txt>
      </View>
      <Txt className="text-[12.5px] leading-[19px]">{word}</Txt>
    </View>
  );
}

registerNotePlay({ id: "dice", flag: "dice", match: (event) => diceOf(event.tags) !== null, Badge: DiceBadge });
registerNotePlay({ id: "omikuji", flag: "omikuji", match: (event) => hasOmikuji(event.tags), Badge: OmikujiBadge });
