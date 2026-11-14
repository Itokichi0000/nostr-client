import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { FlashList } from "@shopify/flash-list";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { DashedLine } from "@/components/DashedLine";
import { FollowButton, PersonRow } from "@/components/PersonRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { displayName, formatNumber } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { ListGuard } from "@/components/ListGuard";
import { useAccount } from "@/nostr/account";
import { useFetchEvent } from "@/nostr/eventCache";
import { preloadProfiles } from "@/nostr/directory";
import { ndk } from "@/nostr/ndk";
import { t } from "@/i18n";

type Mode = "following" | "followers";

/** フォロワー：その人を p タグに入れている kind 3 を探す（全部は見つからないことがある） */
function useFollowers(pubkey: string, enabled: boolean) {
  const [list, setList] = useState<string[]>([]);
  const [eose, setEose] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const latest = new Map<string, NDKEvent>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      // 古い kind 3 しか届いていない人は、もう外しているかもしれないので、最新のものに入っている人だけ
      setList(
        [...latest.values()]
          .filter((e) => e.tags.some((t) => t[0] === "p" && t[1] === pubkey))
          .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
          .map((e) => e.pubkey),
      );
    };
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Contacts], "#p": [pubkey], limit: 1000 },
      {
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => {
          const prev = latest.get(e.pubkey);
          if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
          latest.set(e.pubkey, e);
          if (!timer) timer = setTimeout(flush, 150);
        },
        onEose: () => {
          if (timer) clearTimeout(timer);
          flush();
          setEose(true);
        },
      },
    );
    return () => {
      sub.stop();
      if (timer) clearTimeout(timer);
    };
  }, [pubkey, enabled]);
  return { list, eose };
}

/** フォロー中・フォロワーの一覧 */
export default function FollowsScreen() {
  const params = useLocalSearchParams<{ pubkey: string; mode?: Mode }>();
  const pubkey = params.pubkey ?? "";
  const [mode, setMode] = useState<Mode>(params.mode === "followers" ? "followers" : "following");
  const profile = useProfileValue(pubkey || undefined);
  const name = displayName(profile, pubkey);

  const fetchedContacts = useFetchEvent({ kinds: [NDKKind.Contacts], authors: [pubkey] });
  // 自分の一覧はログイン中に購読し続けているものを使う（外した人がすぐ消える）
  const me = useAccount((s) => s.pubkey);
  const myContacts = useNDKSessionEvent(NDKKind.Contacts);
  const contacts = pubkey === me && myContacts ? myContacts : fetchedContacts;
  const following = useMemo(
    () => [...new Set((contacts?.tags ?? []).filter((t) => t[0] === "p" && t[1]).map((t) => t[1]))].reverse(),
    [contacts],
  );
  const followers = useFollowers(pubkey, mode === "followers");
  const data = mode === "following" ? following : followers.list;
  const loaded = mode === "following" ? contacts !== undefined : followers.eose;

  useEffect(() => {
    preloadProfiles(data.slice(0, 400));
  }, [data]);

  const tabs: { id: Mode; label: string }[] = [
    { id: "following", label: t("フォロー中 {n}", { n: formatNumber(following.length) }) },
    {
      id: "followers",
      label: mode === "followers" ? t("フォロワー {n}", { n: formatNumber(followers.list.length) }) : t("フォロワー"),
    },
  ];

  return (
    <ScreenFrame>
      <Window title={name} onClose={goBack}>
        <View className="flex-row border-b border-line">
          {tabs.map((t, i) => {
            const selected = mode === t.id;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => {
                  setMode(t.id);
                  router.setParams({ mode: t.id });
                }}
                className={`h-[40px] flex-1 items-center justify-center ${selected ? "bg-accent" : ""} ${
                  i > 0 && !selected ? "border-l border-line" : ""
                }`}
              >
                <Txt tone={selected ? "panel" : "fg"} className="text-[13px]">
                  {t.label}
                </Txt>
              </Pressable>
            );
          })}
        </View>
        {mode === "followers" ? (
          <Txt tone="sub" className="px-[12px] pt-[8px] text-[11px]">
            {t("つながっているリレーで見つかった人だけを数えています")}
          </Txt>
        ) : null}
        <ListGuard>
          <FlashList
            maxItemsInRecyclePool={RECYCLE_POOL}
            data={data}
            keyExtractor={(p) => p}
            ItemSeparatorComponent={DashedLine}
            renderItem={({ item }) => <PersonRow pubkey={item} right={<FollowButton pubkey={item} />} />}
            ListEmptyComponent={
              <View className="p-[12px]">
                {loaded ? (
                  <Txt tone="sub" className="text-[12px]">
                    {t("まだいません")}
                  </Txt>
                ) : (
                  <Loading />
                )}
              </View>
            }
          />
        </ListGuard>
      </Window>
    </ScreenFrame>
  );
}
