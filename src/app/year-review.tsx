// 年間まとめ（遊び機能 yearReview）：1 年の投稿の数・投稿した日・いちばん投稿した月と曜日・いちばん長い連続と、
// この端末で数えたもらった反応・Zap を、1 枚のカードにする。画像にして保存・共有できる（投稿のカードと同じ道。note-card.tsx）。
// - 投稿の数はリレーから数える（nostr/diary.ts の useDiary。時刻だけを使う。ほかの端末・クライアントの投稿もふくむ）
// - もらった反応・Zap は端末内の統計（lib/localStats.ts）。この端末の Noroshi で数えた分だけ
// - まとめるのは今年（1 月 1 日から今日まで）。投稿の数を数える useDiary が 1 年までしかさかのぼらないため、去年の分は出さない
// - 計算は lib/play/collectMath.ts の yearSummary、カードの形は lib/play/yearCard.ts
import { useProfileValue } from "@nostr-dev-kit/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import Svg from "react-native-svg";

import { Button } from "@/components/Button";
import { PlayOff } from "@/components/collect/PlayOff";
import { exportDrawing } from "@/components/draw/exportDrawing";
import { CardLayer } from "@/components/draw/InkLayers";
import { EXPORT_PX } from "@/components/draw/ink";
import { toast } from "@/components/overlay/Toast";
import { SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { isEnglish, t } from "@/i18n";
import { canCopyImage, copyImage } from "@/lib/clipboardImage";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber, monthName } from "@/lib/format";
import { canSaveImage, canShareImage, saveImage, shareImage } from "@/lib/imageOut";
import { loadLocalStats, useLocalStats } from "@/lib/localStats";
import { goBack } from "@/lib/nav";
import { yearSummary } from "@/lib/play/collectMath";
import { usePlay } from "@/lib/play/flags";
import { layoutYearCard, yearCardFileName } from "@/lib/play/yearCard";
import { sumDays } from "@/lib/statsMath";
import type { PickedMedia } from "@/lib/upload";
import { useAccount } from "@/nostr/account";
import { useDiary } from "@/nostr/diary";
import { personColor } from "@/theme/postLook";

const WEEKDAYS = ["月曜", "火曜", "水曜", "木曜", "金曜", "土曜", "日曜"]; // i18n-ignore（英語は WEEKDAYS_EN）
const WEEKDAYS_EN = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** さかのぼる日数（useDiary は 1 年までしかさかのぼらないので、まとめるのは今年の分だけ） */
const DIARY_DAYS = 365;

function YearReview({ me }: { me: string }) {
  const year = new Date().getFullYear();
  const diary = useDiary(me, DIARY_DAYS);
  const profile = useProfileValue(me);
  useEffect(() => loadLocalStats(me), [me]);
  const days = useLocalStats((s) => s.byOwner[me]?.days);
  const { width } = useWindowDimensions();
  const svgRef = useRef<Svg>(null);
  const [busy, setBusy] = useState<"save" | "share" | "copy" | null>(null);

  const summary = useMemo(() => yearSummary(diary.counts, year), [diary.counts, year]);
  const local = useMemo(() => sumDays(days ?? {}, `${year}-01-01`, `${year}-12-31`), [days, year]);
  const card = useMemo(() => {
    const none = t("なし");
    const rows = [
      { label: t("投稿した日"), value: t("{n} 日", { n: formatNumber(summary.activeDays) }) },
      { label: t("いちばん投稿した月"), value: summary.bestMonth === null ? none : monthName(summary.bestMonth) },
      { label: t("よく投稿した曜日"), value: summary.bestWeekday === null ? none : isEnglish() ? WEEKDAYS_EN[summary.bestWeekday] : WEEKDAYS[summary.bestWeekday] },
      { label: t("いちばん長い連続"), value: t("{n} 日", { n: formatNumber(summary.longest) }) },
      { label: t("もらった反応"), value: formatNumber(local.reactions + local.replies) },
      { label: t("もらった Zap"), value: t("{n} sats", { n: formatNumber(local.satsIn) }) },
    ];
    return layoutYearCard({
      title: t("{year} 年の Noroshi", { year }),
      name: displayName(profile, me),
      big: formatNumber(summary.total),
      bigLabel: t("この年の投稿"),
      rows,
      monthly: summary.monthly,
      monthNames: Array.from({ length: 12 }, (_x, i) => (isEnglish() ? monthName(i).slice(0, 1) : String(i + 1))),
      tint: personColor(me),
    });
  }, [summary, local, profile, me, year]);

  const made = useRef<{ card: typeof card; media: PickedMedia } | null>(null);
  const run = async (what: "save" | "share" | "copy") => {
    if (busy) return;
    setBusy(what);
    try {
      let media = made.current?.card === card ? made.current.media : null;
      if (!media) {
        media = await exportDrawing(svgRef.current, { strokes: [], paper: null, sheet: card.sheet, long: EXPORT_PX, card: card.items });
        made.current = { card, media };
      }
      const name = yearCardFileName(year);
      if (what === "save") {
        await saveImage(media, name);
        toast(t("画像を保存しました"));
      } else if (what === "share") await shareImage(media, name);
      else {
        await copyImage(media.uri);
        toast(t("画像をコピーしました"));
      }
      feedback.tap();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const dispW = Math.min(width - 28, 460);
  const dispH = Math.round((dispW * card.sheet.h) / card.sheet.w);
  return (
    <ScrollView contentContainerStyle={{ padding: 14, gap: 14, alignItems: "center" }}>
      {diary.loading ? (
        <SkeletonRows count={3} />
      ) : (
        <View
          className="overflow-hidden rounded-[16px] border border-line"
          style={{ width: dispW, height: dispH }}
          accessible
          accessibilityLabel={t("{year} 年の投稿は {n} 件", { year, n: formatNumber(summary.total) })}
          testID="year-review-card"
        >
          <Svg ref={svgRef} width={dispW} height={dispH} viewBox={`0 0 ${card.sheet.w} ${card.sheet.h}`}>
            <CardLayer items={card.items} />
          </Svg>
        </View>
      )}
      {!diary.loading ? (
        <View className="w-full flex-row flex-wrap justify-center gap-[8px]" style={{ maxWidth: 460 }}>
          {canSaveImage ? <Button variant="primary" icon="image" label={busy === "save" ? t("書き出しています…") : t("画像を保存")} disabled={!!busy} onPress={() => void run("save")} /> : null}
          {canShareImage() ? <Button variant={canSaveImage ? "outline" : "primary"} icon="share" label={busy === "share" ? t("書き出しています…") : t("共有…")} disabled={!!busy} onPress={() => void run("share")} /> : null}
          {canCopyImage() ? <Button icon="copy" label={busy === "copy" ? t("書き出しています…") : t("画像をコピー")} disabled={!!busy} onPress={() => void run("copy")} /> : null}
        </View>
      ) : null}
      <Txt tone="sub" className="text-center text-[12px] leading-[18px]" style={{ maxWidth: 420 }}>
        {t("投稿の数はリレーから数えます（よく投稿する人は、古い分が入りきらないことがあります）。もらった反応・Zap は、この端末の Noroshi で数えた分だけです")}
      </Txt>
    </ScrollView>
  );
}

export default function YearReviewScreen() {
  const on = usePlay("yearReview");
  const me = useAccount((s) => s.pubkey);
  return (
    <ScreenFrame>
      <Window title={t("年間まとめ")} onClose={goBack}>
        {!on ? <PlayOff name={t("年間まとめ")} /> : me ? <YearReview me={me} /> : null}
      </Window>
    </ScreenFrame>
  );
}
