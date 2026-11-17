// 遊び機能「新ブロックの区切り線」（初期オフ）：ホームのタイムラインで、新しいブロックが見つかった時刻のところに
// 「⛏ ブロック #969,835」の細い区切りを出す。見ているあいだに見つかったブロックと、対応表（lib/chain.ts）でわかる最近のブロックだけ。
//
// 作り：
// - 一覧の行の数は変えない（行の「上」に付ける。NoteList の「ここから新しいのろし」と同じ形）。どの行に付けるかは、
//   行の id → 線 の置き場に入れ、行ごとの小さな部品（BlockLineAbove）が自分の分だけを読む（線が変わっても、ほかの行は描き直さない）
// - 読んでいるあいだ（先頭より下にいるあいだ）は、見えている行とその上の行の線を変えない（上に線が増えると、読んでいる位置がずれる）。
//   先頭に戻ったあと、次の決め直し（新着・新しいブロック・1 分ごと）でそろえる
// - 機能がオフなら、何も読まず、行にも何も足さない
import { memo, useEffect } from "react";
import { View } from "react-native";
import { create } from "zustand";

import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { useChain, useChainWatch } from "@/lib/chain";
import type { Anchor } from "@/lib/chainMath";
import { useMinuteNow } from "@/lib/clock";
import { formatNumber } from "@/lib/format";
import { usePlay } from "@/lib/play/flags";
import { blockLinesFor, mergeLines, readLineKey, recentRun, sameLines } from "@/lib/sceneMath";

type Row = { event: { id: string; created_at?: number } };

const NO_ANCHORS: Anchor[] = [];

/** 行の id → その行の上に出す線（"from:to"）。線を出す一覧はホームの 1 つだけ */
const useLineStore = create<{ lines: Record<string, string> }>()(() => ({ lines: {} }));

/**
 * 一覧（NoteList）から 1 回だけ呼ぶ。
 * - 「ブロック高の時刻表示」か「新ブロックの区切り線」がオンで、この一覧の画面が見えているあいだだけ、対応表を見張る（lib/chain.ts）
 * - rows を渡した一覧（ホーム）では、区切り線の位置を決めて置き場に入れる。返り値：この一覧で区切り線を出すか
 * lockedThrough：読んでいるあいだ、線を変えない行の番号（ここまで）。先頭にいるときは -1
 */
export function useSceneRows(rows: readonly Row[] | null, lockedThrough: () => number): boolean {
  const stamps = usePlay("blockTime");
  const lines = usePlay("blockLines") && rows !== null;
  useChainWatch("blocks", stamps || lines);
  const anchors = useChain((s) => (lines ? s.anchors : NO_ANCHORS));
  const minute = useMinuteNow();
  useEffect(() => {
    if (!lines || !rows) return;
    const list = rows.map((r) => ({ id: r.event.id, at: r.event.created_at ?? 0 }));
    const prev = useLineStore.getState().lines;
    const next = mergeLines(list, prev, blockLinesFor(list, recentRun(anchors)), lockedThrough());
    if (!sameLines(prev, next)) useLineStore.setState({ lines: next });
  }, [lines, rows, anchors, minute, lockedThrough]);
  // オフにした・一覧を閉じたら、線を忘れる
  useEffect(() => {
    if (!lines) return;
    return () => useLineStore.setState({ lines: {} });
  }, [lines]);
  return lines;
}

/** この行の上の区切り線（なければ何も描かない） */
export const BlockLineAbove = memo(function BlockLineAbove({ id }: { id: string }) {
  const line = readLineKey(useLineStore((s) => (Object.hasOwn(s.lines, id) ? s.lines[id] : undefined)));
  if (!line) return null;
  const label =
    line.to > line.from
      ? t("ブロック #{from}〜#{to}", { from: formatNumber(line.from), to: formatNumber(line.to) })
      : t("ブロック #{n}", { n: formatNumber(line.to) });
  return (
    <View testID="block-line" accessible accessibilityLabel={t("ここで新しいブロック：{label}", { label })} className="flex-row items-center gap-[8px] px-[16px] py-[5px]">
      <View className="h-px flex-1 bg-sub" style={{ opacity: 0.3 }} />
      <Txt tone="sub" className="text-[11.5px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {`⛏️ ${label}`}
      </Txt>
      <View className="h-px flex-1 bg-sub" style={{ opacity: 0.3 }} />
    </View>
  );
});
