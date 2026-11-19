// DM の会話の画面の小さな部品：「ここから未読」の線・上に固定したメッセージ・会話のいちばん上・最初のひとこと・予約した DM
import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { ConversationAvatar, useMembers } from "@/components/dm/DmParts";
import { LoadOlderDms } from "@/components/dm/LoadOlder";
import { formatSendTime } from "@/components/SendTimePicker";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { Handle } from "@/components/Handle";
import { useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";
import { isGroupKey } from "@/nostr/dm/wrap";
import { useSchedule } from "@/nostr/schedule";
import { useSkin } from "@/theme/ThemeProvider";
import { t } from "@/i18n";
import { previewText } from "@/components/dm/chat/messageActions";

/** 「ここから未読」の線 */
export function UnreadLine() {
  const { pop, skin, chipLine } = useSkin();
  if (pop)
    return (
      <View accessibilityRole="text" accessibilityLabel={t("ここから未読")} className="mt-[14px] flex-row items-center gap-[10px] px-[12px]">
        <View className="flex-1" style={{ height: chipLine, backgroundColor: skin.ink }} />
        <View className="rounded-full px-[11px] py-[3px]" style={{ backgroundColor: skin.hi.tab, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}` }}>
          <Txt className="text-[11px] font-bold" style={{ color: skin.hi.hiText }}>
            {t("ここから未読")}
          </Txt>
        </View>
        <View className="flex-1" style={{ height: chipLine, backgroundColor: skin.ink }} />
      </View>
    );
  return (
    <View accessibilityRole="text" accessibilityLabel={t("ここから未読")} className="mt-[14px] flex-row items-center gap-[10px] px-[12px]">
      <View className="h-[1.5px] flex-1 bg-accent" style={{ opacity: 0.6 }} />
      <View className="rounded-full bg-soft px-[10px] py-[3px]">
        <Txt tone="accent" className="text-[11px] font-bold">
          {t("ここから未読")}
        </Txt>
      </View>
      <View className="h-[1.5px] flex-1 bg-accent" style={{ opacity: 0.6 }} />
    </View>
  );
}

/** 会話の上に固定したメッセージ。押すとその場所へ、✕ で外す */
export function PinnedBar({ m, onPress, onUnpin }: { m: DmMessage; onPress: () => void; onUnpin: () => void }) {
  const { pop, skin, chipLine } = useSkin();
  return (
    <View className="flex-row items-center gap-[8px] border-b border-line bg-panel py-[6px] pl-[12px] pr-[6px]" style={pop ? { borderBottomWidth: chipLine, borderBottomColor: skin.ink } : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("固定したメッセージ：{text}。押すとその場所へ", { text: previewText(m) })}
        onPress={onPress}
        className="flex-1 flex-row items-center gap-[8px]"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <View className={`h-[28px] w-[28px] items-center justify-center rounded-[9px] ${pop ? "" : "bg-soft"}`} style={pop ? { backgroundColor: skin.hi.tab, borderWidth: chipLine, borderColor: skin.ink } : undefined}>
          <Icon name="pin" size={14} tone={pop ? undefined : "accent"} color={pop ? skin.hi.hiText : undefined} />
        </View>
        <View className="flex-1">
          <Txt tone="accent" className="text-[11px] font-bold">
            {t("固定したメッセージ")}
          </Txt>
          <Txt className="text-[13px]" numberOfLines={1}>
            {previewText(m) || t("（メッセージ）")}
          </Txt>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t("固定を外す")} onPress={onUnpin} hitSlop={6} className="h-[32px] w-[32px] items-center justify-center">
        <Icon name="close" size={16} tone="sub" />
      </Pressable>
    </View>
  );
}

/** 会話のいちばん上：相手のアイコンと名前、暗号化されていること */
export function ChatIntro({ peer, name, nip05, onMembers }: { peer: string; name: string; nip05?: string; onMembers: () => void }) {
  // 相手が DM 用リレー（kind 10050）を公開していないと、代わりのリレーへ送る。相手のクライアントがそこを読んでいないと届いたことに気づけない
  const inbox = useDmStore((s) => s.inbox[peer]);
  const group = isGroupKey(peer);
  const members = useMembers(peer);
  const { pop, skin, chipLine } = useSkin();
  return (
    <View className="items-center gap-[6px] px-[24px] pb-[8px] pt-[18px]">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={group ? t("参加者を見る") : t("{name} のプロフィール", { name })}
        onPress={group ? onMembers : () => router.push(`/user/${peer}`)}
      >
        <ConversationAvatar conv={peer} size={68} border="accent" />
      </Pressable>
      <Txt round className="text-[17px]" numberOfLines={1}>
        {name}
      </Txt>
      {nip05 ? <Handle pubkey={peer} nip05={nip05} className="text-[12px]" /> : null}
      {group ? (
        <Txt tone="sub" className="text-[12px]">
          {t("グループ · あなたと {n} 人", { n: members.length })}
        </Txt>
      ) : null}
      <View
        className={`mt-[4px] flex-row items-center gap-[6px] rounded-full px-[12px] py-[5px] ${pop ? "" : "bg-soft"}`}
        style={pop ? { backgroundColor: skin.hi.repost, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}` } : undefined}
      >
        <Icon name="lock" size={12} tone={pop ? undefined : "accent"} color={pop ? skin.hi.hiText : undefined} weight={pop ? 2.6 : 2.2} />
        <Txt tone="accent" className="text-[11.5px] font-bold" style={pop ? { color: skin.hi.hiText } : undefined}>
          {group ? t("暗号化されたグループ") : t("暗号化された会話")}
        </Txt>
      </View>
      <Txt tone="sub" className="text-center text-[11.5px] leading-[17px]">
        {group
          ? t("本文は参加者にしか読めません。1 人ずつ封筒に入れて送ります")
          : t("本文はあなたと相手にしか読めません。送った時刻もリレーにはわからないようにしています")}
      </Txt>
      {inbox?.source === "fallback" ? (
        <View className={`mt-[6px] flex-row items-start gap-[6px] rounded-[12px] px-[12px] py-[8px] ${pop ? "bg-panel" : "bg-soft"}`} style={pop ? { borderWidth: chipLine, borderColor: skin.ink } : undefined}>
          <Icon name="flag" size={13} tone="hot" />
          <Txt tone="sub" className="flex-1 text-[11.5px] leading-[17px]">
            {t("{name} は DM を受け取るリレーを公開していません。代わりに相手がふだん読んでいるリレーへ送りますが、相手のアプリによっては届いたことに気づけません", { name })}
          </Txt>
        </View>
      ) : null}
      <LoadOlderDms compact />
    </View>
  );
}

/** 会話がまだないときの、最初のひとこと */
// i18n-ignore（出すとき・入れるときに t() を通す）
export const OPENERS = ["こんにちは！", "はじめまして", "よろしくお願いします"];

/** 予約した DM の数（会話の下に出す） */
export function ScheduledNote({ conv }: { conv: string }) {
  const all = useSchedule((s) => s.items);
  const items = useMemo(() => all.filter((i) => i.kind === "dm" && i.prepared.message.peer === conv), [all, conv]);
  const { pop, skin, chipLine } = useSkin();
  if (items.length === 0) return null;
  const next = [...items].sort((a, b) => a.at - b.at)[0];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("予約した DM {n} 件。予約の一覧を開く", { n: items.length })}
      onPress={() => router.push("/scheduled")}
      className={`mx-[12px] mb-[6px] flex-row items-center gap-[8px] rounded-[14px] px-[12px] py-[7px] ${pop ? "" : "bg-soft"}`}
      // 関数の style に地の色を書かない（10-14 章）。ポップは決まった style、もちもちは押したときに淡く
      style={pop ? { backgroundColor: skin.hi.tag, borderWidth: chipLine, borderColor: skin.ink } : ({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Icon name="clock" size={14} tone={pop ? undefined : "accent"} color={pop ? skin.hi.hiText : undefined} />
      <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1} style={pop ? { color: skin.hi.hiText } : undefined}>
        {t("予約 {n} 件 · 次は {time}", { n: items.length, time: formatSendTime(next.at) })}
      </Txt>
      <Icon name="chevron-right" size={14} tone={pop ? undefined : "accent"} color={pop ? skin.hi.hiText : undefined} />
    </Pressable>
  );
}
