// 一斉投稿モード（遊び機能 bigBang）の合図：これからの 7 日分の時刻に、端末のローカル通知を頼む（iPhone・Android。サーバーは使わない）。
// オフにしたら取り消す。Web 版・Mac アプリは何もしない（localNotify.web.ts）。呼ぶのは nostr/Services.tsx（アプリを開くたび・切り替えたとき）
import { t } from "@/i18n";
import { cancelLocalNotice, scheduleLocalNotice } from "@/lib/localNotify";
import { jstDay, upcomingBigBangs } from "@/lib/play/liveMath";

const DAYS = 7;
const keyOf = (day: string) => `noroshi-bigbang-${day}`;

let running = 0;

export async function syncBigBangNotices(on: boolean): Promise<void> {
  const mine = ++running;
  const now = Math.floor(Date.now() / 1000);
  if (!on) {
    // きのうから 8 日分の鍵を取り消す（頼んだ日がずれていても消えるように）
    for (let i = -1; i <= DAYS; i++) cancelLocalNotice(keyOf(jstDay(now + i * 86400)));
    return;
  }
  for (const b of upcomingBigBangs(now, DAYS)) {
    // 途中でオフにされた・頼み直しが始まったら、やめる
    if (mine !== running) return;
    await scheduleLocalNotice(keyOf(b.day), b.at, t("一斉投稿の時間です"), t("いまから 5 分のあいだ、みんなで一斉に投稿しましょう"), undefined, { path: "/bigbang" });
  }
}
