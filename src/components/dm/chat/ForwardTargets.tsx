// DM のメッセージを転送する相手を、最近の会話から選ぶ一覧（長押しのメニューの「転送」）
import { useMemo } from "react";
import { Pressable, ScrollView } from "react-native";

import { ConversationAvatar, useConversationName } from "@/components/dm/DmParts";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { useDmStore } from "@/nostr/dm/store";
import { t } from "@/i18n";

/** 転送する相手：最近の会話から選ぶ */
export function ForwardTargets({ exclude, onPick }: { exclude: string; onPick: (conv: string, name: string) => void }) {
  const byPeer = useDmStore((s) => s.byPeer);
  const convs = useMemo(
    () =>
      Object.entries(byPeer)
        .filter(([k, list]) => k !== exclude && list.length > 0)
        .sort((a, b) => (b[1].at(-1)?.createdAt ?? 0) - (a[1].at(-1)?.createdAt ?? 0))
        .slice(0, 30)
        .map(([k]) => k),
    [byPeer, exclude],
  );
  if (convs.length === 0)
    return (
      <Txt tone="sub" className="px-[12px] py-[16px] text-center text-[13px]">
        {t("ほかの会話がまだありません")}
      </Txt>
    );
  return (
    <ScrollView style={{ maxHeight: 400 }} bounces={false}>
      {convs.map((c) => (
        <ForwardRow key={c} conv={c} onPick={onPick} />
      ))}
    </ScrollView>
  );
}

function ForwardRow({ conv, onPick }: { conv: string; onPick: (conv: string, name: string) => void }) {
  const name = useConversationName(conv);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{name} に転送", { name })}
      onPress={() => onPick(conv, name)}
      className="flex-row items-center gap-[12px] rounded-[14px] px-[12px] py-[8px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <ConversationAvatar conv={conv} size={38} />
      <Txt className="flex-1 text-[15px]" numberOfLines={1}>
        {name}
      </Txt>
      <Icon name="send" size={17} tone="accent" />
    </Pressable>
  );
}
