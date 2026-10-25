// ほかのアプリの広場（Mac 版）。ふつうのタイムラインには流れてこない、ほかのアプリ・ほかの SNS の投稿を見る。
// - Fediverse：Mastodon・Misskey の投稿を Mostr（ブリッジ）が Nostr に運んだもの（proxy タグが activitypub）
// - Bluesky：Bluesky の投稿が Bridgy Fed → Mostr を通って届いたもの（proxy の URL が bsky.brid.gy）
// - 写真アプリ：Olas などの写真の投稿（kind 20、NIP-68）
// - 短い動画：kind 21・22（NIP-71）
// - ライブ：配信中のライブ（kind 30311、NIP-53）。押すと zap.stream で開く
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { NoteList } from "@/components/NoteList";
import { INK_SUB, SUNKEN } from "@/components/retro/bevel";
import { DotText, RetroButton, RetroWindow } from "@/components/retro/Retro";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { DEV_RELAY_URL } from "@/config/relays";
import { useNow } from "@/lib/clock";
import { displayName, relativeTime } from "@/lib/format";
import { LIVE_KIND, PICTURE_KIND, VIDEO_KINDS } from "@/lib/media";
import { goBack } from "@/lib/nav";
import { isHttpUrl, openUrl } from "@/lib/openUrl";
import { usePrefs } from "@/lib/prefs";
import { useNoteFeed } from "@/nostr/useNoteFeed";

/** Mostr（Fediverse と Nostr をつなぐブリッジ）のリレー */
export const MOSTR_RELAY = "wss://relay.mostr.pub";

type Tab = "fedi" | "bsky" | "pictures" | "videos" | "live";
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: "fedi", label: "Fediverse", hint: "Mastodon・Misskey の投稿（Mostr のブリッジ経由）" },
  { id: "bsky", label: "Bluesky", hint: "Bluesky の投稿（Bridgy Fed と Mostr を通って届いたもの）" },
  { id: "pictures", label: "写真アプリ", hint: "Olas などの写真アプリの投稿" },
  { id: "videos", label: "短い動画", hint: "短い動画の投稿" },
  { id: "live", label: "ライブ", hint: "いま配信中のライブ（zap.stream など）" },
];

const proxyOf = (e: NDKEvent) => e.tags.find((t) => t[0] === "proxy" && t[2]);
const isBluesky = (e: NDKEvent) => {
  const p = proxyOf(e);
  return !!p && (p[2] === "atproto" || /(^|\.)bsky\.brid\.gy\//i.test((p[1] ?? "").replace(/^https?:\/\//, "")));
};
const isFedi = (e: NDKEvent) => proxyOf(e)?.[2] === "activitypub" && !isBluesky(e);

const tag = (e: NDKEvent, name: string) => e.tags.find((t) => t[0] === name)?.[1];

function LiveCard({ event }: { event: NDKEvent }) {
  const host = event.tags.find((t) => t[0] === "p" && t[3]?.toLowerCase() === "host")?.[1] ?? event.pubkey;
  const profile = useProfileValue(host);
  const now = useNow();
  const image = tag(event, "image");
  const title = (tag(event, "title") ?? "ライブ").slice(0, 80);
  const summary = (tag(event, "summary") ?? "").slice(0, 200);
  const viewers = Number(tag(event, "current_participants") ?? "") || 0;
  const open = () => openUrl(`https://zap.stream/${event.encode()}`);
  return (
    <RetroWindow title={`● LIVE — ${title}`} icon={<Avatar pubkey={host} size={14} />} status={[displayName(profile, host), viewers ? `${viewers} 人が見ています` : relativeTime(event.created_at, now)]}>
      <Pressable accessibilityRole="link" accessibilityLabel={`${title} を zap.stream で見る`} onPress={open} style={{ marginTop: 3, padding: 2, backgroundColor: "#000000", boxShadow: SUNKEN }}>
        {isHttpUrl(image) ? <Image source={image} style={{ width: "100%", aspectRatio: 16 / 9 }} contentFit="cover" transition={0} /> : <View style={{ aspectRatio: 16 / 9 }} />}
        <View pointerEvents="none" style={{ position: "absolute", left: 8, top: 8, paddingHorizontal: 6, backgroundColor: "#e8341c" }}>
          <DotText style={{ color: "#ffffff" }}>● 配信中</DotText>
        </View>
      </Pressable>
      {summary ? <DotText style={{ padding: 6, fontSize: 12, lineHeight: 18 }}>{summary}</DotText> : null}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", padding: 4 }}>
        <RetroButton label="▶ zap.stream で見る" a11y="zap.stream で見る" onPress={open} />
      </View>
    </RetroWindow>
  );
}

function LiveList({ events, eose }: { events: NDKEvent[]; eose: boolean }) {
  // 同じ配信（作者と d タグ）は新しい版だけ。配信中のものだけ
  const live = useMemo(() => {
    const byAddr = new Map<string, NDKEvent>();
    for (const e of events) {
      const addr = `${e.pubkey}:${tag(e, "d") ?? ""}`;
      const cur = byAddr.get(addr);
      if (!cur || (cur.created_at ?? 0) < (e.created_at ?? 0)) byAddr.set(addr, e);
    }
    return [...byAddr.values()].filter((e) => tag(e, "status") === "live");
  }, [events]);
  if (live.length === 0) {
    return <DotText style={{ padding: 16, color: INK_SUB }}>{eose ? "いま配信中のライブは見つかりません" : "ライブを探しています…"}</DotText>;
  }
  return (
    <ScrollView contentContainerStyle={{ padding: 14, gap: 14 }}>
      {live.map((e) => (
        <LiveCard key={e.id} event={e} />
      ))}
    </ScrollView>
  );
}

export default function PlazaScreen() {
  const [tab, setTab] = useState<Tab>("fedi");
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const spec = useMemo(() => {
    const dev = devMode ? [DEV_RELAY_URL] : undefined;
    if (tab === "fedi" || tab === "bsky") return { filter: { kinds: [NDKKind.Text] }, key: `plaza:${tab}`, relays: dev ?? [MOSTR_RELAY] };
    if (tab === "pictures") return { filter: { kinds: [PICTURE_KIND] }, key: "plaza:pictures", relays: dev };
    if (tab === "videos") return { filter: { kinds: VIDEO_KINDS }, key: "plaza:videos", relays: dev };
    return { filter: { kinds: [LIVE_KIND] }, key: "plaza:live", relays: dev };
  }, [tab, devMode]);
  const feed = useNoteFeed(spec.filter, spec.key, spec.relays);
  const only = tab === "fedi" ? isFedi : tab === "bsky" ? isBluesky : undefined;
  const hint = TABS.find((t) => t.id === tab)?.hint ?? "";

  return (
    <ScreenFrame>
      <Window title="ほかのアプリの広場" status={TABS.find((t) => t.id === tab)?.label} onClose={goBack}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 6 }}>
          {TABS.map((t) => (
            <RetroButton key={t.id} role="tab" label={t.label} a11y={t.label} down={tab === t.id} selected={tab === t.id} onPress={() => setTab(t.id)} style={{ paddingHorizontal: 12 }} />
          ))}
          <DotText style={{ marginLeft: 8, fontSize: 12, color: INK_SUB }} numberOfLines={1}>
            {hint}
          </DotText>
        </View>
        <View style={{ flex: 1 }}>
          {tab === "live" ? (
            <LiveList events={feed.events} eose={feed.eose} />
          ) : (
            <NoteList
              key={tab}
              feed={feed}
              only={only}
              emptyText={tab === "bsky" ? "Bluesky から届いた投稿はまだありません（ブリッジを使っている人だけが届きます）" : "まだ投稿がありません"}
            />
          )}
        </View>
      </Window>
    </ScreenFrame>
  );
}
