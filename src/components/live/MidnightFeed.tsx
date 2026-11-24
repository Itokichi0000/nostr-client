// 深夜タイムライン（遊び機能 midnightTL。初期オフ）：ホームのフィードの札に「深夜」を出し、0〜4 時（端末の時刻）だけ開く。
// 中身は、フォローの人と自分の、その日の 0 時からの投稿。閉じているあいだは、開くまでの時間を出す。
// そこで書く投稿を朝 5 時に消すのは、投稿画面の札「朝までで消す」（components/compose/play/live8.tsx）
import { playSettingsParams } from "@/lib/play/features";
import { router } from "expo-router";

import { EmptyState } from "@/components/Placeholders";
import { t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { usePlay } from "@/lib/play/flags";
import { isMidnight, midnightOpensIn, midnightStart } from "@/lib/play/liveMath";

export const MIDNIGHT_FEED = "midnight";

/** 深夜のフィードの様子（1 分ごとに見直す） */
export function useMidnight(): { on: boolean; open: boolean; since: number; opensIn: number } {
  const on = usePlay("midnightTL");
  const minute = useMinuteNow();
  const now = new Date(minute * 1000);
  return { on, open: on && isMidnight(now), since: midnightStart(now), opensIn: midnightOpensIn(now) };
}

/** 深夜でないときの画面 */
export function MidnightClosed({ opensIn, off }: { opensIn: number; off: boolean }) {
  if (off) {
    return (
      <EmptyState
        title={t("深夜タイムラインはオフになっています")}
        body={t("設定 →「遊び機能」でオンにすると、ここで使えます")}
        action={{ label: t("遊び機能の設定を開く"), icon: "gear", onPress: () => router.push({ pathname: "/settings", params: playSettingsParams("midnightTL") }) }}
      />
    );
  }
  const h = Math.floor(opensIn / 3600);
  const m = Math.ceil((opensIn % 3600) / 60);
  return (
    <EmptyState
      title={t("深夜タイムラインは 0 時から 5 時まで開きます")}
      body={h > 0 ? t("開くまで、あと {h} 時間 {m} 分です", { h, m }) : t("開くまで、あと {m} 分です", { m })}
    />
  );
}
