// イベントの予定（NIP-52 kind 31922 / 31923）：フォローの人が作ったものと、自分が招かれたもの。これからのものを近い順に。
// ここから自分の予定を作れる（Amethyst・記事と予定）
import { useFollows } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { CalendarCard } from "@/components/note/AddressableCards";
import { explainReadonly } from "@/components/note/noteMenu";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useNow } from "@/lib/clock";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { useWithoutCancelled } from "@/nostr/addressDeletions";
import { coordOf, useAddressables } from "@/nostr/addressable";
import { DATE_EVENT, parseCalendar, TIME_EVENT } from "@/nostr/calendar";
import { useGoingCounts } from "@/nostr/calendarEdit";
import { t } from "@/i18n";

export default function EventsScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const followSet = useFollows();
  const authors = useMemo(() => [...new Set([...(me ? [me] : []), ...followSet])].slice(0, 300), [followSet, me]);
  const filters = useMemo(
    () => [
      { kinds: [DATE_EVENT, TIME_EVENT], authors, limit: 200 },
      ...(me ? [{ kinds: [DATE_EVENT, TIME_EVENT], "#p": [me], limit: 50 }] : []),
    ],
    [authors, me],
  );
  // 自分で作った・書き直した予定がすぐ出るよう、開いているあいだ聞き続ける
  const { events: all, loading } = useAddressables(authors.length > 0 ? filters : null, `events:${authors.length}`, true);
  const events = useWithoutCancelled(all);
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
  const going = useGoingCounts(upcoming);
  return (
    <ScreenFrame>
      <Window
        title={t("イベント")}
        onClose={goBack}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("予定を作る")}
            hitSlop={8}
            onPress={canSign ? () => router.push("/event-new") : explainReadonly}
            className="h-[32px] flex-row items-center gap-[4px] rounded-full bg-accent px-[10px]"
          >
            <Icon name="plus" size={14} tone="panel" weight={2.4} />
            <Txt tone="panel" className="text-[12.5px] font-bold">
              {t("作る")}
            </Txt>
          </Pressable>
        }
      >
        <FlatList
          data={upcoming}
          keyExtractor={(e) => e.id}
          contentContainerStyle={{ padding: 14, gap: 12 }}
          ListHeaderComponent={
            <View className="flex-row items-start gap-[8px] pb-[2px]">
              <Icon name="calendar" size={14} tone="sub" />
              <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
                {t("フォローの人の予定と、あなたが招かれた予定（NIP-52）。参加にすると、始まる前に「通知」で知らせます")}
              </Txt>
            </View>
          }
          renderItem={({ item }) => <CalendarCard event={item} going={going.get(coordOf(item))} />}
          ListEmptyComponent={
            loading && authors.length > 0 ? (
              <SkeletonRows count={3} />
            ) : (
              <EmptyState
                title={t("これからの予定はありません")}
                body={t("フォローの人が予定を作ると、ここに出ます。勉強会・集まりの予定を、自分で作ることもできます")}
                action={{ label: t("予定を作る"), icon: "plus", onPress: canSign ? () => router.push("/event-new") : explainReadonly }}
              />
            )
          }
        />
      </Window>
    </ScreenFrame>
  );
}
