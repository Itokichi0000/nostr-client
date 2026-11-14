// 部屋（NIP-29）の話題（NIP-7D kind 11）を 1 つ：題・本文と、返信（NIP-22 のコメント kind 1111）。下の欄から返信する
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { RoomGate, useRoomParam } from "@/components/group/RoomGate";
import { Icon } from "@/components/icons/Icon";
import { NoteContent } from "@/components/note/NoteContent";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { displayName, fullTime, relativeTime } from "@/lib/format";
import { isConfirmedMember } from "@/lib/groupChatModel";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { groupHost, useGroup, type GroupRef } from "@/nostr/groups29";
import { useMutedPubkeys } from "@/nostr/mute";
import { MAX_TOPIC_BODY, replyGroupTopic, topicTitle, useGroupTopic } from "@/nostr/topics";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

function Head({ event }: { event: NDKEvent }) {
  const profile = useProfileValue(event.pubkey);
  return (
    <View className="gap-[8px] border-b border-line pb-[12px]">
      <Txt className="text-[20px] font-bold leading-[28px]" accessibilityRole="header">
        {topicTitle(event)}
      </Txt>
      <Pressable accessibilityRole="link" onPress={() => router.push(`/user/${event.pubkey}`)} className="flex-row items-center gap-[8px]">
        <Avatar pubkey={event.pubkey} size={28} />
        <Txt tone="accent" className="shrink text-[13px] font-bold" numberOfLines={1}>
          {displayName(profile, event.pubkey)}
        </Txt>
        <Txt tone="sub" className="text-[11.5px]">
          · {fullTime(event.created_at)}
        </Txt>
      </Pressable>
      {event.content.trim() ? <NoteContent event={{ content: event.content, tags: event.tags }} selectable /> : null}
    </View>
  );
}

function Reply({ event }: { event: NDKEvent }) {
  const profile = useProfileValue(event.pubkey);
  const now = useNow();
  return (
    <View className="flex-row gap-[10px] py-[8px]">
      <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name: displayName(profile, event.pubkey) })} onPress={() => router.push(`/user/${event.pubkey}`)}>
        <Avatar pubkey={event.pubkey} size={32} />
      </Pressable>
      <View className="flex-1 gap-[2px]">
        <View className="flex-row items-center gap-[6px]">
          <Txt className="shrink text-[13px] font-bold" numberOfLines={1}>
            {displayName(profile, event.pubkey)}
          </Txt>
          <Txt tone="sub" className="text-[11.5px]">
            {relativeTime(event.created_at, now)}
          </Txt>
        </View>
        <NoteContent event={{ content: event.content, tags: event.tags }} size="sm" />
      </View>
    </View>
  );
}

function Topic({ room, topicId }: { room: GroupRef; topicId: string }) {
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const muted = useMutedPubkeys();
  const { group, members, admins } = useGroup(room);
  const { topic, replies, loading } = useGroupTopic(room, topicId);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const canWrite = canSign && isConfirmedMember(me, members, admins);
  const shown = replies.filter((r) => !muted.has(r.pubkey));
  const send = () => {
    if (!topic || busy || !text.trim()) return;
    setBusy(true);
    const sent = text;
    feedback.send();
    replyGroupTopic(room, topic, sent)
      .then(() => setText((v) => (v === sent ? "" : v)))
      .catch((e: unknown) => {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      })
      .finally(() => setBusy(false));
  };
  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window title={t("話題")} status={`${group?.name ?? room.name ?? room.id} · ${groupHost(room.relay)}`} onClose={goBack}>
          {!topic ? (
            <Txt tone="sub" className="p-[16px] text-[13px]">
              {loading ? t("読み込み中…") : t("話題が見つかりませんでした")}
            </Txt>
          ) : (
            <FlatList
              data={shown}
              keyExtractor={(e) => e.id}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              contentContainerStyle={{ padding: 14, paddingBottom: 40 }}
              ListHeaderComponent={
                <View className="gap-[8px]">
                  <Head event={topic} />
                  <Txt tone="sub" className="pt-[4px] text-[12px] font-bold">
                    {t("返信 {n} 件", { n: shown.length })}
                  </Txt>
                </View>
              }
              renderItem={({ item }) => <Reply event={item} />}
              ListEmptyComponent={<EmptyState title={t("まだ返信はありません")} body={t("最初の返信を書いてみましょう")} />}
            />
          )}
          {topic ? (
            canWrite ? (
              <View className="flex-row items-end gap-[8px] border-t border-line px-[10px] py-[8px]">
                <TextInput
                  value={text}
                  onChangeText={setText}
                  editable={!busy}
                  multiline
                  maxLength={MAX_TOPIC_BODY}
                  placeholder={t("この話題に返信")}
                  placeholderTextColor={colors.sub}
                  accessibilityLabel={t("話題に返信する")}
                  underlineColorAndroid="transparent"
                  className="max-h-[120px] min-h-[44px] flex-1 rounded-[21px] bg-chip px-[14px] py-[10px] text-[15px]"
                  style={{ color: colors.fg, outlineStyle: "none" } as object}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("返信を送る")}
                  disabled={busy || !text.trim()}
                  onPress={send}
                  className="h-[44px] w-[44px] items-center justify-center rounded-full bg-accent"
                  style={{ opacity: busy || !text.trim() ? 0.5 : 1 }}
                >
                  <Icon name="send" size={18} tone="panel" />
                </Pressable>
              </View>
            ) : (
              <Txt tone="sub" className="border-t border-line p-[12px] text-[12px]">
                {canSign ? t("この部屋のメンバーになると、返信できます") : t("返信するには、署名方式でログインしてください")}
              </Txt>
            )
          ) : null}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}

export default function GroupTopicScreen() {
  const room = useRoomParam();
  const { topic } = useLocalSearchParams<{ topic?: string }>();
  const id = typeof topic === "string" && /^[0-9a-f]{64}$/.test(topic) ? topic : null;
  return <RoomGate room={room}>{room && id ? <Topic room={room} topicId={id} /> : null}</RoomGate>;
}
