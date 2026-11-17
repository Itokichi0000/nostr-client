// 部屋（NIP-29）の話題（NIP-7D kind 11）を 1 つ：題・本文と、返信（NIP-22 のコメント kind 1111）。下の欄から返信する。
// 中身は TopicThread（部屋の画面の「チャンネル」と同じもの）
import { useLocalSearchParams } from "expo-router";
import { KeyboardAvoidingView } from "react-native";

import { RoomGate, useRoomParam } from "@/components/group/RoomGate";
import { TopicThread } from "@/components/group/TopicThread";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { goBack } from "@/lib/nav";
import { groupHost, useGroup, type GroupRef } from "@/nostr/groups29";
import { t } from "@/i18n";

function Topic({ room, topicId }: { room: GroupRef; topicId: string }) {
  const { group } = useGroup(room);
  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window title={t("話題")} status={`${group?.name ?? room.name ?? room.id} · ${groupHost(room.relay)}`} onClose={goBack}>
          <TopicThread room={room} topicId={topicId} />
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
