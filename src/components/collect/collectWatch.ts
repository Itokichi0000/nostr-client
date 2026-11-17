// 実績バッジ（achievements）と gm ストリーク（gmStreak）の見張り。端末内の統計（lib/localStats.ts）が変わるたびに、
// 新しく解いた実績・届いた節目を見つけて、端末に記録し、知らせと紙吹雪を出す。Services（nostr/Services.tsx）が、いまのアカウントで動かす。
// - 数えるもとは、リレーが受け取ったあと・署名を確かめたあと・払えたあとに数えた統計だけ（本当に起きたことのあとにだけ祝う）
// - 祝うのは 1 回だけ（解いた実績・祝った節目は端末に覚える。lib/play/collectStore.ts）
// - 統計は続けて変わるので、少し待ってからまとめて見る
import { router } from "expo-router";

import { playFx } from "@/components/fx/fxBus";
import { toast } from "@/components/overlay/Toast";
import { t } from "@/i18n";
import { loadLocalStats, todayKey, useLocalStats } from "@/lib/localStats";
import { ACHIEVEMENTS, milestoneToCelebrate, newlyUnlocked, totalsOf } from "@/lib/play/collectMath";
import { addCelebrated, markUnlocked, readCelebrated, readUnlocked } from "@/lib/play/collectStore";
import { isPlayOn, usePlayFlags } from "@/lib/play/flags";
import { currentStreak } from "@/lib/statsMath";

const CHECK_MS = 900;

function check(pk: string) {
  const stats = useLocalStats.getState().byOwner[pk];
  if (!stats) return;
  if (isPlayOn("achievements")) {
    const fresh = newlyUnlocked(totalsOf(stats.days), readUnlocked(pk));
    if (fresh.length > 0) {
      markUnlocked(pk, fresh, Math.floor(Date.now() / 1000));
      const first = ACHIEVEMENTS.find((a) => a.id === fresh[0]);
      const text = fresh.length === 1 && first ? t("実績を解きました：{name}", { name: t(first.label) }) : t("実績を {n} つ解きました", { n: fresh.length });
      toast(text, "ok", { icon: "award", ms: 6000, action: { label: t("見る"), onPress: () => router.push("/achievements") } });
      playFx({ kind: "confetti", id: `ach:${pk}:${fresh.join(",")}`, sound: "pop", feel: "sent" });
    }
  }
  if (isPlayOn("gmStreak")) {
    const today = todayKey();
    const c = milestoneToCelebrate(currentStreak(stats.days, today), today, readCelebrated(pk));
    if (c) {
      addCelebrated(pk, c.key);
      toast(t("{n} 日連続でのろしを上げました！", { n: c.milestone }), "ok", { icon: "calendar", ms: 6000 });
      playFx({ kind: "confetti", id: `gm:${pk}:${c.key}`, strength: c.milestone >= 100 ? 3 : c.milestone >= 30 ? 2 : 1, sound: "pop", feel: "sent" });
    }
  }
}

/** いまのアカウントで見張る。戻り値で止める */
export function startCollectWatch(pk: string): () => void {
  loadLocalStats(pk);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    timer ??= setTimeout(() => {
      timer = null;
      try {
        check(pk);
      } catch {
        // 見張りの中で投げても、アプリは止めない
      }
    }, CHECK_MS);
  };
  const offStats = useLocalStats.subscribe(schedule);
  // 機能をオンにしたときにも見る
  const offFlags = usePlayFlags.subscribe(schedule);
  schedule();
  return () => {
    offStats();
    offFlags();
    if (timer) clearTimeout(timer);
  };
}
