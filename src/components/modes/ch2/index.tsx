// 2 ちゃんねるモード（mode2ch）：「1 ：名無しさん（名前）：2026/11/17(火) 12:00:00 ID:xxxxxxxx」の形で番号つき。
// 古いものが上・新しいものが下（下から始まる）。番号は出している中の古いものから 1。ID は公開鍵と日本時間の日付の SHA-256 の頭 8 文字
// （modesMath.ts の chanId。だれが見ても同じ・日ごとに変わる）。返信は、返信先が出ている中にあれば「>>番号」を出す
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useMemo } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { BodyText, Txt } from "@/components/Txt";
import { isEnglish, t } from "@/i18n";
import { registerViewMode, type ViewModeProps } from "../registry";
import { useLiveFeed } from "../modes2Feed";
import { modeText, openThread, replyParent, useModeNotes, useName } from "../modeFeed";
import { chanDate, chanId, numberOldestFirst } from "../modesMath";

const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"]; // i18n-ignore
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type Res = { event: NDKEvent; no: number; parentNo?: number };

const ResRow = memo(function ResRow({ res, weekdays }: { res: Res; weekdays: readonly string[] }) {
  const name = useName(res.event.pubkey);
  const at = res.event.created_at ?? 0;
  const id = useMemo(() => chanId(res.event.pubkey, at), [res.event.pubkey, at]);
  const head = `${res.no} ：`; // i18n-ignore（2 ちゃんねるの形のまま）
  return (
    <Pressable
      testID="mode-2ch-res"
      accessibilityRole="link"
      accessibilityLabel={t("{no} 番：{name}。押すと投稿へ", { no: res.no, name })}
      onPress={() => openThread(res.event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="gap-[4px] px-[12px] py-[10px]"
    >
      <Txt className="text-[13px] leading-[19px]">
        <Txt inherit>{head}</Txt>
        <Txt tone="accent" inherit className="font-bold">
          {t("名無しさん（{name}）", { name })}
        </Txt>
        <Txt tone="sub" inherit>{`：${chanDate(at, weekdays)} ID:${id}` /* i18n-ignore */}</Txt>
      </Txt>
      <BodyText size="sm" className="pl-[16px]">
        {res.parentNo ? <Txt tone="accent" inherit>{`>>${res.parentNo}\n`}</Txt> : null}
        {modeText(res.event)}
      </BodyText>
    </Pressable>
  );
});

function ChanMode({ feed }: ViewModeProps) {
  // 開いているあいだも新着を入れる（タイムラインは外れるときに feed を止めるので、そのままだと新着が溜まるだけだった）
  useLiveFeed(feed);
  const weekdays = isEnglish() ? WEEKDAYS_EN : WEEKDAYS_JA;
  const { shown, more } = useModeNotes(feed, { step: 50 });
  const list = useMemo<Res[]>(() => {
    const no = numberOldestFirst(shown.map((e) => e.id));
    return shown.map((e) => {
      const parent = replyParent(e);
      return { event: e, no: no.get(e.id) ?? 0, parentNo: parent ? no.get(parent) : undefined };
    });
  }, [shown]);
  return (
    // 新しい順のまま逆さに描く（新しいものが下・下から始まる。古いものを読むときは上へ）
    <FlatList
      testID="mode-2ch"
      inverted
      data={list}
      keyExtractor={(r) => r.event.id}
      renderItem={({ item }) => <ResRow res={item} weekdays={weekdays} />}
      // 逆さの一覧では上の余白が下に出る（右下の投稿ボタンに、いちばん新しい書き込みが隠れないように）
      contentContainerStyle={{ paddingTop: 96 }}
      onEndReached={more}
      onEndReachedThreshold={1.5}
      ListEmptyComponent={
        feed.eose ? <EmptyState title={t("投稿がありません")} /> : <View className="p-[16px]"><Loading /></View>
      }
    />
  );
}

registerViewMode({ id: "2ch", label: "2 ちゃんねるモード", icon: "hash", play: "mode2ch", Component: ChanMode }); // i18n-ignore
