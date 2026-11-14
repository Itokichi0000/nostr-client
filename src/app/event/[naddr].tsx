// イベントの予定（NIP-52）のくわしいこと：日時・場所・説明・参加する人。自分の予定は書き直す・取り消すができる
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { CalendarCard } from "@/components/note/AddressableCards";
import { NoteContent } from "@/components/note/NoteContent";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { toast } from "@/components/overlay/Toast";
import { useAccount } from "@/nostr/account";
import { useCancelledCoords } from "@/nostr/addressDeletions";
import { coordOf, naddrOf, useAddressable } from "@/nostr/addressable";
import { DATE_EVENT, parseCalendar, TIME_EVENT } from "@/nostr/calendar";
import { cancelCalendar, TOKYO, useRsvps } from "@/nostr/calendarEdit";
import { usePendingReminders } from "@/nostr/reminders";
import { formatSendTime } from "@/components/SendTimePicker";
import { t } from "@/i18n";

const KINDS = [DATE_EVENT, TIME_EVENT];

function Person({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={displayName(profile, pubkey)} onPress={() => router.push(`/user/${pubkey}`)} className="w-[64px] items-center gap-[3px]">
      <Avatar pubkey={pubkey} size={40} />
      <Txt className="text-center text-[11px]" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
    </Pressable>
  );
}

function People({ title, list }: { title: string; list: string[] }) {
  if (list.length === 0) return null;
  return (
    <View className="gap-[8px]">
      <Txt round className="text-[14px]">
        {t("{title}（{n} 人）", { title, n: list.length })}
      </Txt>
      <View className="flex-row flex-wrap gap-[6px]">
        {list.slice(0, 60).map((p) => (
          <Person key={p} pubkey={p} />
        ))}
      </View>
    </View>
  );
}

function Host({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  // 名前を太字にするので、訳の {name} の前と後ろに分ける
  const [hostBefore = "", hostAfter = ""] = t("{name} の予定").split("{name}");
  return (
    <Pressable accessibilityRole="link" onPress={() => router.push(`/user/${pubkey}`)} className="flex-row items-center gap-[8px]">
      <Avatar pubkey={pubkey} size={28} />
      <Txt className="text-[13px]">
        {hostBefore}
        <Txt inherit tone="accent" className="font-bold">
          {displayName(profile, pubkey)}
        </Txt>
        {hostAfter}
      </Txt>
    </Pressable>
  );
}

function Detail({ event }: { event: NDKEvent }) {
  const me = useAccount((s) => s.pubkey);
  const rsvps = useRsvps(event);
  const info = parseCalendar(event);
  const mine = event.pubkey === me;
  const remind = usePendingReminders().find((r) => r.id === event.id);
  const otherZone = event.kind === TIME_EVENT && new Date().getTimezoneOffset() !== -540;
  const cancel = () =>
    Alert.alert(t("この予定を取り消しますか？"), t("リレーによっては消えないこともあります"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("取り消す"),
        style: "destructive",
        onPress: () => {
          cancelCalendar(event)
            .then(() => {
              toast(t("予定を取り消しました"));
              router.replace("/events");
            })
            .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
        },
      },
    ]);
  return (
    <ScrollView contentContainerStyle={{ padding: 14, gap: 16, paddingBottom: 60 }}>
      <CalendarCard event={event} inDetail />
      <Host pubkey={event.pubkey} />
      {otherZone ? (
        <Txt tone="sub" className="text-[11.5px]">
          {t("時刻はこの端末の時計の時刻で出しています（予定は {zone} で作られました）", { zone: event.tagValue("start_tzid") || TOKYO })}
        </Txt>
      ) : null}
      {remind ? (
        <View className="flex-row items-center gap-[6px] rounded-[12px] bg-soft px-[10px] py-[7px]">
          <Icon name="clock" size={14} tone="accent" />
          <Txt className="flex-1 text-[12.5px]">{t("{when} に「通知」で知らせます", { when: formatSendTime(remind.at) })}</Txt>
        </View>
      ) : null}
      {event.content.trim() ? (
        <View className="gap-[6px]">
          <Txt round className="text-[14px]">
            {t("説明")}
          </Txt>
          <NoteContent event={{ content: event.content, tags: event.tags }} selectable />
        </View>
      ) : null}
      {info?.location ? (
        <View className="flex-row items-center gap-[6px]">
          <Icon name="pin" size={14} tone="sub" />
          <Txt selectable className="flex-1 text-[13px]">
            {info.location}
          </Txt>
        </View>
      ) : null}
      <People title={t("参加")} list={rsvps.accepted} />
      <People title={t("未定")} list={rsvps.tentative} />
      {rsvps.accepted.length + rsvps.tentative.length === 0 ? (
        <Txt tone="sub" className="text-[12.5px]">
          {t("まだ参加の返事はありません")}
        </Txt>
      ) : null}
      <View className="flex-row flex-wrap gap-[8px]">
        <Button size="sm" icon="reply" label={t("コメント・質問")} onPress={() => router.push(`/thread/${event.id}`)} />
        {mine ? (
          <>
            <Button size="sm" icon="pencil" label={t("書き直す")} onPress={() => router.push({ pathname: "/event-new", params: { naddr: naddrOf(event) } })} />
            <Button size="sm" icon="trash" label={t("取り消す")} onPress={cancel} />
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}

export default function EventScreen() {
  const { naddr = "" } = useLocalSearchParams<{ naddr: string }>();
  const event = useAddressable(naddr, KINDS);
  const cancelled = useCancelledCoords((s) => (event ? (s.coords[coordOf(event)] ?? 0) >= (event.created_at ?? 0) : false));
  return (
    <ScreenFrame>
      <Window title={t("イベント")} onClose={goBack}>
        {event === undefined ? (
          <Txt tone="sub" className="p-[16px] text-[13px]">
            {t("読み込み中…")}
          </Txt>
        ) : event === null || cancelled ? (
          <Txt tone="sub" className="p-[16px] text-[13px]">
            {cancelled ? t("この予定は取り消されました") : t("予定が見つかりませんでした")}
          </Txt>
        ) : (
          <Detail event={event} />
        )}
      </Window>
    </ScreenFrame>
  );
}
