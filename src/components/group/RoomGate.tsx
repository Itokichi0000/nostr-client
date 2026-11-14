// 部屋（NIP-29）のリンクで開く画面の入口：知らないリレーの部屋は、つなぐ前に聞く（group/[id].tsx と同じ決まり）
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { approveGroupRelay, groupHost, isKnownGroupRelay, useMyGroups, useWatchMyGroups, type GroupRef } from "@/nostr/groups29";
import { t } from "@/i18n";

/** 画面の引数（id・relay・name）から部屋を読む */
export function useRoomParam(): GroupRef | null {
  const params = useLocalSearchParams<{ id?: string; relay?: string; name?: string }>();
  return useMemo(
    () =>
      typeof params.id === "string" && typeof params.relay === "string" && params.id && /^wss?:\/\//.test(params.relay)
        ? { id: params.id, relay: params.relay, name: typeof params.name === "string" ? params.name : undefined }
        : null,
    [params.id, params.relay, params.name],
  );
}

export function RoomGate({ room, children }: { room: GroupRef | null; children: ReactNode }) {
  const me = useAccount((s) => s.pubkey);
  useWatchMyGroups(me);
  const mine = useMyGroups((s) => s.list);
  const [, setApproved] = useState(0);
  if (!room)
    return (
      <ScreenFrame>
        <Window title={t("部屋を開けません")} onClose={goBack}>
          <Txt className="p-[16px]">{t("部屋の ID またはリレーが指定されていません。")}</Txt>
        </Window>
      </ScreenFrame>
    );
  if (!isKnownGroupRelay(room.relay, mine)) {
    return (
      <ScreenFrame>
        <Window title={t("知らないリレーの部屋")} onClose={goBack}>
          <View className="gap-[12px] p-[16px]">
            <Txt className="text-[15px] leading-[23px]">
              {t("この部屋は {host} にあります。開くと、このリレーにつなぎ、求められればあなたの公開鍵で認証します（リレーに、あなたの公開鍵と IP アドレスがわかります）。", { host: groupHost(room.relay) })}
            </Txt>
            <View className="flex-row gap-[8px]">
              <Button label={t("やめる")} onPress={goBack} />
              <Button
                variant="primary"
                label={t("つないで開く")}
                onPress={() => {
                  approveGroupRelay(room.relay);
                  setApproved((n) => n + 1);
                }}
              />
            </View>
          </View>
        </Window>
      </ScreenFrame>
    );
  }
  return <>{children}</>;
}
