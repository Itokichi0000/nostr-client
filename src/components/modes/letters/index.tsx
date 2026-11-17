// 文通モード（modeLetters）：投稿を、書かれてから決めた時間（相手ごとに 1〜24 時間、初めは 3 時間）たってから「手紙」として出す。
// まだ届いていない人は、上に「〇〇さんの手紙が運ばれています（あと N 時間）」の札。時間は相手ごとに札・手紙の「距離」から選び、
// 端末に覚える（playOpts の modeLetters.delays。「公開鍵:時間」の並び）。届いた分を出すため、開いているあいだは feed を止めてさかのぼる。
// 手紙を押すとスレッド
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { EmptyState } from "@/components/Placeholders";
import { BodyText, Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { getPlayOpt, setPlayOpt, usePlayOpt } from "@/lib/play/opts";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { registerViewMode, type ViewModeProps } from "../registry";
import { isPlainNote, modeText, openThread, useModeFilter, useName } from "../modeFeed";
import { useDigFeed } from "../modes2Feed";
import { hhmm, LETTER_DEFAULT_HOURS, LETTER_HOURS, letterArrival, parseDelays, shortDate, sortLetters, withDelay } from "../modes2Math";

/** 一度に出す手紙の数（下へ読むと増やす） */
const STEP = 30;
/** 札を出す人の数 */
const MAX_COMING = 12;

/** 相手ごとの届くまでの時間を選ぶ */
function pickDistance(pubkey: string, name: string, current: number) {
  openSheet({
    title: t("{name} さんからの手紙が届くまで", { name }),
    items: LETTER_HOURS.map((h) => ({
      label: h === current ? t("{n} 時間（いま）", { n: h }) : t("{n} 時間", { n: h }),
      icon: h === current ? "check" : "clock",
      onPress: () => setPlayOpt("modeLetters", "delays", withDelay(getPlayOpt<string[]>("modeLetters", "delays", []), pubkey, h)),
    })),
  });
}

function Coming({ pubkey, hoursLeft, count, hours }: { pubkey: string; hoursLeft: number; count: number; hours: number }) {
  const name = useName(pubkey);
  return (
    <Pressable
      testID="mode-letters-coming"
      accessibilityRole="button"
      accessibilityLabel={t("{name}さんの手紙が運ばれています（あと {n} 時間）。押すと届くまでの時間を変えます", { name, n: hoursLeft })}
      onPress={() => pickDistance(pubkey, name, hours)}
      className="w-[150px] gap-[4px] rounded-[12px] border border-dashed border-line bg-panel p-[10px]"
    >
      <View className="flex-row items-center gap-[6px]">
        <Avatar pubkey={pubkey} size={22} />
        <Txt round numberOfLines={1} className="flex-1 text-[12px]">
          {name}
        </Txt>
      </View>
      <Txt tone="sub" className="text-[11px] leading-[15px]">
        {count > 1 ? t("手紙 {c} 通が運ばれています（あと {n} 時間）", { c: count, n: hoursLeft }) : t("手紙が運ばれています（あと {n} 時間）", { n: hoursLeft })}
      </Txt>
    </Pressable>
  );
}

const Letter = memo(function Letter({ event, hours }: { event: NDKEvent; hours: number }) {
  const name = useName(event.pubkey);
  const at = event.created_at ?? 0;
  return (
    <View className="mx-[12px] my-[6px] overflow-hidden rounded-[12px] border border-line bg-panel">
      <View className="flex-row items-center gap-[8px] border-b border-dashed border-line px-[12px] py-[8px]">
        <Icon name="envelope" size={16} tone="accent" />
        <Txt round numberOfLines={1} className="flex-1 text-[13px]">
          {t("{name}さんからの手紙", { name })}
        </Txt>
        <Pressable accessibilityRole="button" accessibilityLabel={t("{name}さんの手紙が届くまでの時間（{n} 時間）を変える", { name, n: hours })} onPress={() => pickDistance(event.pubkey, name, hours)} hitSlop={8}>
          <Txt tone="sub" className="text-[11px]">
            {t("{n} 時間", { n: hours })}
          </Txt>
        </Pressable>
      </View>
      <Pressable
        testID="mode-letters-letter"
        accessibilityRole="link"
        accessibilityLabel={t("{name}さんからの手紙（{time} に書かれた）。押すと投稿へ", { name, time: shortDate(at) })}
        onPress={() => openThread(event.id)}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        className="gap-[6px] px-[14px] py-[10px]"
      >
        <BodyText>{modeText(event)}</BodyText>
        <Txt tone="sub" className="text-right text-[11px]">
          {t("{time} に書かれ、{arrived} に届きました", { time: shortDate(at), arrived: hhmm(letterArrival(at, hours)) })}
        </Txt>
      </Pressable>
    </View>
  );
});

function LettersMode({ feed }: ViewModeProps) {
  const now = useMinuteNow();
  const keep = useModeFilter();
  const saved = usePlayOpt<string[]>("modeLetters", "delays", []);
  const delays = useMemo(() => parseDelays(saved), [saved]);
  const maxHours = useMemo(() => Math.max(LETTER_DEFAULT_HOURS, ...delays.values()), [delays]);
  // 届いた手紙を出すため、いちばん長い時間より少し前までさかのぼる
  const digging = useDigFeed(feed, now - (maxHours + 1) * 3600, 6);
  const notes = useMemo(() => feed.events.filter((e) => isPlainNote(e) && keep(e)), [feed.events, keep]);
  const { arrived, coming } = useMemo(() => sortLetters(notes.map((e) => ({ pubkey: e.pubkey, createdAt: e.created_at ?? 0, event: e })), delays, now), [notes, delays, now]);
  // 名前と一緒に出すので、出す分だけ確かめる（届いた手紙と、運ばれている人ごとの 1 通）
  const [limit, setLimit] = useState(STEP);
  const head = useMemo(() => arrived.slice(0, limit).map((x) => x.event), [arrived, limit]);
  const { loadMore, loadingMore, exhausted } = feed;
  const more = useCallback(() => {
    setLimit((n) => n + STEP);
    if (arrived.length <= limit + STEP && !loadingMore && !exhausted) loadMore();
  }, [arrived.length, limit, loadingMore, exhausted, loadMore]);
  const shown = useVerifiedOnly(head);
  const comingRaw = useMemo(() => {
    const firstOf = new Map<string, NDKEvent>();
    for (const e of notes) if (!firstOf.has(e.pubkey)) firstOf.set(e.pubkey, e);
    return coming.slice(0, MAX_COMING).map((c) => firstOf.get(c.pubkey)).filter((e): e is NDKEvent => !!e);
  }, [coming, notes]);
  const comingOk = useVerifiedOnly(comingRaw);
  const comingShown = useMemo(() => {
    const ok = new Set(comingOk.map((e) => e.pubkey));
    return coming.filter((c) => ok.has(c.pubkey));
  }, [coming, comingOk]);
  const renderItem = useCallback(({ item }: { item: NDKEvent }) => <Letter event={item} hours={delays.get(item.pubkey) ?? LETTER_DEFAULT_HOURS} />, [delays]);
  return (
    <FlatList
      testID="mode-letters"
      data={shown}
      keyExtractor={(e) => e.id}
      renderItem={renderItem}
      ListHeaderComponent={
        <View className="gap-[8px] pb-[6px] pt-[10px]">
          <Txt round className="px-[12px] text-[15px]">
            {t("運ばれている手紙")}
          </Txt>
          {comingShown.length > 0 ? (
            <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 12 }}>
              {comingShown.map((c) => (
                <Coming key={c.pubkey} pubkey={c.pubkey} hoursLeft={c.hoursLeft} count={c.count} hours={delays.get(c.pubkey) ?? LETTER_DEFAULT_HOURS} />
              ))}
            </ScrollView>
          ) : (
            <Txt tone="sub" className="px-[12px] text-[12px]">
              {t("いま運ばれている手紙はありません")}
            </Txt>
          )}
          <Txt round className="px-[12px] pt-[6px] text-[15px]">
            {t("届いた手紙")}
          </Txt>
        </View>
      }
      contentContainerStyle={{ paddingBottom: 100 }}
      onEndReached={more}
      onEndReachedThreshold={1.5}
      ListEmptyComponent={
        digging ? (
          <View className="p-[16px]">
            <Loading label={t("手紙を集めています")} />
          </View>
        ) : (
          <EmptyState title={t("まだ届いた手紙がありません")} body={t("投稿は、書かれてから決めた時間（初めは 3 時間）たつと届きます")} />
        )
      }
    />
  );
}

registerViewMode({ id: "letters", label: "文通モード", icon: "envelope", play: "modeLetters", Component: LettersMode }); // i18n-ignore
