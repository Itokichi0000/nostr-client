// スターを付けた DM（WhatsApp の「スター付きメッセージ」・LINE の Keep）。どの会話のものも新しい順に並べ、押すとその会話のその場所へ
import { useProfileValue } from "@nostr-dev-kit/react";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { useConversationName } from "@/components/dm/DmParts";
import { Icon } from "@/components/icons/Icon";
import { ListGuard } from "@/components/ListGuard";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { readableRefs } from "@/lib/content";
import { displayName, relativeTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { useAccount } from "@/nostr/account";
import { setStarred, useConvPrefs } from "@/nostr/dm/convPrefs";
import { useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";
import { t } from "@/i18n";

function body(m: DmMessage): string {
  const mime = m.file?.mime ?? m.local?.mime;
  if (mime) return mime.startsWith("image/") ? t("📷 写真") : mime.startsWith("video/") ? t("🎬 動画") : t("📎 ファイル");
  return readableRefs(m.content);
}

function Row({ m, me }: { m: DmMessage; me: string | null }) {
  const conv = useConversationName(m.peer);
  const sender = useProfileValue(m.sender);
  const who = m.sender === me ? t("あなた") : displayName(sender, m.sender);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{conv}、{who}：{body}。{time}", { conv, who, body: body(m).slice(0, 60), time: relativeTime(m.createdAt) })}
      accessibilityHint={t("押すとその会話のその場所を開きます。長押しでスターを外します")}
      onPress={() => router.push({ pathname: "/dm/[pubkey]", params: { pubkey: m.peer, msg: m.id } })}
      onLongPress={() => {
        setStarred(m.id, false);
        toast(t("スターを外しました"));
      }}
      delayLongPress={500}
      className="flex-row gap-[12px] border-b border-line px-[16px] py-[12px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Avatar pubkey={m.sender} size={40} />
      <View className="flex-1 gap-[3px]">
        <View className="flex-row items-center gap-[6px]">
          <Txt className="shrink text-[14px] font-bold" numberOfLines={1}>
            {who}
          </Txt>
          <Txt tone="sub" className="shrink text-[12px]" numberOfLines={1}>
            {m.sender === me || conv !== who ? t("・{conv}", { conv }) : ""}
          </Txt>
          <View className="flex-1" />
          <Txt tone="sub" className="text-[12px]">
            {relativeTime(m.createdAt)}
          </Txt>
        </View>
        <Txt className="text-[14px] leading-[20px]" numberOfLines={4}>
          {body(m)}
        </Txt>
      </View>
    </Pressable>
  );
}

export default function StarredDmScreen() {
  const me = useAccount((s) => s.pubkey);
  const starred = useConvPrefs((s) => s.starred);
  const byPeer = useDmStore((s) => s.byPeer);
  const items = useMemo(() => {
    const want = new Set(starred);
    const out: DmMessage[] = [];
    for (const list of Object.values(byPeer)) for (const m of list) if (want.has(m.id)) out.push(m);
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }, [starred, byPeer]);
  return (
    <ScreenFrame>
      <Window title={t("スター付きのメッセージ")} onClose={goBack}>
        <ListGuard>
          <FlashList
            maxItemsInRecyclePool={RECYCLE_POOL}
            data={items}
            keyExtractor={(m) => m.id}
            ListHeaderComponent={
              <View className="flex-row items-start gap-[8px] border-b border-line px-[16px] py-[10px]">
                <Icon name="award" size={14} tone="accent" />
                <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
                  {t("吹き出しを長押し →「スターを付ける」で、ここに残ります。この端末の中だけで、相手にはわかりません。長押しで外せます")}
                </Txt>
              </View>
            }
            renderItem={({ item }) => <Row m={item} me={me} />}
            ListEmptyComponent={<EmptyState title={t("スターを付けたメッセージはまだありません")} body={t("待ち合わせの場所・あとで見返したい写真などに付けておくと、ここから開けます")} />}
          />
        </ListGuard>
      </Window>
    </ScreenFrame>
  );
}
