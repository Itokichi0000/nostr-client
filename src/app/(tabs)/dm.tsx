import { useFollows, useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router, useScrollToTop } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { DashedLine } from "@/components/DashedLine";
import { Heading } from "@/components/Heading";
import { PathBar } from "@/components/PathBar";
import { Tag } from "@/components/Tag";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useNow } from "@/lib/clock";
import { displayName, relativeTime, shortNpub } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { resolvePubkey } from "@/nostr/actions";
import { useCanSign } from "@/nostr/account";
import { searchDirectory, usePreloadProfiles } from "@/nostr/directory";
import { unreadCount, useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";

function ConversationRow({ peer, last, unread, owner }: { peer: string; last: DmMessage; unread: number; owner: string }) {
  const profile = useProfileValue(peer);
  const now = useNow();
  const name = displayName(profile, peer);
  const mine = last.sender === owner;

  return (
    <Pressable
      onPress={() => router.push(`/dm/${peer}`)}
      className={`flex-row items-center gap-[10px] p-[12px] ${unread > 0 ? "bg-grid" : ""}`}
      accessibilityLabel={`${name}${unread > 0 ? `、未読 ${unread}件` : ""}`}
    >
      <Avatar pubkey={peer} size={36} border={unread > 0 ? "encre" : "line"} />
      <View className="flex-1 gap-[4px]">
        <View className="flex-row items-baseline justify-between gap-[8px]">
          <Txt tone={unread > 0 ? "encre" : "creme"} className="shrink text-[15px]" numberOfLines={1}>
            {unread > 0 ? "▶ " : ""}
            {name}
          </Txt>
          <View className="flex-row items-center gap-[4px]">
            <Txt tone={unread > 0 ? "braise" : "dim"} className="text-[11px]">
              {relativeTime(last.createdAt, now)}
            </Txt>
            {unread > 0 ? (
              <View className="bg-braise px-[5px]">
                <Txt className="text-[11px]">{unread}</Txt>
              </View>
            ) : null}
          </View>
        </View>
        <View className="flex-row items-center gap-[6px]">
          {last.proto === "nip04" ? <Tag kind="legacy" label="NIP-04 旧形式" size={10} /> : null}
          <Txt tone={unread > 0 ? "creme" : "dim"} className="shrink text-[13px]" numberOfLines={1}>
            {mine ? "you: " : ""}
            {last.content.replace(/\s+/g, " ")}
          </Txt>
        </View>
      </View>
    </Pressable>
  );
}

/** 新しい会話の宛先の候補（フォロー中の人から名前で探す） */
function RecipientRow({ pubkey, name, nip05 }: { pubkey: string; name: string; nip05?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} にメッセージ`}
      onPress={() => router.push(`/dm/${pubkey}`)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="flex-row items-center gap-[10px] py-[6px]"
    >
      <Avatar pubkey={pubkey} size={28} />
      <Txt tone="encre" className="shrink text-[14px]" numberOfLines={1}>
        {name}
      </Txt>
      <Txt tone="dim" className="shrink text-[11px]" numberOfLines={1}>
        {nip05 ?? shortNpub(pubkey)}
      </Txt>
    </Pressable>
  );
}

export default function DmListScreen() {
  const canSign = useCanSign();
  const state = useDmStore();
  const muted = usePrefs((s) => s.mutedPubkeys);
  const [composing, setComposing] = useState(false);
  const listRef = useRef<FlashListRef<{ peer: string; last: DmMessage; unread: number }>>(null);
  useScrollToTop(listRef);
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const follows = useFollows();
  usePreloadProfiles(composing ? follows : []);
  const profileCount = useUserProfilesStore((st) => st.profiles.size);
  const candidates = useMemo(
    () => (composing && target.trim() ? searchDirectory(target, follows, 6) : []),
    // 名簿が増えたら探し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [composing, target, follows, profileCount],
  );

  const conversations = useMemo(
    () =>
      Object.entries(state.byPeer)
        .filter(([peer, list]) => list.length > 0 && !muted.includes(peer))
        .map(([peer, list]) => ({ peer, last: list[list.length - 1], unread: unreadCount(state, peer) }))
        .sort((a, b) => b.last.createdAt - a.last.createdAt),
    [state, muted],
  );

  const openNew = async () => {
    setError(null);
    const pubkey = await resolvePubkey(target);
    if (!pubkey) {
      // npub や name@domain の形で打たれたものは、名前の一致で別の人を開かない（なりすまし対策）
      const looksLikeId = /^(nostr:)?(npub1|nprofile1)|^[^@\s]+@[^@\s]+\.[^@\s]+$/i.test(target.trim());
      if (candidates[0] && !looksLikeId) {
        setComposing(false);
        setTarget("");
        router.push(`/dm/${candidates[0].pubkey}`);
        return;
      }
      setError("宛先が見つかりませんでした（名前・npub・name@domain で探せます）");
      return;
    }
    setComposing(false);
    setTarget("");
    router.push(`/dm/${pubkey}`);
  };

  return (
    <View className="flex-1">
      <PathBar path={["dm.enc"]} back="Feed" />
      <Window title="dm.enc" status="■ NIP-17">
        <Heading
          title="Messages"
          right={
            canSign ? (
              <Button label="＋ new" variant="accent" accessibilityLabel="新しいメッセージ" onPress={() => setComposing((v) => !v)} />
            ) : undefined
          }
          sub="メッセージ"
        />
        <Txt tone="dim" className="px-[12px] pb-[10px] text-[11px] leading-[18px]">
          {canSign
            ? `暗号化済み。本文はこの端末の中でだけ復号されます${state.pending > 0 ? `（復号待ち ${state.pending}件）` : ""}`
            : "DM は署名方式（リモート署名・アプリ内保存）でログインすると使えます"}
        </Txt>
        {composing ? (
          <View className="gap-[6px] px-[12px] pb-[10px]">
            <TextField
              value={target}
              onChangeText={setTarget}
              placeholder="名前 / npub1… / name@domain_"
              accessibilityLabel="送り先（名前・npub・NIP-05）"
              returnKeyType="go"
              onSubmitEditing={openNew}
              autoFocus
            />
            {candidates.map((c) => (
              <RecipientRow key={c.pubkey} pubkey={c.pubkey} name={c.name} nip05={c.nip05} />
            ))}
            {error ? (
              <Txt tone="braise" className="text-[12px]">
                {error}
              </Txt>
            ) : null}
          </View>
        ) : null}
        <DashedLine />
        <FlashList
          ref={listRef}
          data={conversations}
          maintainVisibleContentPosition={{ disabled: true }}
          keyExtractor={(c) => c.peer}
          renderItem={({ item }) => (
            <ConversationRow peer={item.peer} last={item.last} unread={item.unread} owner={state.owner ?? ""} />
          )}
          ItemSeparatorComponent={DashedLine}
          ListEmptyComponent={
            canSign ? (
              <View className="p-[12px]">
                {state.ready ? (
                  <Txt tone="dim" className="text-[12px]">
                    メッセージはまだありません。「＋ new」から始められます
                  </Txt>
                ) : (
                  <Loading />
                )}
              </View>
            ) : null
          }
        />
      </Window>
    </View>
  );
}
