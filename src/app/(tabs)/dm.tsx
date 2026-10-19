import { useProfileValue } from "@nostr-dev-kit/react";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { Heading } from "@/components/Heading";
import { PathBar } from "@/components/PathBar";
import { Tag } from "@/components/Tag";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { displayName, relativeTime } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { resolvePubkey } from "@/nostr/actions";
import { useCanSign } from "@/nostr/account";
import { unreadCount, useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";

function ConversationRow({ peer, last, unread, owner }: { peer: string; last: DmMessage; unread: number; owner: string }) {
  const profile = useProfileValue(peer);
  const name = displayName(profile, peer);
  const mine = last.sender === owner;

  return (
    <Pressable
      onPress={() => router.push(`/dm/${peer}`)}
      className={`gap-[4px] p-[12px] ${unread > 0 ? "bg-grid" : ""}`}
      accessibilityLabel={`${name}${unread > 0 ? `、未読 ${unread}件` : ""}`}
    >
      <View className="flex-row items-baseline justify-between gap-[8px]">
        <Txt tone={unread > 0 ? "encre" : "creme"} className="shrink text-[15px]" numberOfLines={1}>
          {unread > 0 ? "▶ " : ""}
          {name}
        </Txt>
        <View className="flex-row items-center gap-[4px]">
          <Txt tone={unread > 0 ? "braise" : "dim"} className="text-[11px]">
            {relativeTime(last.createdAt)}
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
    </Pressable>
  );
}

export default function DmListScreen() {
  const canSign = useCanSign();
  const state = useDmStore();
  const muted = usePrefs((s) => s.mutedPubkeys);
  const [composing, setComposing] = useState(false);
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);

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
      setError("npub を読み取れませんでした");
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
              placeholder="npub1… / name@domain_"
              accessibilityLabel="送り先の npub"
              returnKeyType="go"
              onSubmitEditing={openNew}
              autoFocus
            />
            {error ? (
              <Txt tone="braise" className="text-[12px]">
                {error}
              </Txt>
            ) : null}
          </View>
        ) : null}
        <DashedLine />
        <FlashList
          data={conversations}
          keyExtractor={(c) => c.peer}
          renderItem={({ item }) => (
            <ConversationRow peer={item.peer} last={item.last} unread={item.unread} owner={state.owner ?? ""} />
          )}
          ItemSeparatorComponent={DashedLine}
          ListEmptyComponent={
            canSign ? (
              <View className="p-[12px]">
                <Txt tone="dim" className="text-[12px]">
                  {state.ready ? "メッセージはまだありません" : "> loading_"}
                </Txt>
              </View>
            ) : null
          }
        />
      </Window>
    </View>
  );
}
