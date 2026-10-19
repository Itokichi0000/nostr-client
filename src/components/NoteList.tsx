import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { FlashList } from "@shopify/flash-list";
import { useMemo, type ReactElement } from "react";
import { View } from "react-native";

import { useMuteFilter } from "@/nostr/mute";
import { DashedLine } from "./DashedLine";
import { NoteRow } from "./note/NoteRow";
import { Txt } from "./Txt";

type Props = {
  events: NDKEvent[];
  eose: boolean;
  loadMore?: () => void;
  loadingMore?: boolean;
  exhausted?: boolean;
  header?: ReactElement;
  emptyText?: string;
  /** さらに絞り込む条件（日本語フィードなど） */
  only?: (e: NDKEvent) => boolean;
};

/** 投稿の一覧。行の間は line の破線。下までスクロールすると古い投稿を読み込む */
export function NoteList({ events, eose, loadMore, loadingMore, exhausted, header, emptyText, only }: Props) {
  // ミュートした人・言葉を含む投稿は出さない
  const visible = useMuteFilter();
  const data = useMemo(() => events.filter((e) => visible(e) && (!only || only(e))), [events, visible, only]);

  return (
    <FlashList
      data={data}
      keyExtractor={(e) => e.id}
      renderItem={({ item }) => <NoteRow event={item} />}
      getItemType={(e) => (e.kind === 1 ? "note" : "repost")}
      ItemSeparatorComponent={DashedLine}
      ListHeaderComponent={header}
      onEndReached={loadMore}
      onEndReachedThreshold={0.8}
      ListEmptyComponent={
        <View className="p-[12px]">
          <Txt tone="dim" className="text-[12px]">
            {eose ? (emptyText ?? "投稿がありません") : "> loading_"}
          </Txt>
        </View>
      }
      ListFooterComponent={
        events.length > 0 ? (
          <View className="p-[12px]">
            <Txt tone="dim" className="text-center text-[11px]">
              {loadingMore ? "> loading_" : exhausted ? "── EOF ──" : " "}
            </Txt>
          </View>
        ) : null
      }
    />
  );
}
