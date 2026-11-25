// 音声ルーム（X のスペース・Clubhouse のように声で話す部屋）の一覧。いまライブの部屋を、いる人の多い順に。
// 部屋は Nostr Nests（nostrnests.com）と同じ形（kind 30312）なので、Nests で作られた部屋も並ぶ。メニューの「みんなで話す」から開く
import { router } from "expo-router";
import { FlatList, View } from "react-native";

import { RoomCard } from "@/components/audioRooms/RoomParts";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { goBack } from "@/lib/nav";
import { useCanSign } from "@/nostr/account";
import { useAudioRoomList, type RoomListItem } from "@/nostr/audioRooms/rooms";
import { getAudioTransport } from "@/nostr/audioRooms/transport";

export default function AudioRoomsScreen() {
  const canSign = useCanSign();
  const { items, loading } = useAudioRoomList();
  const voice = !!getAudioTransport();
  const create = () => {
    if (!canSign) return explainReadonly();
    router.push("/audio-room-new");
  };
  return (
    <ScreenFrame>
      <Window
        title={t("音声ルーム")}
        onClose={goBack}
        right={<Button size="sm" variant="primary" icon="plus" label={t("作る")} compact maxFontSizeMultiplier={1.1} accessibilityLabel={t("部屋を作る")} hitSlop={6} onPress={create} />}
      >
        <FlatList<RoomListItem>
          data={items}
          keyExtractor={(it) => it.room.coord}
          contentContainerStyle={{ padding: 14, gap: 12 }}
          ListHeaderComponent={
            <View className="pb-[2px]">
              <View className="flex-row items-start gap-[8px]">
                <Icon name="mic" size={14} tone="sub" />
                <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
                  {voice
                    ? t("声で話す部屋です。開いただけでは入りません。「入って聞く」を押すと入り、マイクは自分で入れるまで使いません。Nostr Nests の部屋も並びます")
                    : t("声で話す部屋です（Nostr Nests と同じ形）。この版では、部屋のチャットと、だれがいるかを見られます。声は Nests で聞けます")}
                </Txt>
              </View>
            </View>
          }
          renderItem={({ item }) => <RoomCard room={item.room} event={item.event} listeners={item.listeners} speakers={item.speakers} />}
          ListEmptyComponent={loading ? <SkeletonRows count={3} /> : <EmptyState title={t("いまライブの部屋はありません")} body={t("部屋を作ると、ここに出ます")} action={{ label: t("部屋を作る"), icon: "plus", onPress: create }} />}
        />
      </Window>
    </ScreenFrame>
  );
}
