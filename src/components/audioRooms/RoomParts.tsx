// 音声ルームの小さな部品：一覧のカード・人のアイコン（話しているときに光る）・声が使えないときの案内。
// ずっと動くものは置かない（話しているあいだは、アイコンのまわりの輪の色を変えるだけ）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo } from "react";
import { Platform, Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { RowPress } from "@/components/motion";
import { usePopCard } from "@/components/skin/Pop";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { cleanName, displayName } from "@/lib/format";
import { openUrl } from "@/lib/openUrl";
import { naddrOf } from "@/nostr/addressable";
import { nestsRoomUrl, type AudioRoom, type RoomRole } from "@/nostr/audioRooms/model";
import { useSkin, useTheme } from "@/theme/ThemeProvider";

/** 役目の名前 */
export function roleLabel(role: RoomRole): string {
  switch (role) {
    case "host":
      return t("ホスト");
    case "admin":
      return t("管理");
    case "speaker":
      return t("話す人");
    default:
      return t("聞いている人");
  }
}

/** 一覧のカード：題・ホスト・いる人の数 */
export const RoomCard = memo(function RoomCard({ room, event, listeners, speakers }: { room: AudioRoom; event: NDKEvent; listeners: number; speakers: string[] }) {
  const { colors } = useTheme();
  const { pop } = useSkin();
  const card = usePopCard({ inset: 0 });
  const host = useProfileValue(room.pubkey);
  const title = cleanName(room.title) || t("名前のない部屋");
  const naddr = naddrOf(event);
  const faces = [...new Set([room.pubkey, ...speakers])].slice(0, 4);
  return (
    <RowPress
      accessibilityRole="link"
      accessibilityLabel={t("音声ルーム：{title}（{n} 人）", { title, n: listeners })}
      disabled={!naddr}
      onPress={() => router.push(`/audio-room/${naddr}`)}
      radius={18}
      style={card ?? { borderRadius: 18, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line }}
    >
      <View className="gap-[8px] px-[14px] py-[12px]">
        <View className="flex-row items-center gap-[6px]">
          <View className="flex-row items-center gap-[4px] rounded-full bg-hot px-[8px] py-[2px]">
            <Icon name="mic" size={12} tone="panel" />
            <Txt tone="panel" className="text-[11px] font-bold">
              {t("ライブ")}
            </Txt>
          </View>
          <Txt tone="sub" className="text-[12px]">
            {t("{n} 人がいます", { n: listeners })}
          </Txt>
        </View>
        <Txt className="text-[16px] font-bold" numberOfLines={2}>
          {title}
        </Txt>
        {room.summary ? (
          <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={2}>
            {cleanName(room.summary)}
          </Txt>
        ) : null}
        <View className="flex-row items-center gap-[8px]">
          <View className="flex-row">
            {faces.map((pk, i) => (
              <View key={pk} style={{ marginLeft: i === 0 ? 0 : -8, borderRadius: 14, borderWidth: 2, borderColor: pop ? colors.fg : colors.panel }}>
                <Avatar pubkey={pk} size={24} />
              </View>
            ))}
          </View>
          <Txt tone="sub" className="shrink text-[12px]" numberOfLines={1}>
            {t("ホスト：{name}", { name: displayName(host, room.pubkey) })}
          </Txt>
        </View>
      </View>
    </RowPress>
  );
});

/** 部屋の中の 1 人（アイコン・名前・役目・手を挙げている・マイクを切っている）。話しているあいだは輪が光る */
export const PersonTile = memo(function PersonTile({
  pubkey,
  role,
  speaking,
  hand,
  muted,
  onPress,
  size = 64,
}: {
  pubkey: string;
  role: RoomRole;
  speaking?: boolean;
  hand?: boolean;
  muted?: boolean;
  onPress?: (pubkey: string) => void;
  size?: number;
}) {
  const { colors } = useTheme();
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const state = [roleLabel(role), speaking ? t("話しています") : null, hand ? t("手を挙げています") : null, muted ? t("マイクを切っています") : null].filter(Boolean).join(t("・"));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{name}（{state}）", { name, state })}
      onPress={() => onPress?.(pubkey)}
      className="items-center gap-[4px]"
      style={{ width: size + 18 }}
      testID={speaking ? "audio-speaking" : undefined}
    >
      <View
        style={{
          padding: 3,
          borderRadius: (size + 12) / 2,
          borderWidth: 3,
          borderColor: speaking ? colors.accent : "transparent",
          boxShadow: speaking ? `0 0 0 3px ${colors.soft}` : undefined,
        }}
      >
        <Avatar pubkey={pubkey} size={size} />
        {hand ? (
          <View className="absolute -right-[2px] -top-[2px] h-[24px] w-[24px] items-center justify-center rounded-full bg-accent">
            <Icon name="hand" size={14} tone="panel" />
          </View>
        ) : null}
        {muted && role !== "listener" ? (
          <View className="absolute -bottom-[2px] -right-[2px] h-[22px] w-[22px] items-center justify-center rounded-full bg-chip">
            <Icon name="mute" size={12} tone="sub" />
          </View>
        ) : null}
      </View>
      <Txt className="text-center text-[12px] font-bold" numberOfLines={1} style={{ maxWidth: size + 18 }}>
        {name}
      </Txt>
      {role !== "listener" ? (
        <Txt tone="sub" className="text-[10.5px]">
          {roleLabel(role)}
        </Txt>
      ) : null}
    </Pressable>
  );
});

/** 声が使えないときの案内（この版には声を運ぶ部品がない・部屋の声のサーバーが使えない） */
export function NoVoiceNotice({ naddr, reason }: { naddr: string; reason: "no-transport" | "no-server" }) {
  return (
    <View className="gap-[8px] rounded-[16px] bg-soft px-[12px] py-[10px]" testID="audio-no-voice">
      <View className="flex-row items-start gap-[8px]">
        <Icon name="mic" size={15} tone="accent" />
        <Txt className="flex-1 text-[12.5px] leading-[19px]">
          {reason === "no-transport"
            ? Platform.OS === "web"
              ? t("このブラウザでは声を聞けません（WebCodecs がありません）。Chrome・Edge・Mac アプリで開くか、Nests で聞けます。部屋のチャットと、だれがいるかは見られます")
              : t("iPhone・Android の Noroshi では、まだ声を聞けません。声は Web 版・Mac アプリか Nests で聞けます。部屋のチャットと、だれがいるかは見られます")
            : t("この部屋の声のサーバーは、Noroshi では使えません。チャットと、だれがいるかだけ見られます")}
        </Txt>
      </View>
      {reason === "no-transport" && naddr ? (
        <Pressable accessibilityRole="link" accessibilityLabel={t("Nests で開く")} onPress={() => openUrl(nestsRoomUrl(naddr))} className="flex-row items-center gap-[6px] self-start rounded-full bg-panel px-[12px] py-[6px]">
          <Icon name="external" size={14} tone="accent" />
          <Txt tone="accent" className="text-[13px] font-bold">
            {t("Nests で開く")}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}
