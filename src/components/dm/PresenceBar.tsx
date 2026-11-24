// DM のタブのいちばん上の顔の列（Kemuri の列と同じ形）。
//   - 先頭は自分：押すと「今ひま」を出す・下ろす（chatSheet.tsx）
//   - そのあと「今ひま（話しかけて OK）」の人（輪とひとことの吹き出し）→ オンラインの人（緑の点）
//   - 顔を押すと、その人との DM が開く。並ぶのはフォローしている人だけで、ミュートした人は出さない
// どちらも本人が出した NIP-38 の合図（presenceMath.ts）。オンラインに見せかける表示はしない（CLAUDE.md 10-47・10-108 章）
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useCallback } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Bubble, Ringed } from "@/components/home/StoriesBar";
import { Icon } from "@/components/icons/Icon";
import { MOTION, SquishView, useSquish } from "@/components/motion";
import { openSheet } from "@/components/overlay/ActionSheet";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useMutedPubkeys } from "@/nostr/mute";
import { useChat, useOnline, usePresenceFaces } from "@/nostr/status";
import type { PresenceFace } from "@/nostr/presenceMath";
import { openChatSheet } from "./chatSheet";
import { t } from "@/i18n";

const AVATAR = 54;
const RING = 64;
const ITEM_W = 74;
/** オンラインの点の色（親しい友達の緑とそろえる） */
export const ONLINE_GREEN = "#1fbf5f";

/** アイコンの右下の緑の点（オンライン）。size：アイコンの大きさ */
export function OnlineDot({ size }: { size: number }) {
  const d = Math.max(10, Math.round(size * 0.24));
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no"
      className="absolute border-panel"
      style={{ right: 0, bottom: 0, width: d, height: d, borderRadius: d / 2, borderWidth: 2, backgroundColor: ONLINE_GREEN }}
    />
  );
}

function Name({ text, strong }: { text: string; strong?: boolean }) {
  return (
    <Txt tone={strong ? "fg" : "sub"} className="text-center text-[11.5px]" numberOfLines={1} style={{ width: ITEM_W - 6 }}>
      {text}
    </Txt>
  );
}

/** フォローしている人の 1 人 */
const Face = memo(function Face({ face }: { face: PresenceFace }) {
  const { pubkey, chat, online } = face;
  const name = displayName(useProfileValue(pubkey), pubkey);
  const squish = useSquish(MOTION.pressIcon);
  const label = chat
    ? t("{name} は今ひま：{text}。押すと DM を開きます", { name, text: chat.text }) + (online ? t("（オンライン）") : "")
    : t("{name} はオンライン。押すと DM を開きます", { name });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        feedback.tap();
        router.push(`/dm/${pubkey}`);
      }}
      onLongPress={() =>
        openSheet({
          title: name,
          items: [
            { label: t("{name} にメッセージ", { name }), icon: "mail", onPress: () => router.push(`/dm/${pubkey}`) },
            { label: t("{name} のプロフィール", { name }), icon: "user", onPress: () => router.push(`/user/${pubkey}`) },
          ],
        })
      }
      delayLongPress={450}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      // 横にすべらせはじめただけの指では縮めない
      unstable_pressDelay={60}
      className="items-center gap-[6px] pt-[16px]"
      style={{ width: ITEM_W }}
      testID={chat ? "presence-chat" : "presence-online"}
    >
      <SquishView style={squish.style}>
        <View>
          <Ringed pubkey={pubkey} kind={chat ? "unseen" : "none"} avatar={AVATAR} ring={RING} />
          {online ? <OnlineDot size={RING} /> : null}
        </View>
      </SquishView>
      {chat ? <Bubble text={chat.text} /> : null}
      <Name text={name} strong={!!chat} />
    </Pressable>
  );
});

/** 自分（押すと今ひまを出す・下ろす） */
function Me({ me }: { me: string }) {
  const chat = useChat(me);
  const online = useOnline(me);
  const showOnline = usePrefs((s) => s.showOnline);
  const squish = useSquish(MOTION.pressIcon);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={chat ? t("今ひまを出しています：{text}。押すと変える・下ろす", { text: chat.text }) : t("今ひまを出す")}
      onPress={() => openChatSheet(me)}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      unstable_pressDelay={60}
      className="items-center gap-[6px] pt-[16px]"
      style={{ width: ITEM_W }}
      testID="presence-me"
    >
      <SquishView style={squish.style}>
        <View>
          <Ringed pubkey={me} kind={chat ? "unseen" : "none"} avatar={AVATAR} ring={RING} />
          {online && showOnline ? <OnlineDot size={RING} /> : null}
          {!chat ? (
            <View className="absolute bottom-0 right-0 h-[22px] w-[22px] items-center justify-center rounded-full border-2 border-panel bg-accent">
              <Icon name="plus" size={12} tone="panel" weight={3} />
            </View>
          ) : null}
        </View>
      </SquishView>
      <Bubble text={chat ? chat.text : t("今ひま？")} placeholder={!chat} />
      <Name text={chat ? t("今ひま中") : t("今ひま")} strong={!!chat} />
    </Pressable>
  );
}

/** DM のタブの上の列。me：いまのアカウント */
export function PresenceBar({ me }: { me: string }) {
  const follows = useFollows();
  const muted = useMutedPubkeys();
  const allowed = useCallback((pk: string) => pk !== me && follows.has(pk) && !muted.has(pk), [me, follows, muted]);
  const faces = usePresenceFaces(allowed);
  return (
    <View testID="presence-bar">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollsToTop={false}
        style={{ flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 4, paddingBottom: 8 }}
        accessibilityLabel={t("今ひま・オンラインの人")}
      >
        <Me me={me} />
        {faces.map((f) => (
          <Face key={f.pubkey} face={f} />
        ))}
        {/* だれもいないときの案内は、下に 1 行足さず、自分の顔の右に置く（会話の一覧を下へ押さない） */}
        {faces.length === 0 ? (
          <View className="justify-center pl-[6px] pt-[16px]" style={{ width: 200 }}>
            <Txt tone="sub" className="text-[11.5px] leading-[17px]" numberOfLines={3}>
              {t("今ひま・オンラインの人がいると、ここに並びます")}
            </Txt>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
