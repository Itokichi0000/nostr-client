// 遊び機能「ブロック高の時刻表示」（初期オフ）：投稿の時刻の代わりに、その投稿が書かれたころのブロック高を出す。
// 時刻の文字（note/TimeStamp.tsx）が、これを 1 つ読むだけ。行ごとに問い合わせない（対応表は lib/chain.ts の置き場。
// 見張りは一覧の側：scene/BlockLines.tsx の useSceneRows）。
// 最近のブロックは対応表の高さそのもの、表の外は 10 分に 1 ブロックの推しはかり（「約」を付ける）。対応表がなければ null（ふつうの時刻を出す）
import { t } from "@/i18n";
import { useChain } from "@/lib/chain";
import { formatNumber } from "@/lib/format";
import { usePlay } from "@/lib/play/flags";
import { blockStampCode, readBlockStamp } from "@/lib/sceneMath";

/** 時刻（秒）のブロック高の文字（「#969,834」「約 #969,834」）。機能がオフ・わからないときは null */
export function useBlockStamp(at?: number): string | null {
  const on = usePlay("blockTime");
  // 置き場からは数を 1 つだけ受け取る（対応表が変わっても、この行の高さが同じなら描き直さない）
  const code = useChain((s) => (on ? blockStampCode(at, s.anchors, Date.now() / 1000) : -1));
  const stamp = readBlockStamp(code);
  if (!stamp) return null;
  const n = formatNumber(stamp.height);
  return stamp.approx ? t("約 #{n}", { n }) : `#${n}`;
}
