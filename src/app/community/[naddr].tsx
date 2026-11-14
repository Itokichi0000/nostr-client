// 1 つのコミュニティ（NIP-72）：説明・参加・投稿。「承認済み」はモデレーターが承認した投稿だけ（モデレーター自身の投稿も含む）。
// モデレーターには「承認待ち」も出て、そこから承認できる
import { nip19, type NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { NoteBody } from "@/components/note/NoteRow";
import { NoteList } from "@/components/NoteList";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { approvePost, communityFilter, useApprovals, useCommunity, type Community } from "@/nostr/community";
import { setCommunityJoined, useJoinedCommunities } from "@/nostr/lists";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";
import { t } from "@/i18n";

type Tab = "approved" | "all" | "pending";

function decode(naddr: string): string | null {
  try {
    const d = nip19.decode(naddr);
    if (d.type !== "naddr" || d.data.kind !== 34550) return null;
    return `34550:${d.data.pubkey}:${d.data.identifier}`;
  } catch {
    return null;
  }
}

function Header({ c, tab, setTab, isMod }: { c: Community; tab: Tab; setTab: (t: Tab) => void; isMod: boolean }) {
  const joined = useJoinedCommunities().includes(c.coord);
  const canSign = useCanSign();
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      await setCommunityJoined(c.coord, !joined);
      toast(joined ? t("コミュニティから抜けました") : t("参加しました"));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const tabs: { key: Tab; label: string }[] = [
    { key: "approved", label: t("承認済み") },
    { key: "all", label: t("すべて") },
    ...(isMod ? [{ key: "pending" as const, label: t("承認待ち") }] : []),
  ];
  return (
    <View className="gap-[10px] border-b border-line px-[16px] pb-[10px] pt-[14px]">
      <View className="flex-row items-center gap-[12px]">
        <View className="h-[60px] w-[60px] items-center justify-center overflow-hidden rounded-[18px] bg-soft">
          {c.image ? <Image source={{ uri: c.image }} style={{ width: 60, height: 60 }} contentFit="cover" /> : <Icon name="users" size={26} tone="accent" />}
        </View>
        <View className="flex-1 gap-[2px]">
          <Txt round className="text-[18px]" numberOfLines={2}>
            {c.name}
          </Txt>
          <View className="flex-row items-center gap-[4px]">
            {c.moderators.slice(0, 5).map((m) => (
              <Pressable key={m} accessibilityRole="button" accessibilityLabel={t("モデレーターのプロフィール")} onPress={() => router.push(`/user/${m}`)}>
                <Avatar pubkey={m} size={18} />
              </Pressable>
            ))}
            <Txt tone="sub" className="text-[11.5px]">
              {t("モデレーター {n} 人", { n: c.moderators.length })}
            </Txt>
          </View>
        </View>
      </View>
      {c.description ? (
        <Txt className="text-[14px] leading-[21px]" numberOfLines={6}>
          {c.description}
        </Txt>
      ) : null}
      {canSign ? (
        <View className="flex-row gap-[8px]">
          <Button label={joined ? t("参加中") : t("参加する")} icon={joined ? "check" : "plus"} variant={joined ? "outline" : "accent"} size="md" disabled={busy} onPress={toggle} />
          <Button
            label={t("ここに投稿")}
            icon="flame"
            variant="primary"
            size="md"
            onPress={() => router.push({ pathname: "/compose", params: { community: c.coord } })}
          />
        </View>
      ) : null}
      <View className="flex-row gap-[6px]">
        {tabs.map((t) => (
          <Button key={t.key} label={t.label} size="sm" variant={tab === t.key ? "selected" : "outline"} onPress={() => setTab(t.key)} />
        ))}
      </View>
      <Txt tone="sub" className="text-[11.5px] leading-[17px]">
        {tab === "approved"
          ? t("モデレーターが承認した投稿と、モデレーターの投稿だけを並べています")
          : tab === "all"
            ? t("このコミュニティに届いた投稿をすべて並べています（承認されていないものも）")
            : t("まだ承認されていない投稿です。承認すると「承認済み」に並びます")}
      </Txt>
    </View>
  );
}

/** 承認待ち（モデレーターだけ）：まだ承認されていない投稿と、承認するボタン */
function PendingList({ feed, c, approved, header }: { feed: NoteFeed; c: Community; approved: Set<string>; header: React.ReactElement }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const items = feed.events.filter((e: NDKEvent) => !approved.has(e.id) && !done.has(e.id) && !c.moderators.includes(e.pubkey));
  return (
    <FlatList
      data={items}
      keyExtractor={(e) => e.id}
      ListHeaderComponent={header}
      renderItem={({ item }) => (
        <View className="gap-[8px] border-b border-line px-[16px] py-[12px]">
          <NoteBody event={item} showStats={false} />
          <View className="flex-row justify-end">
            <Button
              label={t("承認する")}
              icon="check"
              size="sm"
              variant="accent"
              onPress={async () => {
                try {
                  await approvePost(c, item);
                  setDone((s) => new Set(s).add(item.id));
                  toast(t("承認しました"));
                } catch (e) {
                  toast(e instanceof Error ? e.message : String(e), "error");
                }
              }}
            />
          </View>
        </View>
      )}
      ListEmptyComponent={<EmptyState title={t("承認待ちの投稿はありません")} body={t("新しい投稿が届くと、ここに出ます")} />}
    />
  );
}

export default function CommunityScreen() {
  const params = useLocalSearchParams<{ naddr: string }>();
  const coord = useMemo(() => decode(params.naddr ?? ""), [params.naddr]);
  const c = useCommunity(coord ?? undefined);
  const me = useAccount((s) => s.pubkey);
  const approved = useApprovals(c);
  const [tab, setTab] = useState<Tab>("approved");
  const feed = useNoteFeed(coord ? communityFilter(coord) : null, `community:${coord}`, c?.relays.length ? c.relays : undefined);
  const isMod = !!me && !!c?.moderators.includes(me);

  if (!coord || c === null)
    return (
      <ScreenFrame>
        <Window title={t("コミュニティ")} onClose={goBack}>
          <EmptyState title={t("コミュニティが見つかりません")} body={t("リンクが壊れているか、もう消されたようです")} />
        </Window>
      </ScreenFrame>
    );

  const header = c ? <Header c={c} tab={tab} setTab={setTab} isMod={isMod} /> : <SkeletonRows count={1} />;
  return (
    <ScreenFrame>
      <Window title={c?.name ?? t("コミュニティ")} onClose={goBack}>
        {c && tab === "pending" ? (
          <PendingList feed={feed} c={c} approved={approved} header={header} />
        ) : (
          <NoteList
            key={tab}
            feed={feed}
            header={header}
            only={tab === "approved" && c ? (e) => approved.has(e.id) || c.moderators.includes(e.pubkey) : undefined}
            emptyText={tab === "approved" ? t("承認された投稿はまだありません（「すべて」で届いた投稿を見られます）") : t("このコミュニティの投稿はまだありません")}
          />
        )}
      </Window>
    </ScreenFrame>
  );
}
