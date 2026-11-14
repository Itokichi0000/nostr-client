// 部屋（NIP-29）の話題（NIP-7D kind 11）：題のついた話の一覧と、話題を立てる。Flotilla・Chachi の「スレッド」と同じもの
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { RoomGate, useRoomParam } from "@/components/group/RoomGate";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { displayName, relativeTime, snippet } from "@/lib/format";
import { isConfirmedMember } from "@/lib/groupChatModel";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { groupHost, useGroup, type GroupRef } from "@/nostr/groups29";
import { useMutedPubkeys } from "@/nostr/mute";
import { createGroupTopic, MAX_TOPIC_BODY, MAX_TOPIC_TITLE, topicTitle, useGroupTopics } from "@/nostr/topics";
import { t } from "@/i18n";

function TopicRow({ room, event, replies, last }: { room: GroupRef; event: NDKEvent; replies: number; last: number }) {
  const profile = useProfileValue(event.pubkey);
  const now = useNow();
  const title = topicTitle(event);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("話題：{title}。返信 {n} 件", { title, n: replies })}
      onPress={() => router.push({ pathname: "/group-topic", params: { id: room.id, relay: room.relay, topic: event.id } })}
      className="gap-[5px] rounded-[16px] border border-line bg-panel px-[12px] py-[10px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
    >
      <Txt className="text-[15.5px] font-bold leading-[22px]" numberOfLines={2}>
        {title}
      </Txt>
      {event.content.trim() ? (
        <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={2}>
          {snippet(event.content, 120)}
        </Txt>
      ) : null}
      <View className="flex-row items-center gap-[6px]">
        <Avatar pubkey={event.pubkey} size={18} />
        <Txt tone="accent" className="shrink text-[12px] font-bold" numberOfLines={1}>
          {displayName(profile, event.pubkey)}
        </Txt>
        <View className="flex-1" />
        <Icon name="reply" size={12} tone="sub" />
        <Txt tone="sub" className="text-[12px]">
          {replies}
        </Txt>
        <Txt tone="sub" className="text-[11.5px]">
          · {relativeTime(Math.max(last, event.created_at ?? 0), now)}
        </Txt>
      </View>
    </Pressable>
  );
}

function NewTopic({ room, onDone }: { room: GroupRef; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const send = () => {
    if (busy) return;
    setBusy(true);
    feedback.send();
    createGroupTopic(room, title, body)
      .then(() => {
        toast(t("話題を立てました"));
        setTitle("");
        setBody("");
        onDone();
      })
      .catch((e: unknown) => {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      })
      .finally(() => setBusy(false));
  };
  return (
    <View className="gap-[8px] rounded-[16px] bg-soft p-[10px]">
      <TextField value={title} onChangeText={setTitle} placeholder={t("話題の題")} accessibilityLabel={t("話題の題")} maxLength={MAX_TOPIC_TITLE} />
      <TextField value={body} onChangeText={setBody} placeholder={t("本文（なくてもよい）")} accessibilityLabel={t("話題の本文")} multiline maxLength={MAX_TOPIC_BODY} />
      <View className="flex-row gap-[8px]">
        <Button label={t("やめる")} size="sm" onPress={onDone} />
        <Button label={busy ? t("立てています…") : t("話題を立てる")} icon="send" size="sm" variant="primary" disabled={busy || !title.trim()} onPress={send} />
      </View>
    </View>
  );
}

function Topics({ room }: { room: GroupRef }) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const muted = useMutedPubkeys();
  const { group, members, admins, loading: loadingGroup } = useGroup(room);
  const { topics, replies, loading } = useGroupTopics(room);
  const [composing, setComposing] = useState(false);
  const canWrite = canSign && isConfirmedMember(me, members, admins);
  const shown = topics.filter((t) => !muted.has(t.pubkey));
  const name = group?.name ?? room.name ?? room.id;
  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window title={t("{name} の話題", { name })} status={groupHost(room.relay)} onClose={goBack}>
          <FlatList
            data={shown}
            keyExtractor={(e) => e.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 60 }}
            ListHeaderComponent={
              <View className="gap-[8px] pb-[4px]">
                <Txt tone="sub" className="text-[12px] leading-[18px]">
                  {t("題のついた話（スレッド）。チャットと分けて、ひとつの話を続けられます（NIP-7D・Flotilla などと同じもの）")}
                </Txt>
                {composing ? (
                  <NewTopic room={room} onDone={() => setComposing(false)} />
                ) : canWrite ? (
                  <View className="flex-row">
                    <Button label={t("話題を立てる")} icon="plus" variant="accent" onPress={() => setComposing(true)} />
                  </View>
                ) : (
                  <Txt tone="sub" className="text-[12px]">
                    {!canSign ? t("話題を立てるには、署名方式でログインしてください") : loadingGroup ? t("参加の情報を確かめています…") : t("この部屋のメンバーになると、話題を立てられます")}
                  </Txt>
                )}
              </View>
            }
            renderItem={({ item }) => <TopicRow room={room} event={item} replies={replies.get(item.id)?.count ?? 0} last={replies.get(item.id)?.last ?? 0} />}
            ListEmptyComponent={loading ? <SkeletonRows count={2} /> : <EmptyState title={t("まだ話題はありません")} body={t("最初の話題を立ててみましょう")} />}
          />
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}

export default function GroupTopicsScreen() {
  const room = useRoomParam();
  return <RoomGate room={room}>{room ? <Topics room={room} /> : null}</RoomGate>;
}
