// ライブ配信（NIP-53 kind 30311）：フォローの人の配信と、フォローの人が出ている配信。ライブ中を先に
import { useFollows } from "@nostr-dev-kit/react";
import { useMemo } from "react";
import { FlatList, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { LiveCard } from "@/components/note/AddressableCards";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { useAddressables } from "@/nostr/addressable";
import { LIVE_KIND, parseLive } from "@/nostr/calendar";

const ORDER = { live: 0, planned: 1, ended: 2 } as const;

export default function LiveScreen() {
  const followSet = useFollows();
  const authors = useMemo(() => [...followSet].slice(0, 300), [followSet]);
  const filters = useMemo(
    () =>
      authors.length > 0
        ? [
            { kinds: [LIVE_KIND], authors, limit: 60 },
            { kinds: [LIVE_KIND], "#p": authors, limit: 60 },
          ]
        : [{ kinds: [LIVE_KIND], limit: 40 }],
    [authors],
  );
  const { events, loading } = useAddressables(filters, `live:${authors.length}`, true);
  const sorted = useMemo(
    () =>
      events
        .map((e) => ({ e, info: parseLive(e) }))
        .filter((x) => x.info && x.info.status !== "ended")
        .sort((a, b) => ORDER[a.info!.status] - ORDER[b.info!.status] || (b.e.created_at ?? 0) - (a.e.created_at ?? 0))
        .map((x) => x.e),
    [events],
  );
  return (
    <ScreenFrame>
      <Window title="ライブ配信" onClose={goBack}>
        <FlatList
          data={sorted}
          keyExtractor={(e) => e.id}
          contentContainerStyle={{ padding: 14, gap: 12 }}
          ListHeaderComponent={
            <View className="flex-row items-start gap-[8px] pb-[2px]">
              <Icon name="live" size={14} tone="sub" />
              <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
                フォローの人の配信と、フォローの人が出ている配信（NIP-53）。押すと zap.stream で開きます
              </Txt>
            </View>
          }
          renderItem={({ item }) => <LiveCard event={item} />}
          ListEmptyComponent={loading ? <SkeletonRows count={3} /> : <EmptyState title="いま配信はありません" body="フォローの人が配信を始めると、ここに出ます" />}
        />
      </Window>
    </ScreenFrame>
  );
}
