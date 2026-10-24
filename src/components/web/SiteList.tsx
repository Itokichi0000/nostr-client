// nsite（Nostr に置かれた Web サイト）の一覧。「フォロー」の人のサイトと、つながっているリレーにある「みんな」のサイトを切り替え、言葉でしぼれる。
// /web の画面（パソコンの左のメニュー・スマホのメニューの「Web」）で使う
import { useFollows, useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName, relativeTime } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { useMutedPubkeys } from "@/nostr/mute";
import { siteId, useNsites, type Site } from "@/nostr/nsite";

export function siteName(site: Site, author: string): string {
  return site.title ?? (site.d ? site.d : `${author} のサイト`);
}

const SiteCard = memo(function SiteCard({ site }: { site: Site }) {
  const profile = useProfileValue(site.pubkey);
  const author = displayName(profile, site.pubkey);
  const name = siteName(site, author);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`サイト：${name}（${author}）`}
      onPress={() => {
        feedback.tap();
        router.push(`/site/${encodeURIComponent(siteId(site))}`);
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
      className="mx-[12px] gap-[8px] rounded-[18px] border border-line bg-panel p-[12px]"
    >
      <View className="flex-row items-center gap-[10px]">
        <View className="h-[42px] w-[42px] items-center justify-center rounded-[12px] bg-soft">
          <Icon name="globe" size={22} tone="accent" />
        </View>
        <View className="flex-1 gap-[1px]">
          <Txt round className="text-[15px]" numberOfLines={1}>
            {name}
          </Txt>
          <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
            {site.url.replace(/^https:\/\//, "").replace(/\/$/, "")}
          </Txt>
        </View>
        <Icon name="chevron-right" size={18} tone="sub" />
      </View>
      {site.description ? (
        <Txt className="text-[13px] leading-[19px]" numberOfLines={2}>
          {site.description}
        </Txt>
      ) : null}
      <View className="flex-row items-center gap-[6px]">
        <Avatar pubkey={site.pubkey} size={18} />
        <Txt tone="sub" className="flex-1 text-[11.5px]" numberOfLines={1}>
          {author}
          {site.files > 0 ? ` · ${site.files} ファイル` : ""} · {relativeTime(site.updatedAt)}に更新
        </Txt>
      </View>
    </Pressable>
  );
});

type Scope = "follow" | "all";

export function SiteList({ header }: { header?: React.ReactElement }) {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const [scope, setScope] = useState<Scope>("follow");
  const [query, setQuery] = useState("");
  const authors = useMemo(() => [...new Set([...(me ? [me] : []), ...follows])], [me, follows]);
  const { sites, loading } = useNsites(scope === "all" ? { kind: "all" } : { kind: "follow", authors });
  const muted = useMutedPubkeys();
  const profiles = useUserProfilesStore((s) => s.profiles);
  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      sites.filter((s) => {
        if (muted.has(s.pubkey)) return false;
        if (!q) return true;
        const hay = [s.title, s.description, s.d, displayName(profiles.get(s.pubkey), s.pubkey)].join(" ").toLowerCase();
        return hay.includes(q);
      }),
    [sites, muted, q, profiles],
  );

  const top = (
    <View>
      {header}
      <View className="gap-[10px] px-[12px] pb-[10px] pt-[4px]">
        <View className="flex-row gap-[6px]">
          {(
            [
              ["follow", "フォローの人"],
              ["all", "みんな"],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              size="sm"
              label={label}
              variant={scope === id ? "selected" : "outline"}
              accessibilityState={{ selected: scope === id }}
              onPress={() => {
                if (scope !== id) feedback.tap();
                setScope(id);
              }}
            />
          ))}
        </View>
        <TextField value={query} onChangeText={setQuery} placeholder="サイトを探す（名前・説明・作った人）" accessibilityLabel="サイトを探す" returnKeyType="search" />
        <Txt tone="sub" className="text-[11.5px] leading-[17px]">
          nsite は Nostr に置かれた Web サイトです。押すと開きます
        </Txt>
      </View>
    </View>
  );

  return (
    <FlatList
      data={shown}
      keyExtractor={(s) => s.key}
      ListHeaderComponent={top}
      contentContainerStyle={{ gap: 10, paddingBottom: 24 }}
      keyboardShouldPersistTaps="handled"
      renderItem={({ item }) => <SiteCard site={item} />}
      ListEmptyComponent={
        loading ? (
          <SkeletonRows count={3} />
        ) : q ? (
          <EmptyState title="見つかりませんでした" body={`「${query.trim()}」に合うサイトはありません`} />
        ) : scope === "follow" ? (
          <EmptyState
            title="フォローの人のサイトはまだありません"
            body="nsite を公開している人をフォローすると、ここに並びます"
            action={{ label: "みんなのサイトを見る", icon: "globe", onPress: () => setScope("all") }}
          />
        ) : (
          <EmptyState title="サイトが見つかりませんでした" body="つながっているリレーに、nsite のサイトがありません" />
        )
      }
    />
  );
}
