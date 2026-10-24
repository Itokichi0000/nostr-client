// イベントの予定（NIP-52 kind 31922 / 31923）：フォローの人が作ったものと、自分が招かれたもの。これからのものを近い順に
import { useFollows } from "@nostr-dev-kit/react";
import { useMemo } from "react";
import { FlatList, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { CalendarCard } from "@/components/note/AddressableCards";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useNow } from "@/lib/clock";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { useAddressables } from "@/nostr/addressable";
import { DATE_EVENT, parseCalendar, TIME_EVENT } from "@/nostr/calendar";

export default function EventsScreen() {
  const me = useAccount((s) => s.pubkey);
  const followSet = useFollows();
  const authors = useMemo(() => [...new Set([...(me ? [me] : []), ...followSet])].slice(0, 300), [followSet, me]);
  const filters = useMemo(
    () => [
      { kinds: [DATE_EVENT, TIME_EVENT], authors, limit: 200 },
      ...(me ? [{ kinds: [DATE_EVENT, TIME_EVENT], "#p": [me], limit: 50 }] : []),
    ],
    [authors, me],
  );
  const { events, loading } = useAddressables(authors.length > 0 ? filters : null, `events:${authors.length}`);
  const now = useNow();
  const upcoming = useMemo(
    () =>
      events
        .map((e) => ({ e, info: parseCalendar(e) }))
        // 終わっていないもの（終わりがなければ始まりから 1 日）
        .filter((x) => x.info && (x.info.end ?? x.info.start + 86400) > now)
        .sort((a, b) => a.info!.start - b.info!.start)
        .map((x) => x.e),
    [events, now],
  );
  return (
    <ScreenFrame>
      <Window title="イベント" onClose={goBack}>
        <FlatList
          data={upcoming}
          keyExtractor={(e) => e.id}
          contentContainerStyle={{ padding: 14, gap: 12 }}
          ListHeaderComponent={
            <View className="flex-row items-start gap-[8px] pb-[2px]">
              <Icon name="calendar" size={14} tone="sub" />
              <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
                フォローの人の予定と、あなたが招かれた予定（NIP-52）。参加・未定・不参加を返せます
              </Txt>
            </View>
          }
          renderItem={({ item }) => <CalendarCard event={item} />}
          ListEmptyComponent={loading && authors.length > 0 ? <SkeletonRows count={3} /> : <EmptyState title="これからの予定はありません" body="フォローの人が予定を作ると、ここに出ます" />}
        />
      </Window>
    </ScreenFrame>
  );
}
