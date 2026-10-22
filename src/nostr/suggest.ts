// はじめての人へのおすすめ：日本語圏のリレーで、この 2 日に日本語でよく話している人。
// 数えるだけなので、投稿の署名は 1 件ずつ確かめない（出すのは人の名前とアイコンだけ）
import { NDKKind, NDKRelaySet, NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { useEffect, useMemo, useState } from "react";

import { JAPANESE_TEXT } from "@/config/feeds";
import { DEV_RELAY_URL, JAPANESE_RELAYS } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { preloadProfiles, profileName } from "./directory";
import { useMutedPubkeys } from "./mute";
import { ndk } from "./ndk";
import { holdRelay, releaseRelay } from "./relayUse";

const WINDOW = 2 * 86400;
const MAX = 12;
const REASON = "suggest";

/** 日本語でよく話している人（自分・フォロー中・ミュート中の人は除く）。名前のわかる人だけ */
export function useSuggestedPeople(enabled: boolean, me: string | null, follows: Set<string>): { people: string[]; loading: boolean } {
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const muted = useMutedPubkeys();
  const [counts, setCounts] = useState<Map<string, number> | null>(null);
  const profiles = useUserProfilesStore((s) => s.profiles);

  useEffect(() => {
    if (!enabled) return;
    const relays = devMode ? [DEV_RELAY_URL] : JAPANESE_RELAYS;
    relays.forEach((u) => holdRelay(u, REASON));
    const tally = new Map<string, Set<string>>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setCounts(new Map([...tally].map(([pk, ids]) => [pk, ids.size])));
    };
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Text], since: Math.floor(Date.now() / 1000) - WINDOW, limit: 400 },
      {
        closeOnEose: true,
        groupable: false,
        skipVerification: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        relaySet: NDKRelaySet.fromRelayUrls(relays, ndk),
        onEvent: (e) => {
          if (!JAPANESE_TEXT.test(e.content)) return;
          const ids = tally.get(e.pubkey) ?? new Set<string>();
          ids.add(e.id);
          tally.set(e.pubkey, ids);
          if (!timer) timer = setTimeout(flush, 300);
        },
        onEose: () => {
          if (timer) clearTimeout(timer);
          flush();
          // 上位の人のプロフィールを読む（名前とアイコンを出すため）
          const top = [...tally].sort((a, b) => b[1].size - a[1].size).slice(0, 40).map(([pk]) => pk);
          preloadProfiles(top);
        },
      },
    );
    return () => {
      sub.stop();
      if (timer) clearTimeout(timer);
      relays.forEach((u) => releaseRelay(u, REASON));
    };
  }, [enabled, devMode]);

  const people = useMemo(() => {
    if (!counts) return [];
    return [...counts]
      .filter(([pk]) => pk !== me && !follows.has(pk) && !muted.has(pk) && !!profileName(profiles.get(pk)))
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX)
      .map(([pk]) => pk);
  }, [counts, me, follows, muted, profiles]);

  return { people, loading: enabled && counts === null };
}
