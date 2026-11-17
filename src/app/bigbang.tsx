// 一斉投稿モード（遊び機能 bigBang。初期オフ）：日付（日本時間）から決まる 1 日 1 回の時刻（lib/play/liveMath.ts の bigBangAt。
// だれが見ても同じ）の前後 5 分に書いた、#noroshi-bigbang の付いた投稿を集める。その時間のあいだは「いま書く」で投稿画面を開く
// （投稿画面の札「一斉に上げる」でタグが付く）。iPhone・Android は、その時刻に端末の通知で知らせる（components/live/bigBangNotice.ts）
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { useCallback, useMemo } from "react";
import { Platform, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { LiveOff } from "@/components/live/LiveParts";
import { explainReadonly } from "@/components/note/noteMenu";
import { NoteList } from "@/components/NoteList";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { useNow } from "@/lib/clock";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { bigBangOn, bigBangToday, jstDay } from "@/lib/play/liveMath";
import { useCanSign } from "@/nostr/account";
import { CUSTOM_TAGS } from "@/nostr/customEvents";
import { useNoteFeed } from "@/nostr/useNoteFeed";

const pad = (n: number) => String(n).padStart(2, "0");
/** 端末の時刻での時:分 */
const clockOf = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** 日本時間の時:分 */
const jstClockOf = (sec: number) => {
  const d = new Date((sec + 9 * 3600) * 1000);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

export default function BigBangScreen() {
  const on = usePlay("bigBang");
  return (
    <ScreenFrame>
      <Window title={t("一斉投稿")} onClose={goBack}>
        {on ? <BigBang /> : <LiveOff title={t("一斉投稿モード")} />}
      </Window>
    </ScreenFrame>
  );
}

function BigBang() {
  const canSign = useCanSign();
  const now = useNow();
  const today = bigBangToday(now);
  // 今日の時間がまだなら、きのうの投稿を出す
  const shown = now >= today.from ? today : bigBangOn(jstDay(now - 86400));
  const live = now >= today.from && now <= today.to;
  // #noroshi-bigbang の投稿を新しい順に読み、出すのはその日の時間の前後 5 分のものだけ（その時間にだけタグを付けられる）
  const feed = useNoteFeed({ kinds: [NDKKind.Text], "#t": [CUSTOM_TAGS.bigBang] }, "bigbang", undefined, { verifyOnShow: true });
  const { from, to } = shown;
  const only = useCallback((e: NDKEvent) => (e.created_at ?? 0) >= from && (e.created_at ?? 0) <= to, [from, to]);
  const left = Math.max(0, today.at - now);
  const header = useMemo(
    () => (
      <View className="gap-[10px] border-b border-line px-[16px] py-[14px]">
        <View className="flex-row items-center gap-[8px]">
          <Icon name="megaphone" size={18} tone="accent" />
          <Txt className="text-[15px] font-bold" round>
            {live ? t("いまが一斉投稿の時間です！") : t("今日の一斉投稿は {time}", { time: clockOf(today.at) })}
          </Txt>
        </View>
        <Txt tone="sub" className="text-[12px] leading-[18px]">
          {t("日本時間 {jst}。時刻は日付から決まり、だれが見ても同じです。前後 5 分に「一斉に上げる」を付けて書いた投稿が、ここに集まります", { jst: jstClockOf(today.at) })}
        </Txt>
        {live ? (
          <Button icon="pencil" label={t("いま書く")} variant="primary" onPress={canSign ? () => router.push("/compose") : explainReadonly} />
        ) : now < today.from ? (
          <Txt testID="bigbang-countdown" className="text-[13px]">
            {t("あと {h} 時間 {m} 分", { h: Math.floor(left / 3600), m: Math.floor((left % 3600) / 60) })}
          </Txt>
        ) : null}
        {Platform.OS !== "web" ? (
          <Txt tone="sub" className="text-[11.5px]">
            {t("その時刻に、この端末の通知でお知らせします（通知を許可しているとき）")}
          </Txt>
        ) : null}
        <Txt tone="sub" className="text-[12px] font-bold">
          {shown.day === today.day ? t("今日の一斉投稿（{time}）", { time: clockOf(shown.at) }) : t("きのうの一斉投稿（{time}）", { time: clockOf(shown.at) })}
        </Txt>
      </View>
    ),
    [live, today.at, today.from, today.day, now, left, canSign, shown.day, shown.at],
  );
  return <NoteList feed={feed} header={header} only={only} emptyText={t("この時間の一斉投稿はまだありません")} />;
}
